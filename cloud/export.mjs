import { verify } from '../engine/index.mjs'
import { assess } from './evidence.mjs'

// The referee verifies every field inside roster and frames. Everything outside
// those structures is projected explicitly, even after a successful assessment.
export function publicReplay(input, workers) {
  verify(input)
  const { version, mode, seed, size, roster, frames, winner } = input
  if (!Number.isSafeInteger(seed) || seed < 1 || seed > 0xffffffff) throw Error('Invalid seed')
  const replay = { version, mode, seed, size, roster, frames, winner, lifecycle: [] }
  if (mode !== 'cloud') return replay

  const report = assess(input, workers)
  if (!report.passed) throw Error('Cloud records failed assessment')
  replay.cleanupConfirmed = true
  replay.recoveries = []
  replay.hybrid = input.hybrid === true
  replay.execution = roster.map(({ id }) => {
    const { provider, kind } = input.execution.find(e => e.id === id)
    return { id, provider, kind }
  })
  replay.lifecycle = input.lifecycle.map(({ id, provider, turn, type, ms }) =>
    ({ id, provider, turn, type, ms }))
  replay.inference = input.inference.map(({ id, turn, type, status }) =>
    ({ id, turn, type, status }))
  return replay
}
