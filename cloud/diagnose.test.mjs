import assert from 'node:assert/strict'
import test from 'node:test'
import { plan } from './fleet.mjs'
import { validationHint } from './diagnose.mjs'

test('only allowlisted status and field names reach diagnostics', () => {
  const error = {status:422,body:{details:{field:'minLifetimeMs',debug:'sensitive-marker'}}}
  assert.equal(validationHint(error),'HTTP 422 · mentions minLifetimeMs')
  assert.equal(validationHint({code:'invalid_argument'}),'SDK validation · no field identified')
})

test('preview can isolate a field without accepting a relaxed quote', async () => {
  const calls = []
  const api = { async plan(options) {
    calls.push(options)
    if (options.minLifetimeMs) throw Object.assign(Error('private-marker'),{status:400})
    return {ok:true}
  } }
  await assert.rejects(plan(api,4,0.5,true,true), error => {
    assert.match(error.message,/e2b · HTTP 400 .*without minLifetimeMs/)
    assert.match(error.message,/modal · HTTP 400 .*without minLifetimeMs/)
    assert.doesNotMatch(error.message,/private-marker/)
    return true
  })
  assert.equal(calls.length,6)
  assert.ok(calls.every(o => o.maxPrice.usd === 0.5 && o.timeout === 900000 && o.only.length === 1))
  calls.length = 0
  await assert.rejects(plan(api,4,0.5,true), /HTTP 400/)
  assert.equal(calls.length,2)
})

test('no additional probes for billing, permissions, quota or capacity failures', async () => {
  for (const [status,code] of [[400,'insufficient_credits'],[400,'no_provider_configured'],
    [403,'forbidden'],[429,'rate_limited'],[400,'dry_run_unsupported']]) {
    let calls = 0
    const api = { async plan() { calls++; throw Object.assign(Error(),{status,code}) } }
    await assert.rejects(plan(api,4,0.5,true,true))
    assert.equal(calls,2)
  }
})

test('installed ComputeSDK serializes every comparison as a capped dry run', async t => {
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body)
    requests.push(body)
    return Response.json({error:'private-marker',details:{field:'orderType'}},{status:400})
  })
  const requests = []
  const { platform } = await import('computesdk')
  const api = platform({apiKey:'test'}).instances
  await assert.rejects(plan(api,4,0.5,true,true), /HTTP 400 · mentions orderType/)
  assert.equal(requests.length,10)
  for (const body of requests) {
    assert.equal(body.dryRun,true)
    assert.equal(body.timeoutMs,900000)
    assert.equal(body.maxPrice.usd,0.5)
    assert.equal(body.only.length,1)
  }
})
