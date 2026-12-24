import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, observation, resolve, result } from './rules.mjs'

function duel(a, b, mutate = () => {}) {
  const {size, frame} = initial(4, 42)
  frame.bots = frame.bots.slice(0, 2)
  frame.loot = []
  Object.assign(frame.bots[0], {x: 4, y: 4})
  Object.assign(frame.bots[1], {x: 5, y: 4})
  mutate(frame)
  return resolve({frames: [frame], size, seed: 42}, {
    S01: {action: a, status: 'ok'}, S02: {action: b, status: 'ok'}
  })
}
const move = direction => ({type: 'move', direction})
const shoot = target => ({type: 'attack', target})

test('separate observations hide remote objects and prevent aliases', () => {
  const {frame, size} = initial(4, 7)
  const view = observation(frame, 'S01', size)
  assert.equal(view.visible.length, 0)
  assert.ok(view.loot.length < frame.loot.length)
  view.self.hp = 1
  assert.equal(frame.bots[0].hp, 100)
})

test('block swaps, conflicts and malformed commands', () => {
  assert.deepEqual(duel(move('E'), move('W')).bots.map(b=>b.x), [4, 5])
  const conflict = duel(move('E'), move('W'), f => f.bots[1].x = 6)
  assert.deepEqual(conflict.bots.map(b=>b.x), [4, 6])
  assert.equal(duel({...move('E'), hp: 900}).decisions.S01.status, 'invalid')
  assert.equal(duel(shoot('S01')).bots[0].hp, 100)
})

test('both lethal hits land and a mutual elimination is a draw', () => {
  const f = duel(shoot('S02'), shoot('S01'), f => {
    for (const bot of f.bots) Object.assign(bot, {weapon: true, hp: 30})
  })
  assert.equal(result(f), null)
  assert.equal(f.loot.length, 2)
})

test('locks range before movement, then collects armor before applying damage', () => {
  const state = duel(shoot('S02'), move('E'), f => f.loot.push({x:6,y:4,type:'armor'}))
  assert.equal(state.bots[1].armor, 20)
  assert.equal(state.bots[1].hp, 100)
  assert.equal(state.loot.length, 0)
})

test('healing consumes a medkit', () => {
  const f = duel({type:'heal'}, shoot('S01'), f => Object.assign(f.bots[0], {hp: 10, medkits: 1}))
  assert.equal(f.bots[0].hp, 25)
  assert.equal(f.bots[0].medkits, 0)
})
