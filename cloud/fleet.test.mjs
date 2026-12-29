import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { play, verify } from '../engine/index.mjs'
import { fleet, plan, recoverFleet, roster } from './fleet.mjs'

function mock(count = 4, overrides = {}) {
  const live = new Map()
  const rate = { usd: 0.25, per: 'hour' }
  const workers = roster('test', count)
  const api = {
    async plan({ only }) { return { ok: true, rate, placement: { provider: only[0] } } },
    async create({ label, only, timeout }) {
      const instanceId = 'private-' + label
      const files = new Map()
      const box = {
        instanceId,
        filesystem: { async writeFile(path, value) { files.set(path, value) } },
        async getInfo() {
          const active = live.has(instanceId)
          return {
            status: active ? 'running' : 'stopped', timeout,
            metadata: { label, provider: only[0], placement: { rate },
              platformStatus: active ? 'running' : 'destroyed' }
          }
        },
        async runCommand(command) {
          if (command.startsWith('mkdir')) return { exitCode: 0 }
          const state = JSON.parse(Buffer.from(command.split('echo ')[1].split(' ')[0], 'base64'))
          assert.ok(files.has('/tmp/royale/runner.py'))
          assert.equal(state.self.id, label.slice(-3))
          const value = { recovered: false, id: state.self.id, turn: state.turn, action: { type: 'wait' } }
          return { exitCode: 0, stdout: JSON.stringify(value) }
        }
      }
      live.set(instanceId, box)
      return box
    },
    async destroy(id) { live.get(id).gone = true },
    async getById(id) {
      const box = live.get(id)
      if (box?.gone) live.delete(id)
      return box
    },
    async list() { return [...live.values()] }
  }
  const driver = fleet({ api, workers, checkpoint() {}, ceiling: 1, ...overrides })
  return { live, api, driver, workers }
}

test('provider hold diagnostics expose only nonnegative numbers and pilots require them', async () => {
  const { api } = mock()
  const quote = api.plan
  for (const hold of [{ detail: 'private-marker' }, 'private-marker', -1, Infinity, NaN, null, 0, 0.1]) {
    api.plan = async request => ({ ...await quote(request), creditBalanceUsd: 1, requiredHoldUsd: hold })
    const { placements } = await plan(api, 4, 0.5)
    if (Number.isFinite(hold) && hold >= 0) {
      assert.ok(placements.every(p => p.holdEachUsd === hold))
    } else {
      assert.ok(placements.every(p => !Object.hasOwn(p, 'holdEachUsd')))
      await assert.rejects(plan(api, 4, 0.5, { pilot: true }), /invalid credit hold/)
    }
  }
})

test('reject excessive or unknown rates', async () => {
  const { api } = mock()
  assert.equal((await plan(api, 4, 1)).atQuotedRatesUsd, 0.25)
  await assert.rejects(plan(api, 4, 0.01), /ceiling/)
  await assert.rejects(plan(api, 64, 1), /fleet size/)
  api.plan = async ({ only }) => ({ ok: true, placement: { provider: only[0] } })
  await assert.rejects(plan(api, 4, 1), /Rate/)
})

for (const count of [4, 8, 16, 32]) {
  test('mock fleet plays, verifies and retires ' + count + ' workers', async () => {
    const { driver, live } = mock(count)
    await driver.prepare()
    const replay = await play({ mode: 'mock', count, seed: 2, driver })
    assert.equal(await driver.close(), true)
    replay.lifecycle = driver.lifecycle
    replay.execution = driver.execution
    assert.equal(verify(replay), true)
    assert.equal(live.size, 0)
    assert.equal(replay.lifecycle.filter(e => e.type === 'destroyed').length, count)
    assert.ok(!JSON.stringify(replay).includes('private-'))
  })
}

test('manual recovery continues after journal errors and reports incomplete persistence', async () => {
  const { driver, api, live, workers } = mock()
  await driver.prepare()
  let writes = 0
  const clean = await recoverFleet(api, workers, () => {
    if (++writes === 1) throw Error('disk full')
  })
  assert.equal(writes, 4)
  assert.equal(clean, false)
  assert.equal(live.size, 0)
  assert.ok(workers.every(w => w.state === 'destroyed'))
  assert.equal(await recoverFleet(api, workers, () => {}), true)
})

test('manual recovery leaves mismatched owners alone and still cleans later workers', async () => {
  const { driver, api, live, workers } = mock()
  await driver.prepare()
  workers[0].label = 'wrong'
  const snapshots = []
  const clean = await recoverFleet(api, workers, () => snapshots.push(workers.map(w => w.state)))
  assert.equal(clean, false)
  assert.equal(snapshots.length, 4)
  assert.deepEqual(snapshots.at(-1), ['unresolved', 'destroyed', 'destroyed', 'destroyed'])
  assert.deepEqual([...live.keys()], [workers[0].handle])
})

test('lost creation response reconciles by exact label', async () => {
  const { driver, api, live } = mock()
  const create = api.create
  api.create = async opts => {
    const box = await create(opts)
    if (opts.label.endsWith('01')) throw Error('Lost response')
    return box
  }
  await assert.rejects(driver.prepare(), /Worker setup failed · create/)
  assert.equal(await driver.close(), true)
  assert.equal(live.size, 0)
})

test('a late command is never retried or applied to another turn', async () => {
  const { driver, live } = mock(4, { turnMs: 15 })
  await driver.prepare()
  const box = live.values().next().value
  let calls = 0
  box.runCommand = async () => { calls++; await sleep(45); return { exitCode: 1 } }
  for (const turn of [1, 2]) {
    const out = await driver.decide(['S01','S02'].map(id => ({ self: { id }, turn })), turn)
    assert.equal(out.S01.status, 'retired')
    assert.equal(out.S02.status, 'ok')
  }
  assert.equal(calls, 1)
  await driver.close()
})

test('unconfirmed deletion cannot count as success', async () => {
  const { driver, api } = mock()
  await driver.prepare()
  api.destroy = async () => { throw Error('Delete failed') }
  assert.equal(await driver.close(), false)
  assert.ok(driver.lifecycle.every(e => e.type !== 'destroyed'))
})

test('failed isolation preflight prevents generation', async () => {
  const { driver, api } = mock()
  const create = api.create
  api.create = async opts => {
    const box = await create(opts)
    const run = box.runCommand
    box.runCommand = cmd => cmd.endsWith('preflight') ? { exitCode: 1 } : run(cmd)
    return box
  }
  let calls = 0
  await assert.rejects(driver.prepare(async () => calls++), /restricted baseline probe/)
  assert.equal(calls, 0)
  assert.equal(await driver.close(), true)
})

test('a failed journal write does not block cleanup of any known worker', async () => {
  let diskFull = false
  const { driver, live } = mock(8, { checkpoint() { if (diskFull) throw Error('Disk full') } })
  await driver.prepare()
  diskFull = true
  assert.equal(await driver.close(), false)
  assert.equal(live.size, 0)
})

test('a failed creation checkpoint still destroys the instances just created', async () => {
  let writes = 0
  const { driver, live } = mock(4, { checkpoint() { if (++writes > 4) throw Error('Disk full') } })
  await assert.rejects(driver.prepare(), /creation checkpoint/)
  assert.equal(await driver.close(), false)
  assert.equal(live.size, 0)
})

test('advice arrives in parallel before the decision window and stays per fighter', async () => {
  const calls = []
  const { driver, live } = mock(4, { advise: async view => {
    calls.push(view.self.id)
    await sleep(2)
    assert.equal(calls.length,4)
    return view.self.id === 'S01' ? 'hunt' : 'loot'
  } })
  await driver.prepare(async () => 'fixture')
  for (const box of live.values()) {
    const run = box.runCommand
    box.runCommand = command => {
      const view = JSON.parse(Buffer.from(command.split('echo ')[1].split(' ')[0], 'base64'))
      assert.equal(view.stance, view.turn < 9 ? 'balanced' : view.self.id === 'S01' ? 'hunt' : 'loot')
      return run(command)
    }
  }
  for (let turn = 1; turn <= 10; turn++) {
    const result = await driver.decide(['S01','S02','S03','S04'].map(id => ({self:{id},turn})), turn)
    assert.ok(Object.values(result).every(d => d.status === 'ok'))
  }
  assert.equal(calls.length,4)
  assert.ok(await driver.close())
})

test('mock transport exercises the hybrid evidence contract without claiming live execution', async () => {
  const { broker } = await import('./generate.mjs')
  const { assess } = await import('./evidence.mjs')
  const { createHash } = await import('node:crypto')
  const b = broker({ model: 'fixture', key: 'test', ids: roster('fixture',4).map(w => w.id),
    hybrid: true, request: async (_, opts) => {
      const content = JSON.parse(opts.body).max_completion_tokens === 64 ? 'loot' : 'def decide(state,memory): pass'
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
    } })
  const { driver, workers } = mock(4, { advise: b.advise })
  await driver.prepare(b.strategy)
  const replay = await play({ mode: 'mock', count: 4, seed: 2, driver })
  assert.ok(await driver.close())
  Object.assign(replay,{ lifecycle: driver.lifecycle, execution: driver.execution, model:'fixture',
    hybrid:true, cleanupConfirmed:true, inference:b.records, recoveries:driver.recoveries })
  const digest = createHash('sha256').update(JSON.stringify(replay)).digest('hex')
  for (const worker of workers) worker.replayDigest = digest
  const report = assess(replay,workers)
  assert.deepEqual(report.issues,['requires-cloud-mode'])
  assert.ok(report.metrics.modelRequests > 4 && report.metrics.modelRequests <= 32)
})

test('missing recovery evidence cannot silently count as a normal turn', async () => {
  const {driver,live} = mock()
  await driver.prepare()
  live.values().next().value.runCommand = async () => ({
    exitCode:0,stdout:JSON.stringify({id:'S01',turn:1,action:{type:'wait'}})
  })
  const result = await driver.decide(['S01','S02'].map(id => ({self:{id},turn:1})),1)
  assert.equal(result.S01.status,'retired')
  assert.ok(await driver.close())
})

test('a terminal record for a different owner cannot confirm cleanup', async () => {
  const {driver,live} = mock()
  await driver.prepare()
  const box = live.values().next().value
  const info = box.getInfo
  box.getInfo = async () => {
    const value = await info()
    if (box.gone) value.metadata.label = 'different-run'
    return value
  }
  assert.equal(await driver.close(),false)
  assert.ok(driver.lifecycle.some(e => e.type === 'unresolved'))
})

test('capped workers reject own-key placement before any command, upload or generation', async () => {
  const { api, driver, live } = mock()
  const create = api.create
  let calls = 0
  api.create = async options => {
    assert.equal(options.byok, 'off')
    const box = await create(options)
    const info = box.getInfo
    box.getInfo = async () => {
      const result = await info()
      result.metadata.placement.source = 'own-key'
      return result
    }
    box.runCommand = box.filesystem.writeFile = async () => { calls++ }
    return box
  }
  await assert.rejects(driver.prepare(async () => { calls++ }), /placement and rate validation/)
  assert.equal(live.size, 4)
  assert.equal(calls, 0)
  assert.equal(await driver.close(), true)
  assert.equal(live.size, 0)
})

test('local pilot checks fresh house rates and stops creating on drift', async () => {
  for (const mismatch of ['none', 'price', 'source', 'last-price']) {
    const count = mismatch === 'last-price' ? 16 : 4
    const { api, workers, live } = mock(count)
    const settings = { pilot: true, localCap: true }
    const checkRequest = request => {
      assert.equal(request.byok, 'off')
      assert.equal(request.timeout, 900000)
      assert.equal(request.only.length, 1)
      assert.equal(request.size, 'small')
      assert.ok(!('maxPrice' in request) && !('orderType' in request))
    }
    api.plan = async request => {
      checkRequest(request)
      return { ok: true, placement: { provider: request.only[0], source: 'house' },
        rate: { usd: 0.25, per: 'hour' }, requiredHoldUsd: 0.07, creditBalanceUsd: 2 }
    }
    await assert.rejects(plan(api, 32, 0.5, settings), /Invalid local cap/)
    const managedQuote = await plan(api, count, 0.5, settings)
    const driver = fleet({ api, workers, checkpoint() {}, ceiling: 0.5, managedQuote })
    const create = api.create
    let attempts = 0
    api.create = async request => {
      checkRequest(request)
      const drift = ++attempts === (count === 16 ? 16 : 2)
      const box = await create(request)
      const info = box.getInfo
      box.getInfo = async () => {
        const result = await info()
        result.metadata.placement.source = drift && mismatch === 'source' ? 'market' : 'house'
        if (drift && mismatch.endsWith('price')) result.metadata.placement.rate = { usd: 0.26, per: 'hour' }
        return result
      }
      return box
    }
    if (mismatch === 'none') await driver.prepare()
    else {
      let calls = 0
      await assert.rejects(driver.prepare(async () => { calls++ }), /placement and rate validation/)
      assert.equal(calls, 0)
    }
    assert.equal(attempts, mismatch === 'none' || count === 16 ? count : 2)
    assert.equal(await driver.close(), true)
    assert.equal(live.size, 0)
  }
})

test('isolation check starts at most one worker per provider and stops on a missing tool', async () => {
  for (const absent of [null, 'e2b', 'modal']) {
    const { driver, live, api, workers } = mock()
    const create = api.create
    const probes = []
    api.create = async opts => {
      const box = await create(opts)
      const run = box.runCommand
      box.runCommand = command => {
        if (command.startsWith('mkdir')) return run(command)
        assert.ok(command.endsWith(' preflight'))
        probes.push(opts.only[0])
        if (opts.only[0] === absent) return {exitCode:0,stdout:'missing-bwrap\n',stderr:'private-marker'}
        return run(command)
      }
      return box
    }
    if (absent) {
      await assert.rejects(driver.probeIsolation(), /bubblewrap missing/)
      assert.deepEqual(driver.failures, [{
        id: absent === 'e2b' ? 'S01' : 'S02', provider: absent, stage: 'bubblewrap missing or not executable'
      }])
    } else {
      await driver.probeIsolation()
      assert.deepEqual(driver.failures, [])
    }
    assert.deepEqual(probes, absent === 'e2b' ? ['e2b'] : ['e2b','modal'])
    assert.equal(driver.execution.length, 0)
    assert.equal(await driver.close(), true)
    assert.equal(workers.filter(w => w.state === 'destroyed').length, probes.length)
    assert.equal(live.size, 0)
  }
})

test('supplied archive reaches the restricted probe and namespace denial blocks generation', async () => {
  const { driver, api, live } = mock(4, {bubblewrap:'fixture-archive'})
  const create = api.create
  api.create = async opts => {
    const box = await create(opts)
    const write = box.filesystem.writeFile
    const run = box.runCommand
    let archive
    box.filesystem.writeFile = async (path,data) => {
      if (path === '/tmp/royale/bwrap.deb.b64') archive = data
      return write(path,data)
    }
    box.runCommand = cmd => {
      if (!cmd.endsWith('preflight')) return run(cmd)
      assert.ok(cmd.endsWith('--supplied preflight'))
      assert.equal(archive,'fixture-archive')
      return {exitCode:0,stdout:'namespace-denied\n',stderr:'private-marker'}
    }
    return box
  }
  let calls = 0
  await assert.rejects(driver.prepare(async () => calls++), /namespace setup denied/)
  assert.equal(calls,0)
  assert.equal(driver.failures.length,4)
  assert.ok(driver.failures.every(f => f.stage === 'restricted namespace setup denied'))
  assert.equal(await driver.close(),true)
  assert.equal(live.size,0)
})

test('controller records the first fallback turn and filters worker diagnostics', async () => {
  const {driver,live} = mock()
  await driver.prepare(async () => 'fixture')
  const ids = ['S01','S02']
  let turn
  for (const [index,box] of [...live.values()].slice(0,2).entries()) {
    box.runCommand = async () => ({exitCode:0, stdout:JSON.stringify({
      id:ids[index], turn, recovered:true, action:{type:'wait'},
      recoveryReason:index ? 'private-marker' : 'memory-limit'
    })})
  }
  for (turn of [1,2]) await driver.decide(ids.map(id => ({self:{id},turn})),turn)
  assert.deepEqual(driver.recoveries,[
    {id:'S01',turn:1,reason:'memory-limit'}, {id:'S02',turn:1,reason:'unknown'}
  ])
  assert.equal(await driver.close(),true)
})

test('elimination releases the next turn while close waits for terminal confirmation', async () => {
  const { api, driver, workers, live } = mock()
  await driver.prepare()
  const gate = Promise.withResolvers()
  const destroy = api.destroy
  const calls = []
  api.destroy = async id => {
    calls.push(id)
    if (id === workers[0].handle) await gate.promise
    return destroy(id)
  }
  const observe = turn => ({ self: { id: 'S02' }, turn })
  await driver.decide([observe(1)], 1)
  assert.equal(driver.retire('S01'), undefined)
  driver.retire('S01')
  assert.equal((await driver.decide([observe(2)], 2)).S02.status, 'ok')
  assert.equal(workers[0].state, 'destroying')
  let settled = false
  const close = driver.close().then(clean => { settled = true; return clean })
  await sleep(0)
  assert.equal(settled, false)
  gate.resolve()
  assert.equal(await close, true)
  assert.equal(live.size, 0)
  assert.equal(calls.length, 4)
  assert.deepEqual(driver.lifecycle.filter(e => e.id === 'S01').map(e => e.turn), [0,1,2])
})

test('reserve accounts for all cleanup waves within the sandbox lifetime', async () => {
  const { cleanupReserveMs } = await import('./fleet.mjs')
  assert.equal(cleanupReserveMs(4, 60_000), 120_000)
  assert.equal(cleanupReserveMs(8, 60_000), 120_000)
  assert.equal(cleanupReserveMs(16, 60_000), 240_000)
  assert.equal(cleanupReserveMs(32, 60_000), 480_000)
})

for (const count of [8, 16]) test(`${count} simultaneous retirements are bounded and a failed deletion stays unresolved`, async () => {
  const { driver, workers, api } = mock(count)
  await driver.prepare()
  let active = 0, max = 0, calls = 0
  const destroy = api.destroy
  api.destroy = async id => {
    calls++
    max = Math.max(++active, max)
    await sleep(0)
    active--
    if (id === workers[1].handle) throw Error('failed')
    return destroy(id)
  }
  for (const worker of workers) driver.retire(worker.id)
  assert.equal(await driver.close(), false)
  assert.equal(await driver.close(), false)
  assert.equal(max, 4)
  assert.equal(calls, count)
  assert.equal(workers[1].state, 'unresolved')
  assert.equal(workers.filter(w => w.state === 'destroyed').length, count - 1)
})

test('stalled lookups free their slots and late replies cannot trigger deletion', async () => {
  const { driver, api, live, workers } = mock(8, { cleanupMs: 60 })
  await driver.prepare()
  const stalled = Promise.withResolvers()
  const get = api.getById
  const handles = workers.slice(0,4).map(w => w.handle)
  api.getById = async id => {
    if (handles.includes(id)) await stalled.promise
    return get(id)
  }
  assert.equal(await driver.close(), false)
  assert.ok(workers.slice(4).every(w => w.state === 'destroyed'))
  stalled.resolve()
  await sleep(5)
  assert.ok(workers.slice(0,4).every(w => w.state === 'unresolved'))
  assert.ok(handles.every(id => !live.get(id).gone))
})

for (const count of [8, 16]) test(`${count}-agent managed hybrid mock runs through verification and shutdown`, async () => {
  const { broker } = await import('./generate.mjs')
  const { pilotPlan, checkPilotQuote, pilotTransport } = await import('./pilot.mjs')
  const { assess } = await import('./evidence.mjs')
  const { createHash } = await import('node:crypto')
  const { api, workers, live } = mock(count)
  const settings = { pilot:true, localCap:true }
  const pilot = pilotPlan(true,count)
  const rates = { e2b:0.0828, modal:0.11898 }
  let balance = 0.15
  api.plan = async ({only:[provider]}) => ({
    ok:true, placement:{provider,source:'house'}, rate:{usd:rates[provider],per:'hour'},
    requiredHoldUsd:rates[provider]/4, creditBalanceUsd:balance
  })
  await assert.rejects(plan(api,count,0.5,settings), /Insufficient available funds/)
  balance = 1
  const managedQuote = await plan(api,count,0.5,settings)
  checkPilotQuote(managedQuote,pilot)
  assert.equal(managedQuote.atQuotedRatesUsd.toFixed(5),count === 8 ? '0.20178' : '0.40356')
  const config = {api, workers, seed:317, checkpoint() {}, ceiling:0.5}
  assert.throws(() => fleet({...config,managedQuote:{...managedQuote,
    placements:managedQuote.placements.map(p => ({...p,quantity:2}))}}),/Invalid managed rate/)
  const create = api.create
  api.create = async opts => {
    const box = await create(opts)
    const info = box.getInfo
    box.getInfo = async () => {
      const status = await info()
      status.metadata.placement = {source:'house',rate:{usd:rates[opts.only[0]],per:'hour'}}
      return status
    }
    return box
  }
  let generations = 0
  const inference = broker({
    ids:workers.map(w => w.id), hybrid:true, model:pilot.model, key:'fixture',
    strategyTokens:pilot.strategyTokens,
    request:pilotTransport(async (_,opts) => {
      const content = JSON.parse(opts.body).max_completion_tokens === 64
        ? 'loot' : 'def decide(state,memory): pass # fixture ' + ++generations
      return Response.json({choices:[{finish_reason:'stop',message:{content}}]})
    },count)
  })
  const driver = fleet({...config, managedQuote, advise:inference.advise})
  await driver.prepare(inference.strategy)
  const replay = await play({mode:'mock', count, seed:317, driver})
  const clean = await driver.close()
  assert.ok(clean)
  assert.equal(live.size,0)
  Object.assign(replay,{lifecycle:driver.lifecycle, execution:driver.execution, model:pilot.model,
    hybrid:true, cleanupConfirmed:clean, inference:inference.records, recoveries:driver.recoveries})
  const digest = createHash('sha256').update(JSON.stringify(replay)).digest('hex')
  for (const worker of workers) worker.replayDigest = digest
  const report = assess(replay,workers)
  assert.deepEqual(report.issues,['requires-cloud-mode'])
  assert.deepEqual(report.metrics.placements,{e2b:count/2,modal:count/2})
  assert.equal(report.metrics.destroyed,count)
  assert.equal(report.metrics.distinctStrategies,count)
  assert.ok(report.metrics.modelRequests > count && report.metrics.modelRequests <= pilot.calls)
})

test('restricted probes use each opening view, then empty and combat views before one reset', async () => {
  const { initial, observation } = await import('../engine/rules.mjs')
  const { api, driver } = mock(8, {seed:317, advise:async () => 'balanced'})
  const { frame,size } = initial(8,317)
  const create = api.create
  const probes = new Map()
  const resets = new Set()
  api.create = async opts => {
    const box = await create(opts)
    const id = opts.label.slice(-3)
    const run = box.runCommand
    const write = box.filesystem.writeFile
    box.runCommand = cmd => {
      if (cmd.endsWith(' generated')) {
        const view = JSON.parse(Buffer.from(cmd.split('echo ')[1].split(' ')[0],'base64'))
        if (!probes.has(id)) probes.set(id, [])
        probes.get(id).push(view)
      }
      return run(cmd)
    }
    box.filesystem.writeFile = async (path,value) => {
      if (probes.has(id) && path.endsWith('/memory.json')) {
        assert.equal(probes.get(id).length, 3)
        assert.equal(resets.has(id), false)
        assert.deepEqual(JSON.parse(value),{id,turn:0,memory:{}})
        resets.add(id)
      }
      return write(path,value)
    }
    return box
  }
  await driver.prepare(async () => 'fixture')
  assert.equal(probes.size,8)
  assert.equal(resets.size,8)
  for (const [id,[view,empty,combat]] of probes) {
    assert.equal(view.size,19)
    assert.deepEqual(view,{...observation(frame,id,size),stance:'balanced'})
    assert.deepEqual(empty, { ...view, turn: 2, visible: [], loot: [] })
    assert.equal(combat.turn, 3)
    assert.equal(combat.self.id, id)
    assert.equal(combat.self.weapon, true)
    assert.equal(combat.visible.length, 1)
    assert.notEqual(combat.visible[0].id, id)
    assert.equal(combat.visible[0].x, combat.self.x + 1)
    assert.equal(combat.loot.length, 1)
  }
  assert.ok(await driver.close())
})

test('a bad first-batch candidate stops generation, preserves privacy and closes eight workers', async () => {
  for (const [status,stage] of [['missing-key','strategy accessed a missing key'],
    ['private-marker','strategy probe response'], ['upload','strategy upload'],
    [JSON.stringify({id:'S01',turn:1,action:{},recovered:false}), 'invalid strategy action']]) {
    const { driver, api, live } = mock(8)
    const create = api.create
    api.create = async opts => {
      const box = await create(opts)
      if (opts.label.endsWith('S01')) {
        const run = box.runCommand
        const write = box.filesystem.writeFile
        box.filesystem.writeFile = async (path,value) => {
          if (status === 'upload' && value === 'fixture') throw Error('private-marker')
          return write(path,value)
        }
        box.runCommand = cmd => cmd.endsWith(' generated')
          ? {exitCode:0,stdout:status,stderr:'private-marker'} : run(cmd)
      }
      return box
    }
    let calls = 0
    await assert.rejects(driver.prepare(async () => { calls++; return 'fixture' }), error => !error.message.includes('private-marker'))
    const failure = { id: 'S01', provider: 'e2b', stage }
    if (status !== 'upload') failure.probe = 'opening'
    assert.deepEqual(driver.failures, [failure])
    assert.equal(calls,4)
    assert.ok(await driver.close())
    assert.equal(live.size,0)
  }
})

test('second-batch S06 failure stops at the affected check and closes all sixteen workers', async () => {
  const cases = [
    [1, 'child-failure', 'restricted strategy process failed'],
    [1, 'attribute', 'strategy attribute error'],
    [2, 'value', 'strategy value error'],
    [3, 'serialization', 'action or memory is not finite JSON'],
    [2, 'interface', 'expected one plain decide(state, memory) function'],
    [2, 'import', 'strategy contains an import'],
    [2, 'child-timeout', 'strategy test timed out'],
    [3, 'recovered', 'strategy probe response'],
    [2, 'nonzero', 'strategy probe response'],
    [3, 'value\nprivate-marker', 'strategy probe response']
  ]
  for (const [stop, response, stage] of cases) {
    const { api, driver, live, workers } = mock(16, { seed: 317, bubblewrap: 'fixture' })
    const create = api.create
    let attempts = 0
    api.create = async opts => {
      const box = await create(opts)
      const run = box.runCommand
      box.runCommand = cmd => {
        if (!opts.label.endsWith('S06') || !cmd.endsWith(' generated')) return run(cmd)
        assert.ok(cmd.endsWith('runner.py --supplied generated'))
        const view = JSON.parse(Buffer.from(cmd.split('echo ')[1].split(' ')[0], 'base64'))
        assert.equal(view.turn, ++attempts)
        if (view.turn === 1) {
          assert.deepEqual(view.visible.map(b => b.id), ['S07'])
          assert.deepEqual(view.loot, [{ x: 6, y: 6, type: 'armor' }])
        }
        if (view.turn !== stop) return run(cmd)
        const stdout = response === 'recovered'
          ? JSON.stringify({ id: 'S06', turn: stop, recovered: true, action: { type: 'wait' } })
          : response === 'nonzero' ? 'value' : response
        return { exitCode: response === 'nonzero' ? 1 : 0, stdout, stderr: 'private-marker' }
      }
      return box
    }
    const calls = []
    await assert.rejects(driver.prepare(async id => { calls.push(id); return 'fixture' }), /Worker setup failed/)
    assert.equal(calls.length, 8)
    assert.equal(new Set(calls).size, 8)
    assert.equal(attempts, stop)
    assert.equal(driver.execution.length, 7)
    assert.deepEqual(driver.failures, [{
      id: 'S06', provider: 'modal', stage, probe: ['opening', 'empty', 'combat'][stop - 1]
    }])
    assert.deepEqual(driver.recoveries, [])
    assert.ok(await driver.close())
    assert.ok(workers.every(w => w.state === 'destroyed'))
    assert.equal(live.size, 0)
  }
})

test('a late setup write cannot resume provisioning after shutdown', async () => {
  const { api, driver, live } = mock(16, { setupMs: 50 })
  const create = api.create
  let release
  let writes = 0
  api.create = async opts => {
    const box = await create(opts)
    if (opts.label.endsWith('S16')) {
      box.filesystem.writeFile = async () => {
        if (++writes === 1) await new Promise(resolve => { release = resolve })
      }
    }
    return box
  }
  await assert.rejects(driver.prepare(), /workspace setup/)
  assert.equal(await driver.close(), true)
  assert.equal(live.size, 0)
  release()
  await sleep(0)
  assert.equal(writes, 1)
})

test('a sixteen-worker turn cannot borrow from the four-minute cleanup reserve', async t => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const { driver, live } = mock(16, { advise: async () => {
    now = 655_000
    return 'balanced'
  } })
  await driver.prepare()
  const views = turn => [{ self: { id: 'S01' }, turn }]
  for (let turn = 1; turn <= 8; turn++) await driver.decide(views(turn), turn)
  now = 653_000
  await assert.rejects(driver.decide(views(9), 9), /Match stopped/)
  assert.equal(await driver.close(), true)
  assert.equal(live.size, 0)
})
