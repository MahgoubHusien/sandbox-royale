import assert from 'node:assert/strict'
import test from 'node:test'
import { checkPilotQuote, pilotPlan, pilotTransport } from './pilot.mjs'

test('pilot rejects unknown and excessive holds before provisioning', () => {
  const plan = pilotPlan(true)
  assert.equal(pilotPlan(false).calls, 0)
  assert.ok(plan.modelEstimate < 0.30)
  const quote = {
    ttlMs: 900000, computeBudgetUsd: 0.5,
    placements: ['e2b','modal'].map(provider => ({provider,quantity:2,holdEachUsd:0.12}))
  }
  checkPilotQuote(quote, plan)
  for (const bad of [null, undefined, -1, 1, Infinity]) {
    quote.placements[0].holdEachUsd = bad
    assert.throws(() => checkPilotQuote(quote,plan))
  }
})

for (const count of [4, 8, 16]) test(`pilot with ${count} workers charges each bounded request even on timeout`, async () => {
  let calls = 0
  const send = pilotTransport(async () => { calls++; throw Error('lost') }, count)
  const url = 'https://api.openai.com/v1/chat/completions'
  const options = (limit, extra = {}) => ({ redirect:'error', body:JSON.stringify({
    model:pilotPlan(true).model, max_completion_tokens:limit,...extra
  }) })
  await assert.rejects(send(url,options(64,{messages:'x'.repeat(8192)})),/Invalid/)
  await assert.rejects(send(url,options(64,{model:'other'})),/Invalid/)
  await assert.rejects(send('https://example.com',options(64)),/Invalid/)
  for (const [cap,n] of [[4096,count],[64,7 * count]]) {
    for (let i=0;i<n;i++) await assert.rejects(send(url,options(cap)),/lost/)
    await assert.rejects(send(url,options(cap)),/exhausted/)
  }
  assert.equal(calls,8 * count)
})

import { spawnSync } from 'node:child_process'

test('pilot requires separate approval and does not read secrets from a pipe', () => {
  const run = (...args) => spawnSync('python3',['scripts/pilot.py',...args], {
    env:{PATH:process.env.PATH},input:'unused',encoding:'utf8'
  })
  assert.match(run('plan').stderr,/Missing COMPUTE_API_KEY/)
  for (const stage of ['trusted','isolation','hybrid']) {
    assert.notEqual(run(stage, '--a').status, 0)
    assert.match(run(stage, '--a').stderr, /unrecognized arguments/)
    assert.match(run(stage).stderr,/requires --approve-cost/)
    assert.match(run(stage,'--approve-cost').stderr,/Missing COMPUTE_API_KEY/)
  }
})

test('pilot blocks platform overrides before cleanup reads any state', () => {
  const result = spawnSync(process.execPath, ['cloud/cli.mjs','cleanup','--pilot'], {
    encoding:'utf8', env:{ COMPUTE_API_KEY:'test', COMPUTE_PLATFORM_URL:'https://example.com' }
  })
  assert.equal(result.status,1)
  assert.match(result.stderr,/default ComputeSDK platform/)
})

test('preview includes hybrid estimates but passes only the compute credential', () => {
  const script = `
import os,sys,runpy
def inspect(executable,command,env):
    assert executable == command[0] == 'node'
    assert os.path.isfile(command[1])
    assert '--accept-local-cap' in command
    assert command[command.index('--count') + 1] == '8'
    assert command[2] == 'plan' and '--hybrid' in command
    assert '--approve-compute' not in command and '--approve-model' not in command
    assert set(env) == {'PATH','COMPUTE_API_KEY'}
    return 0
os.execvpe = inspect
sys.argv = ['scripts/pilot.py','plan','--accept-local-cap','--count','8']
runpy.run_path(sys.argv[0],run_name='__main__')
`
  const result = spawnSync('python3',['-c',script],{ encoding:'utf8',
    env:{PATH:process.env.PATH, COMPUTE_API_KEY:'demo',OPENAI_API_KEY:'demo'} })
  assert.equal(result.status,0,result.stderr)
})

import { plan } from './fleet.mjs'

test('combined placement costs fit one balance and remain private', async () => {
  const response = {ok:true,rate:{usd:0.4,per:'hour'},creditBalanceUsd:0.49,requiredHoldUsd:0.11}
  const api = { async plan({only}) { return {...response, placement:{provider:only[0]}} } }
  const quote = await plan(api,4,0.5,{pilot:true})
  assert.ok(!JSON.stringify(quote).includes('0.49'))
  response.estimatedCostUsd = 0.25
  await assert.rejects(plan(api,4,0.5,{pilot:true}),/funds/)
  response.estimatedCostUsd = 0.10
  response.creditBalanceUsd = 0.2
  await assert.rejects(plan(api,4,0.5,{pilot:true}),/funds/)
})

test('preview names both provider outcomes without echoing arbitrary SDK values', async () => {
  const api = { async plan({only}) {
    if (only[0] === 'e2b') throw Object.assign(Error('private-marker'), { status:401 })
    return { ok:false, reason:'no_market_capacity', debug:'private-marker' }
  } }
  await assert.rejects(plan(api,4,0.5,{pilot:true}), error => {
    assert.match(error.message,/e2b · Authentication rejected/)
    assert.match(error.message,/modal · No market capacity/)
    assert.doesNotMatch(error.message,/private-marker/)
    return true
  })
  api.plan = async () => ({ ok:false, reason:'private-marker' })
  await assert.rejects(plan(api,4,0.5,{pilot:true}), error => !error.message.includes('private-marker'))
})

test('actual SDK sends two dry runs and CLI explains missing holds without logging balances', () => {
  const code = `
    globalThis.fetch = async (_, options) => {
      const body = JSON.parse(options.body)
      if (!body.dryRun) throw Error('wrong endpoint')
      const provider = body.only[0]
      const plan = {ok:true, placement:{provider,source:'house'}, rate:{usd:0.25,per:'hour'},
        creditBalanceUsd:17.12345, debug:'private-marker'}
      if (provider === 'modal') plan.requiredHoldUsd = 0.08
      return Response.json({dryRun:true,plan})
    }
    process.argv = ['node','cloud/cli.mjs','plan','--pilot','--hybrid','--hourly-cap','0.5']
    await import('./cloud/cli.mjs')
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',code], {
    encoding:'utf8',env:{COMPUTE_API_KEY:'fixture'}
  })
  assert.equal(result.status,1)
  assert.match(result.stderr,/e2b · Missing or invalid credit hold/)
  assert.match(result.stderr,/modal · Quote accepted/)
  assert.doesNotMatch(result.stdout + result.stderr,/private-marker|17\.12345|fixture/)
})

test('local rate checks cannot replace launch approval or expand beyond the pilot', () => {
  const env = { PATH:process.env.PATH, COMPUTE_API_KEY:'fixture' }
  const flag = '--accept-local-cap'
  const result = spawnSync('python3',['scripts/pilot.py','trusted',flag],{env,encoding:'utf8'})
  assert.match(result.stderr,/requires --approve-cost/)
  for (const extra of [[],['--pilot']]) {
    const run = spawnSync(process.execPath,['cloud/cli.mjs','run',flag,'--hourly-cap','0.5',...extra],
      {env,encoding:'utf8'})
    assert.equal(run.status,1)
    assert.match(run.stderr,extra.length ? /Missing approval/ : /bounded pilot/)
  }
})

test('eight workers double the fixed allowances and require four placements per provider', () => {
  const base = pilotPlan(true)
  const large = pilotPlan(true, 8)
  assert.equal(base.count, 4)
  assert.equal(base.computeAllowance, 0.5)
  assert.equal(base.modelAllowance, 0.30)
  assert.equal(large.calls, 64)
  assert.equal(large.computeAllowance, 1)
  assert.equal(large.modelAllowance, 0.60)
  assert.equal(large.modelEstimate, 2 * base.modelEstimate)
  assert.equal(pilotPlan(false, 8).calls, 0)
  const quote = {
    ttlMs: 900000, computeBudgetUsd: 1,
    placements: ['e2b','modal'].map(provider => ({ provider, quantity: 4, holdEachUsd: 0.125 }))
  }
  checkPilotQuote(quote, large)
  assert.throws(() => checkPilotQuote(quote, base))
  assert.throws(() => checkPilotQuote({...quote, computeBudgetUsd: 1.01}, large))
  quote.placements[0].quantity = 2
  assert.throws(() => checkPilotQuote(quote, large))
  quote.placements[0].quantity = 4
  quote.placements[0].holdEachUsd = 0.126
  assert.throws(() => checkPilotQuote(quote, large))
  for (const count of [0, 2, 6, 12, 32]) {
    assert.throws(() => pilotPlan(true, count))
    assert.throws(() => pilotTransport(fetch, count))
  }
})

test('both entry points reject unsupported pilot sizes and retain approvals', () => {
  for (const [count, stage] of [['8','isolation'], ['16','isolation'], ['32','hybrid'], ['16','hybrid'], ['8','hybrid']]) {
    const valid = count !== '32' && stage === 'hybrid'
    const args = ['--count', count]
    const result = spawnSync('python3', ['scripts/pilot.py',stage,...args],
      {env:{PATH:process.env.PATH},encoding:'utf8'})
    assert.match(result.stderr, valid ? /requires --approve-cost/ : /--count/)
    const run = spawnSync(process.execPath, ['cloud/cli.mjs','run','--pilot','--hourly-cap','0.5',
      stage === 'isolation' ? '--isolation-only' : '--hybrid',...args],
      {env:{COMPUTE_API_KEY:'fixture'},encoding:'utf8'})
    assert.match(run.stderr, valid ? /Missing approval/ : /Pilot count/)
  }
})

test('sixteen-worker pilot keeps per-worker limits and requires eight placements each', () => {
  const pilot = pilotPlan(true, 16)
  assert.equal(pilot.computeAllowance, 2)
  assert.equal(pilot.modelAllowance, 1.2)
  assert.equal(pilot.calls, 128)
  assert.equal(pilot.modelEstimate, 1.138176)
  assert.equal(pilotPlan(false, 16).calls, 0)
  const quote = {
    ttlMs: 900000, computeBudgetUsd: 2,
    placements: ['e2b', 'modal'].map(provider => ({ provider, quantity: 8, holdEachUsd: 0.125 }))
  }
  checkPilotQuote(quote, pilot)
  assert.throws(() => checkPilotQuote({ ...quote, computeBudgetUsd: 2.01 }, pilot))
  quote.placements[0].quantity--
  assert.throws(() => checkPilotQuote(quote, pilot))
})

test('macOS credential selection and denied access use fixtures only', () => {
  const result = spawnSync('python3', ['-B', 'scripts/test_keychain.py'], {
    env: { PATH: process.env.PATH }, encoding: 'utf8'
  })
  assert.equal(result.status, 0, result.stderr)
})
