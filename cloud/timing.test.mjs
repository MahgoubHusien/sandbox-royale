import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { timingReport } from '../web/timing.js'

const match = JSON.parse(readFileSync(new URL('../examples/breakwater-8.json', import.meta.url)))

test('shutdown wait differs from longest concurrent cleanup', () => {
  const { workers, ...stats } = timingReport(match)
  assert.deepEqual(stats, {
    end: 107614, count: 251, median: 225, p95: 379, peak: 3473, tail: 34171
  })
  const slowest = workers.find(w => w.name === 'Flint')
  assert.equal(slowest.turn, 29)
  assert.equal(slowest.done - slowest.start, 36527)
})

test('hide timings for simulated, incomplete or retried worker histories', () => {
  assert.equal(timingReport({ mode: 'mock' }), null)
  const lifecycle = match.lifecycle.slice(0, -1)
  assert.equal(timingReport({ ...match, lifecycle }), null)
  const last = match.lifecycle.at(-1)
  lifecycle.push({ ...last, type: 'unresolved' }, { ...last, type: 'destroying' }, last)
  assert.equal(timingReport({ ...match, lifecycle }), null)
})
