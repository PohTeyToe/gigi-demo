"""Repair the tool-call arguments logged by mcp_dsp.py before its stdin was set to UTF-8.

On Windows the server read the CLI's UTF-8 as cp1252, so an en dash in a rationale was logged as three
characters. The agent never saw these strings (they are its own arguments); only the log is affected.
Each mangled string is re-encoded as cp1252 and decoded as UTF-8, and the trace is marked.
Run: python -I scripts/repair_encoding.py
"""
import glob
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import DATA  # noqa: E402

MARKERS = ("â€", "Ã", "Â")


def fix(v, n):
    if isinstance(v, str) and any(m in v for m in MARKERS):
        try:
            n[0] += 1
            return v.encode("cp1252").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            n[0] -= 1
            return v
    if isinstance(v, dict):
        return {k: fix(x, n) for k, x in v.items()}
    if isinstance(v, list):
        return [fix(x, n) for x in v]
    return v


total = 0
for f in sorted(glob.glob(str(DATA / "traces" / "*" / "*.json"))):
    t = json.loads(Path(f).read_text(encoding="utf-8"))
    n = [0]
    for c in t["tool_calls"]:
        c["args"] = fix(c["args"], n)
    if n[0]:
        t["args_encoding_repaired"] = n[0]
        with open(f, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(json.dumps(t, ensure_ascii=False, indent=1) + "\n")
        total += n[0]
print("repaired strings:", total)
