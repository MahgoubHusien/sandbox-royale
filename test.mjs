import { verifyLocal } from './scripts/verify-local.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { run, validate, host, retire, plan } from './probe.mjs'
test('platform needs a real provider', () => {
  assert.equal(host({ provider: 'platform' }), undefined)
  assert.equal(host({ provider: 'platform', metadata: { provider: 'modal' } }), 'modal')
  assert.equal(host({ provider: 'private-marker' }), undefined)
})
test('counter previews allow only confirmed providers, known units and numeric costs', async t => {
  const rows = []
  t.mock.method(console, 'log', row => rows.push(row))
  const marker = 'private-marker'
  const client = { async plan({ only: [provider] }) {
    return provider === 'e2b'
      ? { ok: true, placement: { provider }, rate: { usd: 0.25, per: 'hour', debug: marker },
          requiredHoldUsd: 0, estimatedCostUsd: 0.05 }
      : { ok: marker, placement: { provider: marker }, reason: marker, rate: { usd: 1, per: marker },
          requiredHoldUsd: { detail: marker }, estimatedCostUsd: marker }
  } }
  await assert.rejects(plan(client), /Placement unavailable/)
  assert.doesNotMatch(JSON.stringify(rows), /private-marker/)
  assert.deepEqual(rows[0].rate, { usd: 0.25, per: 'hour' })
  assert.equal(rows[0].holdUsdEach, 0)
  assert.equal(rows[1].ok, false)
  assert.equal(rows[1].rate, undefined)
})
test('reject stale or cross-worker output and unexpected errors', () => {
  for (const [owner, count] of [
    ['A', 4],
    ['D', 5]
  ]) {
    assert.throws(() =>
      validate({ alias: 'A' }, 5, { exitCode: 0, stdout: JSON.stringify({ owner, count }) })
    )
  }
  assert.throws(() => validate({ alias: 'D' }, 50, { exitCode: 42, stderr: 'wrong fault' }))
  assert.throws(() => validate({ alias: 'D' }, 50, { exitCode: 42, stderr: 'warning\nEXPECTED_FAULT' }))
})
for (const fault of ['wrong host', 'partial create', 'missing ID', 'blank ID', 'wrong label', 'normal', 'delete failed']) {
  test('fake transport / ' + fault, async (t) => {
    const root = mkdtempSync(tmpdir() + '/test-')
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const live = new Set()
    let calls = 0
    const client = {
      async create(o) {
        const id = o.label.at(-1)
        if (fault === 'partial create' && id === 'A') throw Error('unknown')
        if (id === 'D') await sleep(15)
        live.add(id)
        return {
          instanceId: id === 'A' && fault === 'missing ID' ? undefined
            : id === 'A' && fault === 'blank ID' ? ' ' : id,
          async getInfo() {
            return {
              status: 'running',
              provider: 'platform',
              timeout: o.timeout,
              metadata: {
                label: id === 'A' && fault === 'wrong label' ? 'unrelated' : o.label,
                provider: fault === 'wrong host' ? 'other' : o.only[0]
              }
            }
          },
          async runCommand(command) {
            calls++
            const [, owner, n] = command.match(/python3 - ([A-D]) (\d+)/)
            assert.equal(owner, id)
            if (owner === 'D' && n === '50') return { exitCode: 42, stderr: 'EXPECTED_FAULT' }
            return { exitCode: 0, stdout: JSON.stringify({ owner, count: Number(n) }) }
          }
        }
      },
      async destroy(id) {
        if (fault === 'delete failed' && id === 'B') throw Error('unconfirmed')
        live.delete(id)
      },
      async list() {
        return [...live].map((instanceId) => ({ instanceId }))
      }
    }
    if (fault === 'normal') await run(true, client, root)
    else await assert.rejects(run(true, client, root), fault === 'wrong host' ? /placement/ : /cleanup/)
    assert.equal(calls, ['normal', 'delete failed'].includes(fault) ? 350 : 0)
    if (['missing ID', 'blank ID', 'wrong label'].includes(fault)) {
      assert.deepEqual([...live], ['A'])
      const dir = root + '/' + readdirSync(root)[0]
      const [worker] = JSON.parse(readFileSync(dir + '/private.json')).roster
      assert.equal(worker.cleaned, undefined)
      if (fault !== 'wrong label') {
        assert.equal(worker.pending, true)
        assert.equal(worker.id, undefined)
      }
      assert.equal(JSON.parse(readFileSync(dir + '/report.json')).summary.passed, false)
    } else assert.equal(live.size, fault === 'delete failed' ? 1 : 0)
  })
}

test('local report must account for each turn even when totals match', () => {
  const report = JSON.parse(readFileSync(new URL('./local-report.json', import.meta.url)))
  verifyLocal(report)
  report.events[0] = report.events[1]
  assert.throws(() => verifyLocal(report), /Duplicate/)
})

test('local report must show the survivors finished after the fault', () => {
  const report = JSON.parse(readFileSync(new URL('./local-report.json', import.meta.url)))
  report.events = report.events.filter((e) => e.alias !== 'C' || e.turn <= 50)
  assert.throws(() => verifyLocal(report), /Missing worker events/)
})

test('probe refuses to destroy a sandbox with the wrong ownership label', async () => {
  const worker = { id: 'example', label: 'expected' }
  const api = {
    async getById() {
      return {
        instanceId: worker.id,
        async getInfo() {
          return { metadata: { label: 'other' } }
        }
      }
    },
    async destroy() {
      assert.fail('unexpected destroy')
    }
  }
  await assert.rejects(
    retire(worker, null, () => {}, api),
    /Ownership mismatch/
  )
})

test('counter recovery refuses an ambiguous older manifest or a different worker ID', async () => {
  const worker = { label: 'expected', pending: false }
  await assert.rejects(retire(worker, null, () => {}, {}), /unknown creation outcome/)
  const box = { instanceId: 'other', async getInfo() { return { metadata: { label: 'expected' } } } }
  await assert.rejects(retire({ ...worker, id: 'expected' }, box, () => {}, {}), /Ownership mismatch/)
})
