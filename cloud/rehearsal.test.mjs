import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rehearse } from './rehearsal.mjs'

test('four trusted Python fighters finish a match with independent checkpoints', async (t) => {
  const replay = await rehearse()
  assert.equal(replay.mode, 'mock')
  assert.equal(replay.frames.length, 20)
  const decisions = replay.frames.flatMap((f) => Object.values(f.decisions))
  assert.equal(decisions.length, 64)
  assert.ok(decisions.every((d) => d.status === 'ok'))
  t.diagnostic('Local Python only. Turns 19, decisions 64')
})
