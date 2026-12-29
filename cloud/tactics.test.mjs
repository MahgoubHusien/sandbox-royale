import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const source = fileURLToPath(new URL('trusted.py', import.meta.url))

function run(overrides = {}, memory = {}) {
  const view = {
    turn: 1, size: 15, self: { id: 'S01', x: 7, y: 7, weapon: false, medkits: 0, hp: 100, armor: 0 },
    visible: [], loot: [], zone: { x: 7, y: 7, radius: 11 }, ...overrides
  }
  const script = `
import json, sys, runpy
view, memory = json.load(sys.stdin)
action = runpy.run_path(sys.argv[1])["decide"](view, memory)
print(json.dumps([action, memory]))
`
  return JSON.parse(execFileSync('python3', ['-I', '-S', '-c', script, source], {
    input: JSON.stringify([view, memory]), env: { PATH: process.env.PATH }
  }))
}

test('four-step search can prefer a distant weapon to a nearby medkit', () => {
  const view = { loot: [{ x: 7, y: 6, type: 'medkit' }, { x: 11, y: 7, type: 'weapon' }] }
  const result = run(view)
  assert.deepEqual(result[0], { type: 'move', direction: 'E' })
  assert.deepEqual(run(view), result)
  assert.ok(result[1].expanded > 4 && result[1].expanded <= 161)
})

test('safe center holds position and does not pursue loot through the storm', () => {
  const [action] = run({ zone: { x: 7, y: 7, radius: 0 }, loot: [{ x: 8, y: 7, type: 'weapon' }] })
  assert.equal(action.type, 'wait')
  assert.equal(run({ zone: { x: 10, y: 7, radius: 0 } })[0].direction, 'E')
})

test('an attack refreshes memory and prioritizes the least protected target', () => {
  const visible = [
    { id: 'S02', x: 7, y: 6, hp: 10, armor: 40 },
    { id: 'S03', x: 8, y: 7, hp: 20, armor: 0 }
  ]
  const [action, memory] = run({ visible }, { loot: [{ x: 6, y: 7, type: 'armor' }] })
  assert.deepEqual(action, { type: 'attack', target: 'S03' })
  assert.deepEqual(memory.loot, [])
  assert.equal(memory.expanded, 0)
})
