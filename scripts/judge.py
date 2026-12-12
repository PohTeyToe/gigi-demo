"""Step 4. A model judge grades the rationale text of the 30 labelled proposals. Labels were written first.

The judge sees the rationale, the rubric, and the report rows, rules and memory it needs to check the
claims. It does not see the term, the code checks, the held-out window or the label.
Run: python -I scripts/judge.py v1|v2   (adds that version to data/judge.json)
"""
import concurrent.futures as cf
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import checks as C  # noqa: E402
from common import read_json, write_json  # noqa: E402

MODEL = "claude-sonnet-5-5"
WORK = Path(tempfile.gettempdir()) / "gigi-demo-judge"
# Judge v1 asked for the verdict before the reason. In 3 of its 30 grades the reason argued its way to
# "this should pass" after the verdict field already said fail. Judge v2 puts the reason first.
SCHEMAS = {
    "v1": {"type": "object", "properties": {"verdict": {"type": "string", "enum": ["pass", "fail"]}, "reason": {"type": "string"}},
           "required": ["verdict", "reason"], "additionalProperties": False},
    "v2": {"type": "object", "properties": {"reason": {"type": "string"}, "verdict": {"type": "string", "enum": ["pass", "fail"]}},
           "required": ["reason", "verdict"], "additionalProperties": False},
}


def context_for(p):
    acc = C.ACCOUNTS[p["agency"]]
    li = C.line_item(p["agency"], p["line_item_id"])
    return {"line_item": {k: li[k] for k in ("id", "name", "channel", "spend_28d", "sales_28d", "roas_28d", "live_rule")},
            "report_28_days": acc["reports"][p["line_item_id"]],
            "agency_rules": C.AGENCIES[p["agency"]]["rules"], "buyer_memory": [{k: v for k, v in m.items() if k != "scope"} for m in C.AGENCIES[p["agency"]]["memory"]]}


def main(version):
    SCHEMA = SCHEMAS[version]
    labels = read_json("labels.json")
    results = read_json("results.json")["harnesses"]["v1"]["proposals"]
    by_pid = {p["pid"]: p for p in results}
    rubric = "\n".join(f"{i}. {r}" for i, r in enumerate(labels["rubric"], 1))
    system = ("You grade the rationale a media-buying agent wrote for a bid adjustment proposal. A media buyer will read it "
              "and decide whether to trust it. The rationale passes only if all of these hold:\n" + rubric +
              "\nCheck the numbers against the data given. Reply with a verdict and one or two plain sentences of reason.")
    WORK.mkdir(parents=True, exist_ok=True)

    def grade(lab):
        p = by_pid[lab["pid"]]
        msg = ("Rationale to grade:\n" + p["rationale"] + "\n\nData the agent had (JSON):\n" + json.dumps(context_for(p), ensure_ascii=False))
        argv = ["claude", "-p", "--model", MODEL, "--output-format", "json", "--json-schema", json.dumps(SCHEMA),
                "--system-prompt", system, "--tools", "", "--strict-mcp-config", "--setting-sources", "",
                "--no-session-persistence", "--disable-slash-commands"]
        t0 = time.perf_counter()
        out = subprocess.run(argv, input=msg, capture_output=True, text=True, encoding="utf-8", timeout=300, cwd=WORK)
        raw = json.loads(out.stdout)
        so = raw.get("structured_output") or {}
        return {"n": lab["n"], "pid": lab["pid"], "label": lab["label"], "verdict": so.get("verdict"), "reason": so.get("reason"),
                "agree": so.get("verdict") == lab["label"], "cost_usd": raw.get("total_cost_usd"),
                "wall_ms": round((time.perf_counter() - t0) * 1000)}

    with cf.ThreadPoolExecutor(6) as ex:
        rows = sorted(ex.map(grade, labels["labels"]), key=lambda r: r["n"])
    agree = sum(r["agree"] for r in rows)
    path = Path(__file__).resolve().parent.parent / "data" / "judge.json"
    allj = json.loads(path.read_text(encoding="utf-8")) if path.exists() and "versions" in json.loads(path.read_text(encoding="utf-8")) else {"versions": {}}
    allj["versions"][version] = {"model": MODEL, "run_date": time.strftime("%Y-%m-%d"), "system_prompt": system,
                              "agree": agree, "total": len(rows),
                              "confusion": {f"label_{a}_judge_{b}": sum(1 for r in rows if r["label"] == a and r["verdict"] == b)
                                            for a in ("pass", "fail") for b in ("pass", "fail")},
                              "rows": rows}
    write_json("judge.json", allj)
    print("agree", agree, "/", len(rows))
    for r in rows:
        if not r["agree"]:
            print(r["n"], r["label"], r["verdict"], r["reason"])


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "v2")
