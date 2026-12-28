"""Remote supervisor. Only trusted fixtures may use the direct child path."""
from contextlib import nullcontext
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
source, state, memory, probe = json.load(sys.stdin)
namespace = {}
try:
    if probe:
        # Check the interface inside the restricted child, before module execution.
        # This format check is not a security boundary.
        import ast
        tree = ast.parse(source, 'strategy.py')
        if len(tree.body) != 1 or not isinstance(tree.body[0], ast.FunctionDef):
            sys.exit(47)
        fn = tree.body[0]
        args = fn.args
        if (fn.name != 'decide' or fn.decorator_list or fn.returns or
                getattr(fn, 'type_params', []) or getattr(args, 'posonlyargs', []) or
                args.vararg or args.kwarg or args.kwonlyargs or args.defaults or
                [a.arg for a in args.args] != ['state', 'memory'] or
                any(a.annotation for a in args.args)):
            sys.exit(47)
        if any(isinstance(node, (ast.Import, ast.ImportFrom)) for node in ast.walk(tree)):
            sys.exit(48)
    exec(compile(source, 'strategy.py', 'exec'), namespace)
    action = namespace['decide'](state, memory)
    try:
        print(json.dumps([action, memory], allow_nan=False))
    except (TypeError, ValueError, RecursionError):
        sys.exit(49)
except SyntaxError:
    sys.exit(41)
except KeyError:
    sys.exit(42)
except IndexError:
    sys.exit(43)
except NameError:
    sys.exit(44)
except TypeError:
    sys.exit(45)
except ArithmeticError:
    sys.exit(46)
except ValueError:
    sys.exit(50)
except AttributeError:
    sys.exit(51)
except RecursionError:
    sys.exit(52)
except MemoryError:
    sys.exit(53)
except AssertionError:
    sys.exit(54)
except Exception:
    sys.exit(55)
"""


def limits(generated):
    for kind, limit in [
        (resource.RLIMIT_CPU, 1),
        (resource.RLIMIT_AS, 128 * 1024 * 1024),
        (resource.RLIMIT_FSIZE, 16384),
        (resource.RLIMIT_CORE, 0),
        (resource.RLIMIT_NOFILE, 64),
    ]:
        # Darwin aliases RLIMIT_AS to RSS and rejects this cap for local fixtures.
        # Restricted children must always install every limit before exec.
        if sys.platform == "darwin" and generated is False and kind == resource.RLIMIT_AS:
            continue
        resource.setrlimit(kind, (limit, limit))


SUPPLIED = False
PREFLIGHT = False
PROBING = False
LOCAL_BWRAP = Path("runtime/usr/bin/bwrap")
ARCHIVE = Path("bwrap.deb.b64")
SHA256 = "08b08c593add4c5510f0198e4478b8a6aeff36df227d33d92bbf8317a4e22723"


def unpack_runtime():
    import base64
    import hashlib

    if os.uname().machine != "x86_64":
        return "unsupported-arch"
    if not os.access("/usr/bin/dpkg-deb", os.X_OK):
        return "missing-extractor"
    try:
        data = base64.b64decode(ARCHIVE.read_bytes(), validate=True)
        if hashlib.sha256(data).hexdigest() != SHA256:
            return "bad-archive"
    except (ValueError, OSError):
        return "bad-archive"
    try:
        # Extract only. No package scripts, package manager changes or sudo.
        Path("runtime").mkdir(mode=0o700)
        subprocess.run(["/usr/bin/dpkg-deb", "-x", "-", "runtime"], input=data,
                       check=True, timeout=5, env={"PATH": "/usr/bin:/bin"},
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        LOCAL_BWRAP.chmod(0o700)
    except (OSError, subprocess.SubprocessError):
        return "unpack-failed"
    return None


def bwrap_path():
    return str(LOCAL_BWRAP.absolute()) if SUPPLIED else "/usr/bin/bwrap"


def command(generated):
    if not generated:
        return [sys.executable, "-I", "-S", "-c", CHILD]
    # A failing namespace setup is fatal. No direct execution fallback.
    return [
        bwrap_path(), "--unshare-all", "--die-with-parent", "--new-session",
        "--uid", "65534", "--gid", "65534",
        "--cap-drop", "ALL", "--clearenv", "--ro-bind", "/usr", "/usr",
        "--ro-bind-try", "/lib", "/lib", "--ro-bind-try", "/lib64", "/lib64",
        "--remount-ro", "/", "--", "/usr/bin/prlimit", "--nproc=1:1",
        "--", "/usr/bin/python3", "-I", "-S", "-c", CHILD
    ]


class NamespaceDenied(Exception):
    pass


class MemoryLimit(ValueError):
    pass


class ActionLimit(ValueError):
    pass


def recovery_reason(error):
    if isinstance(error, MemoryLimit):
        return "memory-limit"
    if isinstance(error, ActionLimit):
        return "action-limit"
    if isinstance(error, subprocess.TimeoutExpired):
        return "child-timeout"
    if isinstance(error, subprocess.SubprocessError):
        return "child-failure"
    return "invalid-output"


def evaluate(source, state, memory, generated):
    payload = json.dumps([source, state, memory, generated and PROBING]).encode()
    diagnostics = tempfile.TemporaryFile() if PREFLIGHT else nullcontext(subprocess.DEVNULL)
    with tempfile.TemporaryFile() as result, diagnostics as errors:
        try:
            subprocess.run(command(generated), input=payload, stdout=result, stderr=errors,
                           timeout=2, check=True, preexec_fn=lambda: limits(generated),
                           env={}, start_new_session=True)
        except subprocess.CalledProcessError:
            if generated and PREFLIGHT:
                errors.seek(0)
                detail = errors.read(2048).lower()
                if b"bwrap:" in detail and any(token in detail for token in
                                               (b"operation not permitted", b"permission denied",
                                                b"no permissions to create", b"creating new namespace failed")):
                    raise NamespaceDenied from None
            raise
        result.seek(0)
        action, memory = json.load(result)
    if not isinstance(memory, dict) or not isinstance(action, dict):
        raise ValueError("invalid decision")
    if len(json.dumps(memory, allow_nan=False)) > 2048:
        raise MemoryLimit("private memory exceeds 2 KiB")
    if len(json.dumps(action, allow_nan=False)) > 256:
        raise ActionLimit("oversized action")
    return action, memory


def run(state, generated, recover=False):
    store = Path("memory.json")
    saved = json.loads(store.read_text())
    if saved["id"] != state["self"]["id"] or saved["turn"] + 1 != state["turn"]:
        raise ValueError("missing or stale memory")
    # A confirmed child failure permits one fallback under exactly the same
    # restrictions. Never reuse failed code or mix incompatible memory schemas.
    recovered = saved.get("recovered", False)
    reason = saved.get("recoveryReason")
    if reason not in ("memory-limit", "action-limit", "child-timeout", "child-failure", "invalid-output"):
        reason = "unknown"
    source = Path("baseline.py" if recovered else "strategy.py").read_text()
    try:
        action, memory = evaluate(source, state, saved["memory"], generated)
    except (subprocess.SubprocessError, ValueError, TypeError, RecursionError) as error:
        if not generated or not recover or recovered:
            raise
        action, memory = evaluate(Path("baseline.py").read_text(), state, {}, True)
        recovered = True
        reason = recovery_reason(error)
    metadata = {"id": saved["id"], "turn": state["turn"], "recovered": recovered}
    if recovered:
        metadata["recoveryReason"] = reason
    record = {**metadata, "memory": memory}
    Path("memory.next").write_text(json.dumps(record, allow_nan=False))
    os.replace("memory.next", store)
    print(json.dumps({**metadata, "action": action}, allow_nan=False))


# Exit codes are diagnostic hints only. Never print the exception or source.
def probe_strategy(state):
    try:
        run(state, True, recover=False)
    except subprocess.CalledProcessError as error:
        print({41: "syntax", 42: "missing-key", 43: "empty-index", 44: "name",
               45: "type", 46: "arithmetic", 47: "interface", 48: "import",
               49: "serialization", 50: "value", 51: "attribute", 52: "recursion",
               53: "allocation", 54: "assertion", 55: "exception"
               }.get(error.returncode, "child-failure"))
    except (subprocess.SubprocessError, ValueError, TypeError, RecursionError) as error:
        print(recovery_reason(error))


def preflight(state):
    # Only the controller's baseline goes through this diagnostic path.
    if SUPPLIED:
        error = unpack_runtime()
        if error:
            print(error)
            return
    if not os.access(bwrap_path(), os.X_OK):
        print("missing-bwrap")
        return
    for tool in ("prlimit", "python3"):
        if not os.access("/usr/bin/" + tool, os.X_OK):
            print("missing-" + tool)
            return
    try:
        subprocess.run([bwrap_path(), "--version"], env={}, check=True, timeout=2,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        print("runtime-failed")
        return
    try:
        run(state, True)
    except subprocess.TimeoutExpired:
        print("child-timeout")
    except NamespaceDenied:
        print("namespace-denied")
    except PermissionError:
        print("permission-denied")
    except subprocess.CalledProcessError:
        print("child-failed")
    except (ValueError, TypeError):
        print("invalid-output")


if __name__ == "__main__":
    args = sys.argv[1:]
    SUPPLIED = args[:1] == ["--supplied"]
    if SUPPLIED:
        args = args[1:]
    if len(args) != 1 or (SUPPLIED and args[0] == "trusted"):
        raise ValueError("invalid runtime mode")
    mode = args[0]
    PREFLIGHT = mode == "preflight"
    if PREFLIGHT:
        preflight(json.load(sys.stdin))
        sys.exit(0)
    if mode == "generated":
        PROBING = True
        probe_strategy(json.load(sys.stdin))
        sys.exit(0)
    if mode not in ("trusted", "battle"):
        raise ValueError("unknown mode")
    run(json.load(sys.stdin), mode != "trusted", mode == "battle")
