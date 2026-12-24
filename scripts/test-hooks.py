"""Exercise real Git failures in a disposable repository without network access."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile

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
    git("config", "core.hooksPath", ".githooks")
    file = work / "example"
    file.write_text(fixture)
    git("add", "example")
    file.write_text("clean")
    git("commit", "-m", "staged data", blocked=True)
    git("add", "example")
    git("commit", "-m", fixture, blocked=True)
    git("commit", "-m", "clean")
    git("push", "remote.git", "main")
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
