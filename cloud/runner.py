"""Remote supervisor. Only trusted fixtures may use the direct child path."""
import json
import os
from pathlib import Path
import resource
import subprocess
import sys
import tempfile

# The child receives only the code, its filtered observation and its own memory.
CHILD = """
import json,sys,math
source, state, memory = json.load(sys.stdin)
namespace = {}
exec(compile(source, 'strategy.py', 'exec'), namespace)
action = namespace['decide'](state, memory)
print(json.dumps([action, memory], allow_nan=False))
"""


def limits():
    for kind, limit in [
        (resource.RLIMIT_CPU, 1),
        (resource.RLIMIT_AS, 128 * 1024 * 1024),
        (resource.RLIMIT_FSIZE, 16384),
        (resource.RLIMIT_CORE, 0),
        (resource.RLIMIT_NOFILE, 64),
    ]:
        resource.setrlimit(kind, (limit, limit))


def command(generated):
    if not generated:
        return [sys.executable, "-I", "-S", "-c", CHILD]
    # A failing namespace setup is fatal. No direct execution fallback.
    return [
        "/usr/bin/bwrap", "--unshare-all", "--die-with-parent", "--new-session",
        "--uid", "65534", "--gid", "65534",
        "--cap-drop", "ALL", "--clearenv", "--ro-bind", "/usr", "/usr",
        "--ro-bind-try", "/lib", "/lib", "--ro-bind-try", "/lib64", "/lib64",
        "--remount-ro", "/", "--", "/usr/bin/prlimit", "--nproc=1:1",
        "--", "/usr/bin/python3", "-I", "-S", "-c", CHILD
    ]


def run(state, generated):
    source = Path("strategy.py").read_text()
    store = Path("memory.json")
    saved = json.loads(store.read_text())
    if saved["id"] != state["self"]["id"] or saved["turn"] + 1 != state["turn"]:
        raise ValueError("missing or stale memory")
    payload = json.dumps([source, state, saved["memory"]]).encode()
    with tempfile.TemporaryFile() as result:
        subprocess.run(command(generated), input=payload, stdout=result, stderr=subprocess.DEVNULL,
                       timeout=2, check=True, preexec_fn=limits, env={}, start_new_session=True)
        result.seek(0)
        action, memory = json.load(result)
    if not isinstance(memory, dict) or not isinstance(action, dict):
        raise ValueError("invalid decision")
    if len(json.dumps(memory, allow_nan=False)) > 2048:
        raise ValueError("private memory exceeds 2 KiB")
    record = {"id": saved["id"], "turn": state["turn"], "memory": memory}
    Path("memory.next").write_text(json.dumps(record, allow_nan=False))
    os.replace("memory.next", store)
    print(json.dumps({"id": saved["id"], "turn": state["turn"], "action": action}, allow_nan=False))


if __name__ == "__main__":
    if sys.argv[1] not in ("trusted", "generated"):
        raise ValueError("unknown mode")
    run(json.load(sys.stdin), sys.argv[1] == "generated")
