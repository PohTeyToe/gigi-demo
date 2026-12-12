"""Shared paths and helpers. Standard library only."""
import hashlib
import json
from pathlib import Path

DEMO = Path(__file__).resolve().parent.parent
DATA = DEMO / "data"
TRACES = DATA / "traces"

SEED = 20261212
MODELS = ["claude-opus-5-5", "claude-sonnet-5-5"]
RUNS_PER_CASE = 3


def read_json(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def write_json(name, obj, indent=1):
    path = DATA / name
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(obj, ensure_ascii=False, indent=indent) + "\n")


def file_sha256(name):
    return hashlib.sha256((DATA / name).read_bytes()).hexdigest()
