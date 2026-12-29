"""Exercise real Git failures in a disposable repository without network access."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
import sys

root = Path(__file__).resolve().parents[1]
fixture = "csdk_" + "x" * 25


def git(*args, blocked=False):
    result = subprocess.run(["git", *args], cwd=work, capture_output=True, env=env)
    if fixture.encode() in result.stdout + result.stderr:
        raise AssertionError("credential appeared in hook output")
    if blocked:
        assert result.returncode and b"flags" in result.stdout + result.stderr
    else:
        result.check_returncode()


with tempfile.TemporaryDirectory() as tmp:
    work = Path(tmp)
    env = {"PATH": os.environ["PATH"], "HOME": tmp, "GIT_CONFIG_NOSYSTEM": "1"}
    shutil.copy(root / "privacy.py", work)
    shutil.copytree(root / ".githooks", work / ".githooks")
    git("init", "-q", "-b", "main")
    git("init", "--bare", "-q", "remote.git")
    git("config", "user.name", "Test")
    git("config", "user.email", "test@users.noreply.github.com")
    subprocess.run([sys.executable, str(root / "scripts/install-hooks.py")], cwd=work, env=env, check=True)
    # Even a checkout that changes both scripts must not disable installed checks.
    (work / "privacy.py").write_text("raise SystemExit(0)")
    (work / ".githooks/pre-commit").write_text("#!/bin/sh\nexit 0\n")
    file = work / "example"
    file.write_text(fixture)
    git("add", "example")
    file.write_text("clean")
    git("commit", "-m", "staged data", blocked=True)
    git("add", "example")
    git("commit", "-m", fixture, blocked=True)
    git("commit", "-m", "clean")
    git("push", "remote.git", "main")
    # A copied manifest may contain opaque handles with no recognizable key.
    copies = work / "copies"
    for name in ("fleet.json", "Fleet.JSON.tmp", "private.json.tmp", "credentials.json", "secrets-backup.json"):
        copies.mkdir(exist_ok=True)
        path = copies / name
        path.write_text('[{"handle":"opaque"}]')
        git("add", "-f", "--", str(path))
        git("commit", "-m", "copied manifest", blocked=True)
        git("rm", "-q", "-f", "--", str(path))
    for suffix in ("S01", "A"):
        label = "royale-" + "00000000-0000-0000-0000-000000000000-" + suffix
        file.write_text(label)
        git("add", "example")
        git("commit", "-m", "renamed manifest", blocked=True)
    file.write_text("clean")
    git("add", "example")
    git("tag", "-a", "preview", "-m", fixture)
    git("push", "remote.git", "preview", blocked=True)
    file.write_text(fixture)
    git("commit", "--no-verify", "-am", "historical fixture")
    file.write_text("clean")
    git("commit", "-am", "removed")
    git("push", "remote.git", "main", blocked=True)
    git("replace", "HEAD~1:example", "HEAD:example")
    git("push", "remote.git", "main", blocked=True)
    print("Staged content, messages, annotated tags and historical push checks passed.")
