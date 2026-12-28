import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { openAIAuthError } from './auth.mjs'
import { pilotPlan } from './pilot.mjs'

const testKey = 'fixture'
const config = { key: testKey, model: pilotPlan(true).model }

test('OpenAI check makes one read-only request for the configured model', async () => {
  const calls = []
  const error = await openAIAuthError(config, async (url, options) => {
    calls.push({ url, options })
    return Response.json({ id: config.model, object: 'model' })
  })
  assert.equal(error, null)
  assert.equal(calls.length, 1)
  const [{ url, options }] = calls
  assert.equal(url, 'https://api.openai.com/v1/models/' + config.model)
  assert.equal(options.method, 'GET')
  assert.equal(options.redirect, 'error')
  assert.ok(options.signal instanceof AbortSignal)
  assert.deepEqual(options.headers, { Authorization: 'Bearer fixture' })
  assert.equal(options.body, undefined)
})

test('preflight refuses invalid inputs without a request', async () => {
  let calls = 0
  for (const values of [{ key: '' }, { key: 'a b' }, { model: '..' }, { model: 'a/b' }, { model: '' }]) {
    assert.ok(await openAIAuthError({ ...config, ...values }, () => { calls++ }))
  }
  assert.equal(calls, 0)
})

test('preflight fails closed without exposing responses or retrying', async () => {
  const marker = 'private-marker'
  const failures = [
    ...[301, 401, 403, 404, 429, 500].map(status => () => new Response(marker, { status })),
    () => new Response(marker),
    () => Response.json({ object: 'model', id: 'other' }),
    () => Response.json({ id: config.model }),
    () => { throw new DOMException(marker, 'TimeoutError') },
    () => { throw Error(marker) }
  ]
  for (const fail of failures) {
    let calls = 0
    const error = await openAIAuthError(config, () => { calls++; return fail() })
    assert.ok(error)
    assert.doesNotMatch(error, /private-marker|fixture/)
    assert.equal(calls, 1)
  }
})

// Substitute fetch before loading the actual entry point. The empty working
// directory makes even an attempted run journal observable.
function simulate(t, file, args, env, status) {
  const cwd = mkdtempSync(join(tmpdir(), 'auth-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const entry = fileURLToPath(new URL(file, import.meta.url))
  const mock = `
    globalThis.fetch = async (url, options) => {
      if (url === 'https://api.openai.com/v1/models/${config.model}' &&
          options.method === 'GET' && options.headers.Authorization === 'Bearer fixture') {
        console.log('lookup')
        return Response.json({ object: 'model', id: '${config.model}', detail: 'private-marker' },
          { status: ${status} })
      }
      if (options.body && JSON.parse(options.body).dryRun === true) {
        console.log('dry run')
        return Response.json({ dryRun: true, plan: { ok: false, reason: 'no_market_capacity' } })
      }
      console.log('unexpected request')
      throw Error('private-marker')
    }
  `
  const preload = 'data:text/javascript,' + encodeURIComponent(mock)
  const result = spawnSync(process.execPath, ['--import', preload, entry, ...args], {
    cwd, env, encoding: 'utf8', timeout: 10000
  })
  assert.deepEqual(readdirSync(cwd), [])
  assert.doesNotMatch(result.stdout + result.stderr, /private-marker|fixture|unexpected request|Private run ID/)
  return result
}

test('standalone authentication needs no ComputeSDK key or generation request', t => {
  const result = simulate(t, './auth.mjs', [], { OPENAI_API_KEY: testKey }, 200)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'lookup\nOpenAI authentication and model lookup passed for ' + config.model + '\n')
})

test('only approved hybrid runs check authentication, before both dry runs', t => {
  const env = { COMPUTE_API_KEY: 'unused', OPENAI_API_KEY: testKey }
  const args = ['run', '--pilot', '--hybrid', '--hourly-cap', '0.5', '--approve-compute']
  const blocked = simulate(t, './cli.mjs', args, env, 200)
  assert.equal(blocked.status, 1)
  assert.equal(blocked.stdout, '')
  assert.match(blocked.stderr, /Missing approval/)
  const approved = simulate(t, './cli.mjs', [...args, '--approve-model'], env, 200)
  assert.equal(approved.status, 1)
  assert.equal(approved.stdout, 'lookup\ndry run\ndry run\n')
  assert.match(approved.stderr, /Plan stopped before launch/)
})

test('401 stops the 16-agent pilot and direct OpenAI runs before any compute request', t => {
  const env = { COMPUTE_API_KEY: 'unused', OPENAI_API_KEY: testKey, ROYALE_MODEL: config.model }
  for (const flags of [['--pilot', '--hybrid', '--accept-local-cap', '--supply-bwrap'], ['--hybrid'], ['--generated']]) {
    const args = ['run', '--count', '16', '--hourly-cap', '0.5', '--approve-compute', '--approve-model', ...flags]
    const result = simulate(t, './cli.mjs', args, env, 401)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, 'lookup\n')
    assert.match(result.stderr, /authentication rejected \(401\).*No workers requested/)
  }
})
