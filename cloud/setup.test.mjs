import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('CLI records a private second-batch failure after cleanup without saving a replay', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'setup-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  // All transports are replaced in a disposable process. No strategy is executed.
  const script = `
    import { compute } from '${import.meta.resolve('computesdk')}'
    const instances = new Map()
    const rate = { usd: 0.25, per: 'hour' }
    globalThis.fetch = async (url, opts) => {
      if (opts.method === 'GET' && url.endsWith('/models/gpt-5.4-mini')) {
        return Response.json({ object: 'model', id: 'gpt-5.4-mini' })
      }
      if (!url.endsWith('/chat/completions')) throw Error('unexpected request')
      const content = 'def decide(state, memory): pass # private-marker'
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
    }
    Object.assign(compute.instances, {
      async plan({ only }) {
        return { ok: true, placement: { provider: only[0], source: 'house' }, rate,
          creditBalanceUsd: 2, requiredHoldUsd: 0.0625 }
      },
      async create({ label, only, timeout }) {
        const id = label.slice(-3)
        const instanceId = 'private-handle-' + id
        let stopped = false
        const box = {
          instanceId, filesystem: { async writeFile() {} },
          stop() { stopped = true },
          async getInfo() {
            const metadata = { label, provider: only[0], placement: { rate, source: 'house' },
              platformStatus: stopped ? 'destroyed' : 'running' }
            return { metadata, timeout, status: stopped ? 'stopped' : 'running' }
          },
          async runCommand(cmd) {
            if (cmd.startsWith('mkdir')) return { exitCode: 0 }
            const { turn } = JSON.parse(Buffer.from(cmd.split('echo ')[1].split(' ')[0], 'base64'))
            const failed = id === 'S06' && cmd.endsWith(' generated') && turn === 2
            const stdout = failed ? 'value' : JSON.stringify({ id, turn, recovered: false, action: { type: 'wait' } })
            return { exitCode: 0, stdout, stderr: 'private-marker' }
          }
        }
        instances.set(instanceId, box)
        return box
      },
      async getById(id) { return instances.get(id) },
      async destroy(id) { instances.get(id).stop() }
    })
    process.argv = ['node', 'cloud/cli.mjs', 'run', '--pilot', '--hybrid', '--count', '16',
      '--seed', '317', '--hourly-cap', '0.5', '--accept-local-cap', '--approve-compute', '--approve-model']
    await import('${new URL('./cli.mjs', import.meta.url).href}')
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd, encoding: 'utf8', timeout: 10000,
    env: { COMPUTE_API_KEY: 'fixture', OPENAI_API_KEY: 'fixture' }
  })
  assert.equal(result.status, 1)
  assert.doesNotMatch(result.stdout + result.stderr, /private-marker|private-handle|fixture/)
  assert.match(result.stderr, /S06 · modal · empty · strategy value error/)
  assert.match(result.stdout, /Controller confirmed destroyed workers: 16/)
  const runs = join(cwd, 'runs')
  const ids = readdirSync(runs)
  assert.equal(ids.length, 1)
  const dir = join(runs, ids[0])
  assert.deepEqual(readdirSync(dir).sort(), ['failures.json', 'fleet.json', 'inference.json', 'lifecycle.json'])
  const read = name => JSON.parse(readFileSync(join(dir, name + '.json')))
  assert.equal(statSync(join(dir, 'failures.json')).mode & 0o077, 0)
  assert.deepEqual(read('failures'), [{ id: 'S06', provider: 'modal', probe: 'empty', stage: 'strategy value error' }])
  assert.equal(read('inference').length, 8)
  assert.equal(read('fleet').filter(w => w.state === 'destroyed').length, 16)
  assert.equal(read('lifecycle').filter(e => e.type === 'ready').length, 7)
})
