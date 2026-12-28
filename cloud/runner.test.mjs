import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

for (const platform of ['darwin', 'linux']) {
  for (const mode of ['trusted', 'restricted']) {
    test(`${platform} ${mode} child enforces required resource limits`, () => {
      // Exercise the actual child hook without changing host limits or running a strategy.
      const script = `
import resource, runner, sys
from unittest import TestCase
from unittest.mock import Mock

platform, mode = sys.argv[1:]
restricted = mode == "restricted"
expected = {
    resource.RLIMIT_CPU: 1,
    resource.RLIMIT_AS: 128 * 1024 * 1024,
    resource.RLIMIT_FSIZE: 16384,
    resource.RLIMIT_CORE: 0,
    resource.RLIMIT_NOFILE: 64,
}
if platform == "darwin" and not restricted:
    del expected[resource.RLIMIT_AS]

def child(command, *, preexec_fn, stdout, env, **kwargs):
    assert env == {}
    if restricted:
        assert command[0] == runner.bwrap_path() and "--unshare-all" in command
    else:
        assert command[0] == sys.executable
    preexec_fn()
    stdout.write(b'[{}, {}]')

sys.platform = platform
runner.subprocess.run = child
resource.setrlimit = Mock()
runner.evaluate("", {}, {}, restricted)
calls = [call.args for call in resource.setrlimit.call_args_list]
checks = TestCase()
checks.assertCountEqual(calls, [(k, (v, v)) for k, v in expected.items()])

def reject(kind, limits):
    if kind == blocked:
        raise ValueError("denied")

resource.setrlimit.side_effect = reject
for blocked in expected:
    with checks.assertRaisesRegex(ValueError, "^denied$"):
        runner.evaluate("", {}, {}, restricted)
`
      const result = spawnSync('python3', ['-B', '-S', '-c', script, platform, mode], {
        cwd: new URL('.', import.meta.url), encoding: 'utf8'
      })
      assert.equal(result.status, 0, result.stderr)
    })
  }
}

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

test('confirmed failure switches once to an equally restricted baseline', () => {
  // Stub the child boundary. No strategy is executed.
  const script = `
import json, pathlib, runner, subprocess
path = pathlib.Path
path("strategy.py").write_text("candidate")
path("baseline.py").write_text("baseline")
path("memory.json").write_text(json.dumps(dict(id="A",turn=0,memory={"old":1})))
calls = []
def child(source, state, memory, generated):
    assert generated
    calls.append(source)
    if source == "candidate": raise subprocess.CalledProcessError(1, "child")
    assert "old" not in memory
    return {"type":"wait"}, {"new":1}
runner.evaluate = child
for turn in [1,2]:
    runner.run(dict(turn=turn,self={"id":"A"}),True,True)
assert calls == ["candidate","baseline","baseline"]
saved = json.loads(path("memory.json").read_text())
saved["recoveryReason"] = "private-marker"
path("memory.json").write_text(json.dumps(saved))
runner.run(dict(turn=3,self={"id":"A"}),True,True)
assert json.loads(path("memory.json").read_text())["recovered"]
assert runner.recovery_reason(runner.MemoryLimit()) == "memory-limit"
assert runner.recovery_reason(runner.ActionLimit()) == "action-limit"
assert runner.recovery_reason(subprocess.TimeoutExpired("private", 2)) == "child-timeout"
assert runner.recovery_reason(ValueError("private")) == "invalid-output"
`
  const cwd = mkdtempSync(join(tmpdir(), 'supervisor-'))
  try {
    copyFileSync(new URL('./runner.py',import.meta.url),join(cwd,'runner.py'))
    const result = spawnSync('python3',['-S','-c',script],{cwd,encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
    const results = result.stdout.trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(results.map(r => r.recoveryReason),['child-failure','child-failure','unknown'])
    assert.ok(results.every(r => !('memory' in r)))
  } finally { rmSync(cwd,{recursive:true,force:true}) }
})

test('restricted fixture reports only fixed failure labels and never falls back', () => {
  const script = `
import runner, subprocess
runner.os.access = lambda path, mode: not path.endswith("bwrap")
runner.preflight({})
runner.os.access = lambda path, mode: True
runner.subprocess.run = lambda *args, **kwargs: None
def reject(state, generated, recover=False):
    assert generated and not recover
    raise subprocess.CalledProcessError(1, "private-marker")
runner.run = reject
runner.preflight({})
`
  const result = spawnSync('python3',['-B','-S','-c',script],{cwd:new URL('.',import.meta.url),encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.equal(result.stdout,'missing-bwrap\nchild-failed\n')
})

test('worker rejects a modified archive before extraction and keeps the restricted path', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'archive-'))
  t.after(() => rmSync(cwd, { recursive:true, force:true }))
  copyFileSync(new URL('./runner.py',import.meta.url), join(cwd,'runner.py'))
  const script = `
import runner, pathlib, subprocess
runner.os.uname = lambda: type('Platform', (), {'machine':'x86_64'})
runner.os.access = lambda *args: True
def forbidden(*args, **kwargs):
    raise AssertionError("unexpected subprocess")
runner.subprocess.run = forbidden
runner.SUPPLIED = True
runner.preflight({})
assert runner.command(True)[0] == str(runner.LOCAL_BWRAP.absolute())
runner.ARCHIVE.write_text("bW9kaWZpZWQ=")
runner.preflight({})
assert not pathlib.Path("runtime").exists()
assert runner.command(True)[0] == str(runner.LOCAL_BWRAP.absolute())
assert "--unshare-all" in runner.command(True)
`
  const result = spawnSync('python3',['-S','-c',script],{cwd,encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.equal(result.stdout,'bad-archive\nbad-archive\n')
})

test('runtime download rejects tampering, excess size and HTTP failure without credentials', async () => {
  const { downloadBubblewrap } = await import('./bubblewrap.mjs')
  for (const [response, expected] of [
    [new Response('private-marker'), /Checksum mismatch/],
    [new Response(new Uint8Array(131073)), /Oversized archive/],
    [new Response(null,{status:404}), /Download failed/]
  ]) {
    await assert.rejects(downloadBubblewrap(async (url,options) => {
      assert.equal(new URL(url).origin,'https://security.debian.org')
      assert.equal(options.redirect,'error')
      assert.equal(options.headers,undefined)
      return response
    }),expected)
  }
  const worker = readFileSync(new URL('./runner.py',import.meta.url),'utf8')
  const controller = readFileSync(new URL('./bubblewrap.mjs',import.meta.url),'utf8')
  assert.ok(controller.includes(worker.match(/SHA256 = "([a-f0-9]{64})"/)[1]))
})

test('generated probes use restricted execution without fallback or raw child errors', () => {
  const script = `
import runner, subprocess
def reject(state, generated, recover):
    assert generated and not recover
    raise subprocess.CalledProcessError(state, 'private-marker', stderr=b'private-marker')
runner.run = reject
for code in [*range(41,56),-9,999]:
    runner.probe_strategy(code)
`
  const result = spawnSync('python3',['-B','-S','-c',script],{cwd:new URL('.',import.meta.url),encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.equal(result.stderr,'')
  assert.deepEqual(result.stdout.trim().split('\n'),
    ['syntax','missing-key','empty-index','name','type','arithmetic','interface','import',
      'serialization','value','attribute','recursion','allocation','assertion','exception',
      'child-failure','child-failure'])
})

test('trusted handwritten child fixtures distinguish format, Python and JSON failures', () => {
  // No provider, model output, run files or caller-supplied source in this test.
  const script = `
import json, runpy, subprocess, sys
child = runpy.run_path("runner.py")["CHILD"]
fixtures = [
    ("def decide(state, memory): return {'type': 'wait'}", 0),
    ("def decide(state): pass", 47),
    ("def decide(state, memory=[]): pass", 47),
    ("@missing\\ndef decide(state, memory): pass", 47),
    ("raise Exception('private-marker')\\ndef decide(state, memory): pass", 47),
    ("def decide(state, memory): import math", 48),
    ("def decide(state, memory): from math import sqrt", 48),
    ("def decide(state, memory): return {1,2}", 49),
    ("def decide(state, memory): memory['bad'] = float('nan')", 49),
    ("def decide(state, memory): return min(state['visible'])", 50),
    ("def decide(state, memory): return state.visible", 51),
    ("def decide(state, memory): raise RecursionError()", 52),
    ("def decide(state, memory): raise MemoryError()", 53),
    ("def decide(state, memory): assert False", 54),
    ("def decide(state, memory): raise RuntimeError('private-marker')", 55)
]
for source, expected in fixtures:
    result = subprocess.run([sys.executable, "-I", "-S", "-c", child], env={},
        input=json.dumps([source, {"visible":[]}, {}, True]).encode(),
        capture_output=True, timeout=3)
    assert result.returncode == expected, (result.returncode, expected)
    assert result.stderr == b""
    if expected:
        assert not result.stdout
    else:
        assert json.loads(result.stdout) == [{"type":"wait"}, {}]
`
  const result = spawnSync('python3', ['-I', '-S', '-c', script], {
    cwd: new URL('.', import.meta.url), encoding: 'utf8', env: { PATH: process.env.PATH }
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, '')
})

test('generated entry point enables validation only inside the restricted child and fails closed', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'probe-'))
  try {
    copyFileSync(new URL('./runner.py', import.meta.url), join(cwd, 'runner.py'))
    const script = `
import io, json, pathlib, runpy, subprocess, sys
from unittest.mock import patch
path = pathlib.Path
path('strategy.py').write_text('private-marker')
original = json.dumps(dict(id="S06", turn=0, memory={}))
path('memory.json').write_text(original)
def reject(command, **opts):
    assert command[0].endswith('/runtime/usr/bin/bwrap')
    assert '--unshare-all' in command and '--nproc=1:1' in command
    assert opts['env'] == {} and opts['timeout'] == 2 and opts['check']
    assert opts['stderr'] == subprocess.DEVNULL
    assert json.loads(opts['input'])[3] is True
    raise subprocess.CalledProcessError(50, command, stderr=b'private-marker')
sys.argv = ['runner.py', '--supplied', 'generated']
sys.stdin = io.StringIO(json.dumps(dict(self=dict(id='S06'), turn=1)))
with patch.object(subprocess, 'run', side_effect=reject) as child:
    try:
        runpy.run_path('runner.py', run_name='__main__')
    except SystemExit as end:
        assert end.code == 0
    child.assert_called_once()
assert path('memory.json').read_text() == original
`
    const result = spawnSync('python3', ['-I', '-S', '-c', script], {
      cwd, encoding: 'utf8', env: { PATH: process.env.PATH, TMPDIR: cwd }
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, 'value\n')
    assert.equal(result.stderr, '')
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})
