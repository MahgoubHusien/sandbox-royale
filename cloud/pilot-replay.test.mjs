import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { verify } from '../engine/index.mjs'
import { validateLifecycle } from '../web/lifecycle.js'

test('reviewed pilot builds offline without allowing arbitrary cloud imports', t => {
  const output = mkdtempSync(join(tmpdir(), 'pilot-replay-'))
  t.after(() => rmSync(output, {recursive:true, force:true}))
  const build = path => execFileSync(process.execPath, ['scripts/build.mjs', path], {
    env: {PATH:process.env.PATH, ROYALE_OUTPUT:output}, stdio:'pipe'
  })
  assert.throws(() => build('examples/breakwater.json'), /Replay export refused/)
  build('--pilot-replay')
  const match = JSON.parse(readFileSync(join(output, 'match.json')))
  assert.equal(verify(match),true)
  validateLifecycle(match)
  assert.equal(match.frames.length,47)
  assert.equal(match.winner,'S03')
  assert.equal(match.frames.flatMap(f => Object.values(f.decisions)).length,160)
  assert.equal(match.inference.filter(r => r.type === 'advice').length,18)
  assert.equal(match.lifecycle.filter(e => e.type === 'destroyed').length,4)
})

test('eight-agent replay verifies with overlapping teardown and no recoveries', t => {
  const output = mkdtempSync(join(tmpdir(), 'eight-replay-'))
  t.after(() => rmSync(output, { recursive: true, force: true }))
  const build = path => execFileSync(process.execPath, ['scripts/build.mjs', path], {
    env: { PATH: process.env.PATH, ROYALE_OUTPUT: output }, stdio: 'pipe'
  })
  assert.throws(() => build('examples/breakwater-8.json'), /Replay export refused/)
  build('--eight-replay')
  const match = JSON.parse(readFileSync(join(output, 'match.json')))
  assert.equal(verify(match), true)
  validateLifecycle(match)
  assert.equal(match.frames.length, 49)
  assert.equal(match.winner, 'S04')
  assert.deepEqual(match.recoveries, [])
  const decisions = match.frames.flatMap(f => Object.values(f.decisions))
  assert.equal(decisions.length, 251)
  assert.ok(decisions.every(d => d.status === 'ok'))
  assert.equal(match.inference.length, 33)
  assert.equal(match.lifecycle.filter(e => e.type === 'destroyed').length, 8)
})
