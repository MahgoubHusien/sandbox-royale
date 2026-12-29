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
  await assert.rejects(plan(api,4,0.5,{pilot:true,diagnose:true}), error => {
    assert.match(error.message,/e2b · HTTP 400 .*without minLifetimeMs/)
    assert.match(error.message,/modal · HTTP 400 .*without minLifetimeMs/)
    assert.doesNotMatch(error.message,/private-marker/)
    return true
  })
  assert.equal(calls.length,6)
  assert.ok(calls.every(o => o.maxPrice.usd === 0.5 && o.timeout === 900000 && o.only.length === 1))
  calls.length = 0
  await assert.rejects(plan(api,4,0.5,{pilot:true}), /HTTP 400/)
  assert.equal(calls.length,2)
})

test('no additional probes for billing, permissions, quota or capacity failures', async () => {
  for (const [status,code] of [[400,'insufficient_credits'],[400,'no_provider_configured'],
    [403,'forbidden'],[429,'rate_limited'],[400,'dry_run_unsupported']]) {
    let calls = 0
    const api = { async plan() { calls++; throw Object.assign(Error(),{status,code}) } }
    await assert.rejects(plan(api,4,0.5,{pilot:true,diagnose:true}))
    assert.equal(calls,2)
  }
})

test('comparison stops on a non-validation refusal even under HTTP 400 or 422', async () => {
  for (const code of ['insufficient_credits', 'forbidden', 'rate_limited', 'no_provider_configured', 'dry_run_unsupported']) {
    const calls = []
    const api = { async plan(request) {
      calls.push(request.only[0])
      if (!request.orderType) throw Object.assign(Error(), { status: 400 })
      throw Object.assign(Error(), { status: request.only[0] === 'e2b' ? 400 : 422, code })
    } }
    await assert.rejects(plan(api, 4, 0.5, { pilot: true, diagnose: true }), /Comparison inconclusive/)
    assert.deepEqual(calls.sort(), ['e2b', 'e2b', 'modal', 'modal'])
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
  await assert.rejects(plan(api,4,0.5,{pilot:true,diagnose:true}), /HTTP 400 · mentions orderType/)
  assert.equal(requests.length,8)
  for (const body of requests) {
    assert.equal(body.dryRun,true)
    assert.equal(body.timeoutMs,900000)
    assert.equal(body.maxPrice.usd,0.5)
    assert.equal(body.only.length,1)
  }
})

test('a managed price comparison never authorizes paid creation', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const body = JSON.parse(options.body)
    requests.push(body)
    if (body.maxPrice) return Response.json({error:'maxPrice orderType private-marker'},{status:400})
    return Response.json({dryRun:true,plan:{
      ok:true, placement:{provider:body.only[0],source:'house'},
      rate:{usd:0.20,per:'hour'}, requiredHoldUsd:0.05, creditBalanceUsd:1
    }})
  })
  const { platform } = await import('computesdk')
  const api = platform({apiKey:'test'}).instances
  await assert.rejects(plan(api,4,0.5,{pilot:true,diagnose:true}), error => {
    assert.match(error.message,/Preview without maxPrice/)
    assert.match(error.message,/\$0\.2000\nPaid launch blocked/)
    assert.doesNotMatch(error.message,/private-marker/)
    return true
  })
  assert.equal(requests.length,4)
  for (const provider of ['e2b','modal']) {
    const [first,second] = requests.filter(body => body.only[0] === provider)
    assert.equal(first.dryRun,true)
    assert.equal(first.byok,'off')
    assert.equal(first.maxPrice.usd,0.5)
    assert.deepEqual({...second,maxPrice:first.maxPrice},first)
    assert.ok(!('maxPrice' in second))
  }
  requests.length = 0
  await assert.rejects(plan(api,4,0.5,{pilot:true}), /HTTP 400/)
  assert.equal(requests.length,2)
  assert.ok(requests.every(body => body.maxPrice.usd === 0.5))
})

test('managed comparisons retain placement, rate and aggregate funds checks', async () => {
  for (const [override,reason] of [
    [{placement:{provider:'e2b',source:'market'}},/managed placement/],
    [{},/Paid launch blocked/],
    [{rate:{usd:0.2,per:['hour']}},/Rate unavailable/],
    [{rate:{usd:0.51,per:'hour'}},/Rate exceeds ceiling/],
    [{requiredHoldUsd:0.25},/Combined quote/],
    [{creditBalanceUsd:0.01},/Insufficient available funds/]
  ]) {
    const api = {async plan({only,maxPrice}) {
      if (maxPrice && only[0] === 'e2b') throw Object.assign(Error('maxPrice orderType'),{status:400})
      return {ok:true,placement:{provider:only[0],source:'house'},
        rate:{usd:0.2,per:'hour'},requiredHoldUsd:0.05,creditBalanceUsd:1,...(only[0] === 'e2b' ? override : {})}
    }}
    await assert.rejects(plan(api,4,0.5,{pilot:true,diagnose:true}),reason)
  }
})
