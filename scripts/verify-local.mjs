import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function verifyLocal({ summary, events }) {
  assert.equal(summary.mode, 'local subprocesses, no isolation claim')
  const expected = new Map()
  for (const alias of 'ABCD') {
    const worker = summary.workers.find(w => w.alias === alias)
    const rounds = alias === 'D' ? 50 : 100
    assert.equal(worker?.count, alias === 'D' ? 49 : 100)
    assert.equal(worker.cleaned, true)
    for (let turn = 1; turn <= rounds; turn++) {
      expected.set(alias + turn, alias === 'D' && turn === 50 ? 'expected failure' : 'ok')
    }
  }
  assert.equal(summary.workers.length, 4)
  for (const { alias, turn, status } of events) {
    assert.ok(/^[A-D]$/.test(alias) && Number.isInteger(turn))
    const key = alias + turn
    assert.ok(expected.has(key), 'Duplicate or unexpected event ' + key)
    assert.equal(status, expected.get(key), 'Incorrect outcome for ' + key)
    expected.delete(key)
  }
  assert.equal(expected.size, 0, 'Missing worker events')
  assert.equal(summary.attempts, 350)
  assert.equal(summary.successful, 349)
  assert.equal(summary.expectedFailures, 1)
  assert.equal(summary.passed, true)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = execFileSync(process.execPath, ['probe.mjs', 'local'], { encoding: 'utf8' })
  const id = output.match(/^Run ([a-f0-9-]{36}) local processes only$/m)?.[1]
  assert.ok(id, 'No local run ID found')
  const report = 'runs/' + id + '/report.json'
  verifyLocal(JSON.parse(readFileSync(report, 'utf8')))
  console.log('Local checks passed. D failed on round 50. A, B and C finished round 100.')
  console.log('Cloud execution was not tested. Report:', report)
}
