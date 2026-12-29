import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { verify } from '../engine/index.mjs'
import { validateLifecycle } from '../web/lifecycle.js'
import { timingReport } from '../web/timing.js'

test('build errors omit input excerpts, checkout paths and private output paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'private-marker-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'bad.json')
  writeFileSync(file, 'private-marker')
  for (const args of [[file], ['--local']]) {
    const result = spawnSync(process.execPath, ['scripts/build.mjs', ...args], {
      env: { PATH: process.env.PATH, ROYALE_OUTPUT: file }, encoding: 'utf8'
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /^(Replay export refused|Viewer build failed)/)
    assert.ok(!result.stderr.includes(process.cwd()))
    assert.doesNotMatch(result.stderr, /private-marker/)
  }
})

test('renderer reports a relative output folder and withholds child diagnostics', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'private-marker-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const entry = fileURLToPath(new URL('../scripts/render.mjs', import.meta.url))
  const render = () => spawnSync(process.execPath, [entry], {
    cwd, encoding: 'utf8', env: { PATH: process.env.PATH }
  })
  // Stand in for the builder and encoder without opening a browser.
  mkdirSync(join(cwd, 'scripts'))
  writeFileSync(join(cwd, 'scripts/build.mjs'), '')
  const movie = join(cwd, 'scripts/movie.mjs')
  writeFileSync(movie, "throw Error('private-marker')")
  const failed = render()
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /^Render failed/)
  assert.doesNotMatch(failed.stdout + failed.stderr, /private-marker/)
  writeFileSync(movie, '')
  const success = render()
  assert.equal(success.status, 0)
  assert.match(success.stdout.trim(), / in artifacts\/render-[\w-]+$/)
})

test('default and explicit sixteen-agent builds use only the reviewed hybrid recording', t => {
  const output = mkdtempSync(join(tmpdir(), 'sixteen-replay-'))
  t.after(() => rmSync(output, { recursive: true, force: true }))
  const build = (...args) => {
    execFileSync(process.execPath, ['scripts/build.mjs', ...args], {
      env: { PATH: process.env.PATH, ROYALE_OUTPUT: output }, stdio: 'pipe'
    })
    return readFileSync(join(output, 'match.json'), 'utf8')
  }
  assert.throws(() => build('examples/breakwater-16.json'), /Replay export refused/)
  assert.throws(() => build('--local', '--sixteen-replay'), /at most one/)
  assert.throws(() => build(''), /at most one/)
  const local = JSON.parse(build('--local'))
  assert.equal(local.mode, 'local')
  assert.equal(local.roster.length, 8)
  assert.equal(verify(local), true)
  const reviewed = readFileSync(new URL('../examples/breakwater-16.json', import.meta.url), 'utf8')
  assert.ok(build() === reviewed)
  assert.ok(build('--sixteen-replay') === reviewed)
  const match = JSON.parse(reviewed)
  assert.equal(verify(match), true)
  validateLifecycle(match)
  assert.deepEqual(Object.keys(match).sort(), [
    'cleanupConfirmed', 'execution', 'frames', 'hybrid', 'inference', 'lifecycle',
    'mode', 'recoveries', 'roster', 'seed', 'size', 'version', 'winner'
  ])
  assert.equal(match.mode, 'cloud')
  assert.equal(match.hybrid, true)
  assert.equal(match.seed, 317)
  assert.equal(match.roster.length, 16)
  assert.equal(match.frames.length - 1, 46)
  assert.equal(match.roster.find(b => b.id === match.winner).name, 'Ion')
  assert.equal(match.frames.at(-1).bots.find(b => b.id === match.winner).hp, 60)
  assert.ok(match.frames.every(f => Object.values(f.decisions).every(d => d.status === 'ok')))
  assert.equal(match.cleanupConfirmed, true)
  assert.deepEqual(match.recoveries, [])
  assert.equal(match.execution.length, 16)
  assert.ok(match.execution.every(e => e.kind === 'generated'))
  for (const provider of ['e2b', 'modal']) {
    assert.equal(match.execution.filter(e => e.provider === provider).length, 8)
  }
  for (const [records, keys] of [
    [match.execution, ['id', 'kind', 'provider']],
    [match.lifecycle, ['id', 'ms', 'provider', 'turn', 'type']],
    [match.inference, ['id', 'status', 'turn', 'type']]
  ]) {
    for (const row of records) assert.deepEqual(Object.keys(row).sort(), keys)
  }
  assert.equal(match.inference.filter(r => r.type === 'generation').length, 16)
  assert.equal(match.inference.filter(r => r.type === 'advice').length, 31)
  assert.ok(match.inference.every(r => r.status === 'ok'))
  const { workers, ...stats } = timingReport(match)
  assert.deepEqual(stats, { count: 321, median: 242, p95: 507, peak: 3420, end: 213290, tail: 60330 })
  assert.equal(workers.length, 16)
  assert.equal(Math.max(...workers.map(w => w.ready)), 118817)
  assert.equal(Math.max(...workers.map(w => w.done - w.start)), 66405)
})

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
