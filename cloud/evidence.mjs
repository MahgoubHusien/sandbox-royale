import { createHash } from 'node:crypto'
import { verify } from '../engine/index.mjs'
import { baseline, recoveryLabel } from './fleet.mjs'

const sha256 = data => createHash('sha256').update(data).digest('hex')
const timestamp = value => Number.isSafeInteger(value) && value >= 0

// Consistency checks on operator records only. A fabricated pair of files can pass.
// Never include input strings, exception messages or private handles in the report.
export function assess(replay, workers) {
  const issues = new Set()
  const metrics = {}
  try {
    verify(replay)
    if (replay.cleanupConfirmed !== true) issues.add("cleanup-or-journal-unconfirmed")
    if (replay.mode !== 'cloud') issues.add('requires-cloud-mode')
    const decisions = replay.frames.flatMap(frame => Object.values(frame.decisions))
    metrics.turns = replay.frames.length - 1
    metrics.decisions = decisions.length
    metrics.failed = decisions.filter(d => d.status !== 'ok').length
    metrics.maxDecisionMs = Math.max(...decisions.map(d => d.ms))
    if (metrics.failed || decisions.some(d => !timestamp(d.ms) || d.ms > 6000)) {
      issues.add('decision-failure-or-deadline')
    }
    inspectRecords(replay, workers, issues, metrics)
    inspectInference(replay, issues, metrics)
    inspectRecoveries(replay, issues, metrics)
  } catch {
    issues.add('invalid-replay-or-incomplete-records')
  }
  return { scope: 'controller-record-consistency', passed: issues.size === 0, metrics, issues: [...issues] }
}

function inspectRecoveries({ recoveries, frames, roster, winner }, issues, metrics) {
  if (!Array.isArray(recoveries)) {
    metrics.recoveries = null
    issues.add('missing-recovery-record')
    return
  }
  metrics.recoveries = recoveries.length
  if (!recoveries.length) return
  issues.add('strategy-fallback')
  const seen = new Set()
  metrics.fallbacks = []
  for (const entry of recoveries) {
    const { id, turn, reason } = entry ?? {}
    if (!roster.some(bot => bot.id === id) || seen.has(id) || !Number.isSafeInteger(turn) ||
        turn < 1 || frames[turn]?.decisions?.[id]?.status !== 'ok') {
      issues.add('invalid-recovery-record')
      continue
    }
    seen.add(id)
    const decisions = frames.slice(turn).filter(f => f.decisions?.[id]?.status === 'ok').length
    metrics.fallbacks.push({ id, turn, decisions, won: winner === id, reason: recoveryLabel(reason) })
  }
}

function inspectRecords(replay, workers, issues, metrics) {
  const { roster, lifecycle, execution, frames } = replay
  const count = roster.length
  if (!Array.isArray(workers) || workers.length !== count ||
      !Array.isArray(execution) || execution.length !== count ||
      !Array.isArray(lifecycle) || lifecycle.length !== 3 * count) {
    issues.add('incomplete-records')
    return
  }

  const handles = new Set()
  const strategies = new Set()
  const digest = sha256(JSON.stringify(replay))
  const trustedDigest = sha256(baseline)
  const generated = Object.hasOwn(replay, 'model')
  if (generated && (typeof replay.model !== 'string' || !replay.model.trim())) issues.add('invalid-model')
  const prefix = workers[0].label.slice(0, -3)
  if (!/^royale-.+-$/.test(prefix)) issues.add('invalid-run-label')

  const placements = { e2b: 0, modal: 0 }
  let destroyed = 0
  let maxTeardownMs = 0
  for (const [i, { id }] of roster.entries()) {
    const provider = i % 2 === 0 ? 'e2b' : 'modal'
    const worker = workers.find(w => w.id === id)
    const entry = execution.find(e => e.id === id)
    if (!worker || !entry || worker.label !== prefix + id || worker.replayDigest !== digest) {
      issues.add('manifest-mismatch')
      continue
    }
    if (typeof worker.handle === 'string' && worker.handle.trim()) handles.add(worker.handle.trim())
    if (worker.provider !== provider || entry.provider !== provider) issues.add('placement-mismatch')
    else placements[provider]++

    if (typeof entry.digest !== 'string' || !/^[a-f0-9]{64}$/.test(entry.digest) ||
        (generated ? entry.kind !== 'generated' : entry.kind !== 'trusted' || entry.digest !== trustedDigest)) {
      issues.add('strategy-mismatch')
    } else strategies.add(entry.digest)

    const death = frames.find(frame => frame.events.some(e => e.type === 'death' && e.target === id))
    const end = death?.turn ?? metrics.turns
    const events = lifecycle.filter(e => e.id === id)
    const [ready, start, finish] = events
    if (worker.state === 'destroyed' && events.length === 3 &&
        events.every(e => e.provider === provider) && ready.type === 'ready' && ready.turn === 0 &&
        start.type === 'destroying' && start.turn === end && finish.type === 'destroyed' &&
        Number.isInteger(finish.turn) && finish.turn >= end && finish.turn <= metrics.turns) {
      destroyed++
      if (timestamp(finish.ms) && timestamp(start.ms)) {
        maxTeardownMs = Math.max(maxTeardownMs, finish.ms - start.ms)
      }
    } else issues.add('lifecycle-or-cleanup-mismatch')
  }
  if (lifecycle.some((e, i) => !timestamp(e.ms) || e.ms > 900000 ||
      (i > 0 && (e.ms < lifecycle[i - 1].ms || e.turn < lifecycle[i - 1].turn)))) {
    issues.add('lifecycle-order')
  } else {
    metrics.elapsedMs = lifecycle.at(-1).ms
    metrics.allReadyMs = lifecycle[count - 1].ms
    if (destroyed === count) {
      metrics.maxTeardownMs = maxTeardownMs
      metrics.finalCleanupWaitMs = metrics.elapsedMs - lifecycle.findLast(e => e.type === 'destroying').ms
    }
  }
  if (handles.size !== count) issues.add('missing-or-duplicate-handle')
  Object.assign(metrics, { placements, destroyed, distinctHandles: handles.size, distinctStrategies: strategies.size })
}

function inspectInference({ inference, roster, frames, model, hybrid }, issues, metrics) {
  if (!Array.isArray(inference) || (hybrid !== undefined && typeof hybrid !== 'boolean') || (hybrid && !model)) {
    issues.add('invalid-inference-record')
    return
  }
  // The verified decision keys identify who was alive at the start of a turn.
  const expected = new Set()
  if (model) for (const { id } of roster) expected.add(id + ':0')
  if (hybrid) {
    for (let turn = 9; turn < frames.length; turn += 8) {
      for (const id of Object.keys(frames[turn].decisions)) expected.add(id + ':' + turn)
    }
  }
  metrics.modelRequests = inference.length
  for (const { id, turn, type, status } of inference) {
    if (typeof id !== 'string' || !timestamp(turn) || type !== (turn ? 'advice' : 'generation') ||
        !expected.delete(id + ':' + turn)) issues.add('unexpected-model-request')
    if (status !== 'ok') issues.add('inference-failure')
  }
  if (expected.size) issues.add('missing-model-request')
}
