import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { play, verify } from '../engine/index.mjs'

// Cross the real JSON and process boundaries with checked-in Python only.
// Separate temp directories test persistence. They provide no security boundary.
test('four trusted Python fighters finish a match with independent checkpoints', async (t) => {
  const dirs = new Map()
  t.after(async () => {
    for (const cwd of dirs.values()) await rm(cwd, { recursive: true, force: true })
  })
  async function decideOne(view) {
    const id = view.self.id
    if (!dirs.has(id)) {
      const cwd = await mkdtemp(join(tmpdir(), 'royale-'))
      dirs.set(id, cwd)
      await copyFile(new URL('./runner.py', import.meta.url), join(cwd, 'runner.py'))
      await copyFile(new URL('./trusted.py', import.meta.url), join(cwd, 'strategy.py'))
      await writeFile(join(cwd, 'memory.json'), JSON.stringify({ id, turn: 0, memory: {} }))
    }
    const cwd = dirs.get(id)
    const data = await new Promise((resolve, reject) => {
      const options = { cwd, env: { PATH: process.env.PATH }, timeout: 5000 }
      const child = execFile('python3', ['-I', '-S', 'runner.py', 'trusted'], options, (err, stdout) =>
        err ? reject(err) : resolve(stdout)
      )
      child.stdin.on('error', reject)
      child.stdin.end(JSON.stringify(view))
    })
    const response = JSON.parse(data)
    assert.equal(response.id, id)
    assert.equal(response.turn, view.turn)
    const checkpoint = JSON.parse(await readFile(join(cwd, 'memory.json')))
    assert.equal(checkpoint.turn, view.turn)
    assert.equal(checkpoint.id, id)
    assert.ok(checkpoint.memory.expanded >= 0 && checkpoint.memory.expanded <= 161)
    return [id, { action: response.action, ms: 0, status: 'ok' }]
  }
  const driver = {
    async decide(views) {
      return Object.fromEntries(await Promise.all(views.map(decideOne)))
    }
  }
  const replay = await play({ count: 4, seed: 317, mode: 'mock', driver })
  assert.equal(dirs.size, 4)
  assert.ok(verify(replay))
  const decisions = replay.frames.flatMap((f) => Object.values(f.decisions))
  assert.ok(decisions.every((d) => d.status === 'ok'))
  t.diagnostic(
    'Local Python only. Turns ' + (replay.frames.length - 1) + ', decisions ' + decisions.length
  )
})
