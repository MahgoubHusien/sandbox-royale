import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { play } from '../engine/index.mjs'
import { baseline, roster } from './fleet.mjs'
import { assess } from './evidence.mjs'

const digest = value => createHash('sha256').update(value).digest('hex')

function bind({ replay, workers }) {
  for (const worker of workers) worker.replayDigest = digest(JSON.stringify(replay))
  return assess(replay, workers)
}

// Synthetic controller records deliberately mimic a cloud file. They cannot prove provenance.
async function fixture(hybrid = false) {
  const workers = roster('private-run', 4)
  const inference = []
  const lifecycle = []
  const execution = []
  const record = ({ id, provider }, turn, type) =>
    lifecycle.push({ id, provider, turn, type, ms: 100 * lifecycle.length })
  for (const worker of workers) {
    const { id, provider } = worker
    worker.handle = 'private-handle-' + id
    worker.state = 'ready'
    record(worker, 0, 'ready')
    execution.push({ id, provider, digest: digest(hybrid ? id : baseline), kind: hybrid ? 'generated' : 'trusted' })
    if (hybrid) inference.push({ id, turn: 0, type: 'generation', status: 'ok' })
  }
  const driver = {
    decide(views, turn) {
      return Object.fromEntries(views.map(({ self: { id } }) => {
        if (hybrid && turn > 1 && turn % 8 === 1) inference.push({ id, turn, type: 'advice', status: 'ok' })
        return [id, { status: 'ok', action: { type: 'wait' }, ms: 1 }]
      }))
    },
    retire(id, turn) {
      const worker = workers.find(w => w.id === id)
      record(worker, turn, 'destroying')
      record(worker, turn, 'destroyed')
      worker.state = 'destroyed'
    }
  }
  const replay = await play({ mode: 'cloud', count: 4, driver })
  for (const worker of workers) {
    if (worker.state === 'ready') driver.retire(worker.id, replay.frames.length - 1)
  }
  if (hybrid) replay.model = 'fixture'
  Object.assign(replay, { lifecycle, execution, hybrid, inference, cleanupConfirmed: true, recoveries: [] })
  return { replay, workers }
}

test('report exposes aggregate consistency checks only', async () => {
  for (const hybrid of [false, true]) {
    const data = await fixture(hybrid)
    const report = bind(data)
    assert.deepEqual(report.issues, [])
    assert.equal(report.passed, true)
    assert.deepEqual(report.metrics.placements, { e2b: 2, modal: 2 })
    assert.equal(report.metrics.destroyed, 4)
    assert.equal(report.metrics.distinctStrategies, hybrid ? 4 : 1)
    assert.equal(report.metrics.modelRequests, data.replay.inference.length)
    assert.ok(!JSON.stringify(report).includes('private'))
    data.replay.frames[1].decisions.S01.ms++
    assert.equal(assess(data.replay, data.workers).passed, false)
  }
})

test('reject inconsistent or degraded records even with matching file digests', async () => {
  const original = await fixture(true)
  const mutations = [
    ({ replay }) => { replay.mode = 'mock' },
    ({ replay }) => { replay.frames[1].bots[0].hp-- },
    ({ replay }) => { replay.frames[1].decisions.S01.ms = 6001 },
    ({ replay }) => { replay.frames[1].decisions.S01.status = 'timeout' },
    ({ workers }) => { workers[0].handle = workers[1].handle },
    ({ workers }) => { workers[0].label = 'private-other-run' },
    ({ workers }) => { workers[0].state = 'unresolved' },
    ({ replay }) => { replay.execution[0].provider = 'modal' },
    ({ replay }) => { replay.execution[1] = replay.execution[0] },
    ({ replay }) => { replay.execution[0].digest = 'private-whatever' },
    ({ replay }) => { replay.lifecycle.pop() },
    ({ replay }) => { replay.lifecycle.at(-1).turn = 0 },
    ({ replay }) => { replay.lifecycle.at(-1).ms = 0 },
    ({ replay }) => { replay.inference[0] = replay.inference[1] },
    ({ replay }) => { replay.inference.at(-1).status = 'fallback' },
    ({ replay }) => { replay.inference.pop() },
    ({ replay }) => { replay.lifecycle.at(-1).ms = 1700000000000 },
    ({ replay }) => { replay.cleanupConfirmed = false },
    ({ replay }) => { delete replay.cleanupConfirmed },
    ({ replay }) => { replay.recoveries.push({ id: 'S01', turn: 1 }) }
  ]
  for (const mutate of mutations) {
    const data = structuredClone(original)
    mutate(data)
    const report = bind(data)
    assert.equal(report.passed, false, String(mutate))
    assert.ok(!JSON.stringify(report).includes('private'))
  }
  assert.equal(assess(null, null).passed, false)
})

import { publicReplay } from './export.mjs'

test('cloud export drops private metadata and requires the original matching manifest', async () => {
  const data = await fixture(true)
  const { replay, workers } = data
  const marker = 'private-marker'
  replay.model = marker
  replay.operator = marker
  replay.failures = [{ id: 'S06', stage: marker, probe: 'opening' }]
  for (const rows of [replay.inference, replay.lifecycle, replay.execution]) rows[0].debug = marker
  assert.ok(bind(data).passed)
  const clean = publicReplay(replay, workers)
  assert.ok(!Object.hasOwn(clean, 'failures'))
  const json = JSON.stringify(clean)
  assert.ok(!json.includes(marker) && !json.includes('private-handle') && !json.includes('digest'))
  assert.equal(clean.lifecycle.length,12)
  assert.deepEqual(clean.frames,replay.frames)
  assert.throws(() => publicReplay(replay), /assessment/)
  workers[0].state = 'unresolved'
  assert.throws(() => publicReplay(replay,workers), /assessment/)
})

test('local exports omit arbitrary metadata and reject extra fields in verified frames', async () => {
  const replay = await play({ count:4 })
  replay.lifecycle = [{ debug:'private-marker' }]
  assert.deepEqual(publicReplay(replay).lifecycle,[])
  replay.frames[0].extra = 'private-marker'
  assert.throws(() => publicReplay(replay), /Frame mismatch/)
})

test('malformed private JSON cannot leak input or a private path to build logs', async t => {
  const { spawnSync } = await import('node:child_process')
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'private-run-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'match.json')
  writeFileSync(path, 'sensitive-marker')
  const result = spawnSync(process.execPath, ['scripts/build.mjs',path], { encoding:'utf8' })
  assert.equal(result.status,1)
  assert.match(result.stderr,/export refused/)
  assert.ok(!result.stderr.includes('sensitive-marker') && !result.stderr.includes(dir))
})

test('old and new fallback records count the switching turn and remain disqualified', async () => {
  const data = await fixture(true)
  const { replay } = data
  const turns = replay.frames.filter(f => f.decisions?.S03).map(f => f.turn)
  const turn = turns.at(-4)
  for (const [reason, expected] of [[undefined,'unknown'],['private-marker','unknown'],['child-timeout','child-timeout']]) {
    replay.recoveries = [{id:'S03',turn,reason}]
    const report = bind(data)
    assert.equal(report.passed,false)
    assert.deepEqual(report.issues,['strategy-fallback'])
    assert.equal(report.metrics.failed,0)
    assert.deepEqual(report.metrics.fallbacks,[{id:'S03',turn,decisions:4,won:replay.winner === 'S03',reason:expected}])
    assert.ok(!JSON.stringify(report).includes('private-marker'))
  }
  replay.recoveries = [{id:'private-marker',turn:1}, {id:'S03',turn:0}]
  const bad = bind(data)
  assert.ok(bad.issues.includes('invalid-recovery-record'))
  assert.deepEqual(bad.metrics.fallbacks,[])
  delete replay.recoveries
  assert.deepEqual(bind(data).issues,['missing-recovery-record'])
})

test('teardown may finish later but must start at elimination and finish within the match', async () => {
  const data = await fixture(true)
  const { lifecycle, frames } = data.replay
  const end = frames.length - 1
  const start = lifecycle.find(e => e.type === 'destroying' && e.turn < end)
  assert.ok(start)
  const index = lifecycle.findIndex(e => e.id === start.id && e.type === 'destroyed')
  const [finish] = lifecycle.splice(index, 1)
  finish.ms = lifecycle.at(-1).ms + 36000
  finish.turn = end
  lifecycle.push(finish)
  const report = bind(data)
  assert.deepEqual(report.issues, [])
  assert.equal(report.metrics.maxTeardownMs, finish.ms - start.ms)
  assert.ok(report.metrics.finalCleanupWaitMs >= 36000)
  finish.turn = end + 1
  assert.equal(bind(data).passed, false)
  finish.turn = end
  start.turn++
  assert.equal(bind(data).passed, false)
})
