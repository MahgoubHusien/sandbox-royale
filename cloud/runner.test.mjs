import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('trusted fixture recalls loot across interpreters and rejects duplicate turns', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'trusted-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  copyFileSync(new URL('./trusted.py', import.meta.url), join(cwd, 'strategy.py'))
  copyFileSync(new URL('./runner.py', import.meta.url), join(cwd, 'runner.py'))
  writeFileSync(join(cwd, 'memory.json'), JSON.stringify({ id: 'S01', turn: 0, memory: {} }))
  const move = (turn, y, loot) => spawnSync('python3', ['-I', '-S', 'runner.py', 'trusted'], {
    cwd, encoding: 'utf8', env: { PATH: process.env.PATH },
    input: JSON.stringify({ turn, self: { id: 'S01', x: 6, y, medkits: 0, weapon: false },
      zone: { x: 7, y: 7, radius: 10 }, size: 15, visible: [], loot })
  })
  const item = { type: 'weapon', x: 6, y: 0 }
  assert.equal(JSON.parse(move(1, 6, [item]).stdout).action.direction, 'N')
  assert.equal(JSON.parse(move(2, 7, []).stdout).action.direction, 'N')
  assert.notEqual(move(2, 7, []).status, 0)
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'memory.json'))).memory.loot, [item])
})

test('oversized memory cannot replace the last valid checkpoint', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'memory-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  copyFileSync(new URL('./runner.py', import.meta.url), join(cwd, 'runner.py'))
  writeFileSync(join(cwd, 'strategy.py'), 'def decide(state, memory):\n    memory["key"]="."*3000\n    return {"type":"wait"}\n')
  const initial = JSON.stringify({ id: 'S01', turn: 0, memory: {} })
  writeFileSync(join(cwd, 'memory.json'), initial)
  const result = spawnSync('python3', ['-I', '-S', 'runner.py', 'trusted'], {
    cwd, encoding: 'utf8', env: { PATH: process.env.PATH },
    input: JSON.stringify({ turn: 1, self: { id: 'S01' } })
  })
  assert.match(result.stderr, /private memory exceeds/)
  assert.equal(readFileSync(join(cwd, 'memory.json'), 'utf8'), initial)
})
