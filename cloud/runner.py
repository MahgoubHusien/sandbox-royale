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


def evaluate(source, state, memory, generated):
    payload = json.dumps([source, state, memory]).encode()
    with tempfile.TemporaryFile() as result:
        subprocess.run(command(generated), input=payload, stdout=result, stderr=subprocess.DEVNULL,
                       timeout=2, check=True, preexec_fn=limits, env={}, start_new_session=True)
        result.seek(0)
        action, memory = json.load(result)
    if not isinstance(memory, dict) or not isinstance(action, dict):
        raise ValueError("invalid decision")
    if len(json.dumps(memory, allow_nan=False)) > 2048:
        raise ValueError("private memory exceeds 2 KiB")
    if len(json.dumps(action, allow_nan=False)) > 256:
        raise ValueError("oversized action")
    return action, memory


def run(state, generated, recover=False):
    store = Path("memory.json")
    saved = json.loads(store.read_text())
    if saved["id"] != state["self"]["id"] or saved["turn"] + 1 != state["turn"]:
        raise ValueError("missing or stale memory")
    # A confirmed child failure permits one fallback under exactly the same
    # restrictions. Never reuse failed code or mix incompatible memory schemas.
    recovered = saved.get("recovered", False)
    source = Path("baseline.py" if recovered else "strategy.py").read_text()
    try:
        action, memory = evaluate(source, state, saved["memory"], generated)
    except (subprocess.SubprocessError, ValueError, TypeError, RecursionError):
        if not generated or not recover or recovered:
            raise
        action, memory = evaluate(Path("baseline.py").read_text(), state, {}, True)
        recovered = True
    record = {"id": saved["id"], "turn": state["turn"], "memory": memory, "recovered": recovered}
    Path("memory.next").write_text(json.dumps(record, allow_nan=False))
    os.replace("memory.next", store)
    print(json.dumps({"id": saved["id"], "turn": state["turn"], "action": action, "recovered": recovered}, allow_nan=False))


def preflight(state):
    # Only the controller's baseline goes through this diagnostic path.
    for tool in ("bwrap", "prlimit", "python3"):
        if not os.access("/usr/bin/" + tool, os.X_OK):
            print("missing-" + tool)
            return
    try:
        run(state, True)
    except subprocess.TimeoutExpired:
        print("child-timeout")
    except PermissionError:
        print("permission-denied")
    except subprocess.CalledProcessError:
        print("child-failed")
    except (ValueError, TypeError):
        print("invalid-output")


if __name__ == "__main__":
    if sys.argv[1] == "preflight":
        preflight(json.load(sys.stdin))
        sys.exit(0)
    if sys.argv[1] not in ("trusted", "generated", "battle"):
        raise ValueError("unknown mode")
    run(json.load(sys.stdin), sys.argv[1] != "trusted", sys.argv[1] == "battle")
