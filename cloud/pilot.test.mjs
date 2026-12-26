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

test('pilot allows only bounded direct requests and never refunds a lost response', async () => {
  let calls = 0
  const send = pilotTransport(async () => { calls++; throw Error('lost') })
  const url = 'https://api.openai.com/v1/chat/completions'
  const options = (limit, extra = {}) => ({ redirect:'error', body:JSON.stringify({
    model:pilotPlan(true).model, max_completion_tokens:limit,...extra
  }) })
  await assert.rejects(send(url,options(64,{messages:'x'.repeat(8192)})),/Invalid/)
  await assert.rejects(send(url,options(64,{model:'other'})),/Invalid/)
  await assert.rejects(send('https://example.com',options(64)),/Invalid/)
  for (const [cap,n] of [[4096,4],[64,28]]) {
    for (let i=0;i<n;i++) await assert.rejects(send(url,options(cap)),/lost/)
    await assert.rejects(send(url,options(cap)),/exhausted/)
  }
  assert.equal(calls,32)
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
    assert command[2] == 'plan' and '--hybrid' in command
    assert '--approve-compute' not in command and '--approve-model' not in command
    assert set(env) == {'PATH','COMPUTE_API_KEY'}
    return 0
os.execvpe = inspect
sys.argv = ['scripts/pilot.py','plan','--accept-local-cap']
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
    assert.match(run.stderr,extra.length ? /Missing approval/ : /four-worker pilot/)
  }
})
