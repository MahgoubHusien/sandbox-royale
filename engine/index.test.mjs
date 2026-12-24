import test from 'node:test'
import assert from 'node:assert/strict'
import {play, verify} from './index.mjs'

test('all arena sizes support deterministic serializable matches', async () => {
  for (const count of [4, 8, 16, 32]) {
    for (const seed of [1, 42, 262]) {
      const replay = await play({count, seed})
      assert.equal(verify(JSON.parse(JSON.stringify(replay))), true)
      assert.deepEqual(await play({count, seed}), replay)
      assert.ok(replay.frames.length <= 65)
      for (const frame of replay.frames) {
        const living = frame.bots.filter(b => b.hp)
        assert.equal(new Set(living.map(b => b.x + ',' + b.y)).size, living.length)
      }
    }
  }
})

test('reject altered state, action, roster, mode, duration and result', async () => {
  const replay = await play({seed: 262})
  for (const change of [
    r => r.frames[3].bots[0].hp++,
    r => r.frames[1].decisions.S01.action = {type:'bad'},
    r => r.frames[1].decisions.S02.status = 'unknown',
    r => r.roster[0].name = 'Other',
    r => r.mode = 'cloud',
    r => r.frames.pop(),
    r => r.frames.push(r.frames[0]),
    r => r.winner = 'S99'
  ]) {
    const copy = structuredClone(replay)
    change(copy)
    assert.throws(() => verify(copy))
  }
})

test('external drivers cannot silently fall back to local decisions', async () => {
  await assert.rejects(play({mode:'cloud'}))
  await assert.rejects(play({mode:'local',driver:{}}))
  await assert.rejects(play({mode:'mock',driver:{decide: () => ({})}}), /All drivers failed/)
})

test('three timeouts retire one fighter and the clock still advances', async () => {
  const calls = []
  const driver = {
    decide(views) {
      return Object.fromEntries(views.map(({self}) => [self.id, {
        action: {type:'wait'}, status: self.id === 'S02' ? 'timeout' : 'ok', ms: 10
      }]))
    },
    retire(id, turn) { calls.push([id, turn]) }
  }
  const replay = await play({mode:'mock', count:4, driver})
  assert.equal(verify(replay), true)
  assert.deepEqual(calls.filter(([id]) => id === 'S02'), [['S02',3]])
  assert.equal(replay.frames[4].decisions.S02, undefined)
  assert.ok(replay.frames.at(-1).turn > 10)
  replay.frames[4].bots[0].hp++
  assert.throws(() => verify(replay), /turn 4/)
})
