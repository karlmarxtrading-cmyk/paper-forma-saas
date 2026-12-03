"""Run the release lock guard against isolated non-production fixtures."""
import itertools
import json
import subprocess
import tempfile
from pathlib import Path

guard = Path(__file__).with_name("require_locks.sh").resolve()
for states in itertools.product(("missing", "empty", "present"), repeat=2):
    with tempfile.TemporaryDirectory() as directory:
        for name, state in zip(("composer.lock", "package-lock.json"), states):
            if state != "missing":
                (Path(directory) / name).write_text("" if state == "empty" else "fixture")
        result = subprocess.run(["sh", str(guard)], cwd=directory, capture_output=True, text=True)
        expected = 0 if states == ("present", "present") else 1
        print(json.dumps(dict(states=states, expected=expected, actual=result.returncode, stderr=result.stderr)))
        if result.returncode != expected:
            raise SystemExit(1)
