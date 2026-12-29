import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {play, verify} from './index.mjs'

test('replay verification errors omit private paths and input excerpts', t => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const file = join(dir, 'private-marker.json')
  for (const data of [null, 'private-marker', '{"version":"private-marker"}']) {
    if (data) writeFileSync(file, data)
    const result = spawnSync(process.execPath, ['engine/cli.mjs', 'verify', file], {
      encoding: 'utf8', env: {}
    })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /^Replay verification failed/)
    assert.doesNotMatch(result.stderr, /private-marker/)
  }
  const result = spawnSync(process.execPath, ['engine/cli.mjs', 'play', '--out', join(file, 'out.json')], {
    encoding: 'utf8', env: {}
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /^Local replay creation failed/)
  assert.doesNotMatch(result.stderr, /private-marker/)
})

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
