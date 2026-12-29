"""Trusted diagnostic only. Each command starts a fresh interpreter."""
import json
import os
from pathlib import Path
import sys

owner, turn = sys.argv[1], int(sys.argv[2])
state = Path("counter.json")
if turn == 1:
    if state.exists():
        raise RuntimeError("unexpected initial state")
    data = {"owner": owner, "count": 0}
else:
    data = json.loads(state.read_text())
if data["owner"] != owner or data["count"] != turn - 1:
    raise RuntimeError("owner or sequence mismatch")
if turn == 50 and owner == "D":
    print("EXPECTED_FAULT", file=sys.stderr)
    sys.exit(42)
data["count"] += 1
tmp = state.with_suffix(".tmp")
tmp.write_text(json.dumps(data))
os.replace(tmp, state)
print(json.dumps(data))
