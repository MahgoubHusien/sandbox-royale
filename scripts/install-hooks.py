"""Install a reviewed snapshot outside the branch-controlled working tree."""
from pathlib import Path
import shutil
import subprocess
import tempfile


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout.strip()


root = Path(git("rev-parse", "--show-toplevel"))
private = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir"))
configured = subprocess.run(["git", "config", "--get", "core.hooksPath"], capture_output=True, text=True)
if configured.returncode == 0:
    current = Path(configured.stdout.strip())
    if current.parent != private or not current.name.startswith("royale-hooks-"):
        raise SystemExit("Existing hook configuration preserved. Review it before installing.")
elif configured.returncode != 1:
    raise SystemExit("Could not inspect hook configuration.")
elif any(not p.name.endswith(".sample") for p in (private / "hooks").glob("*")):
    raise SystemExit("Existing hooks preserved. Review them before installing.")

# Switch only once all files exist. Keep earlier snapshots for rollback.
target = Path(tempfile.mkdtemp(prefix="royale-hooks-", dir=private))
for hook in ("pre-commit", "commit-msg", "pre-push"):
    shutil.copyfile(root / ".githooks" / hook, target / hook)
    (target / hook).chmod(0o700)
shutil.copyfile(root / "privacy.py", target / "privacy.py")
git("config", "--local", "core.hooksPath", str(target))
print("Installed local privacy checks. Reinstall after reviewing hook or scanner changes.")
