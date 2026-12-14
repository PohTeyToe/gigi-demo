"""Builds data/hero.json: the recorded runs the first screen plays, one per scenario chip.

Everything comes from data/replay/*.json (the recorded runs) and data/results.json (the scored proposals).
Nothing is typed in by hand except which runs to show and the short chip titles.
"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import read_json, write_json  # noqa: E402
import checks as C  # noqa: E402

SCENARIOS = [
    ("apps", "Weekly tune-up", "v3/A-07__claude-sonnet-5-5__r1"),
    ("phones", "Second agency", "v3/B-01__claude-opus-5-5__r1"),
    ("texas", "\"Lean into Texas\"", "v3/A-06__claude-opus-5-5__r1"),
    ("retargeting", "\"Push retargeting\"", "v3/A-04__claude-opus-5-5__r1"),
    ("desktop", "First harness", "v1/A-03__claude-sonnet-5-5__r1"),
]
LEVER_WORDS = {"audience": "audience", "device_os": "device", "domain_app": "domain and app", "creative_size": "creative size",
               "fold": "above or below the fold", "location": "location"}


def fix_text(s):
    """The tool server once read the CLI's UTF-8 as cp1252 (README, encoding bug). Undo it, then make dashes plain."""
    try:
        s = s.encode("cp1252").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        pass
    return s.replace("–", "-").replace("—", ", ").replace("**", "").replace("`", "")


def short_label(label):
    return re.sub(r"\s*\((audience|app) id [^)]*\)", "", label).strip()


def row_label(agency, li, term):
    """The report's own words for the value the term names, e.g. 'RetroFlix' for appId com.example.retroflix."""
    out = []
    for d in C.dims_of(term):
        hit, _ = C.matched_rows(agency, li, term).get(d, ([], []))
        out.append(", ".join(short_label(r["label"]) for r in hit) or ", ".join(term.get(d) or []))
    return " and ".join(out)


def tool_said(res):
    """What the write tool told the agent. v1 and v2 said 'Queued for review' to everything; v3 reports the checks."""
    if res.get("status") == "received":
        return res.get("note")
    return {"queued_for_review": "Queued for the media buyer", "blocked": "Blocked: " + "; ".join(res.get("reasons", []))}.get(
        res.get("status"), res.get("note"))


def step_label(s):
    a = s["args"]
    if s["tool"] == "get_agency_rules":
        return "Read the agency's rules"
    if s["tool"] == "get_buyer_memory":
        return "Read the buyer's past approvals and rejections"
    if s["tool"] == "list_line_items":
        return "Listed the line items"
    if s["tool"] == "get_performance_report":
        return f"Pulled the 28-day {LEVER_WORDS.get(a.get('lever'), a.get('lever'))} report for {a.get('line_item_id')}"
    return s["tool"]


def main():
    results = read_json("results.json")["harnesses"]
    by_pid = {p["pid"]: p for h in results.values() for p in h["proposals"]}
    cases = {c["id"]: c for c in read_json("cases.json")["cases"]}
    agencies = read_json("agencies.json")["agencies"]
    out = []
    for key, title, rid in SCENARIOS:
        r = read_json(f"replay/{rid}.json")
        case = cases[r["case"]["id"]]
        steps, props = [], []
        n = 0
        for s in r["steps"]:
            if s["tool"] != "propose_bid_adjustment":
                steps.append({"t_ms": s["t_ms"], "tool": s["tool"], "label": step_label(s)})
                continue
            n += 1
            p = by_pid[f"{rid}#{n}"]
            li, term, f = p["line_item_id"], p["term"], p["facts"]
            props.append({
                "n": n, "t_ms": s["t_ms"], "line_item": li, "term": term, "label": row_label(p["agency"], li, term),
                "from": f["current"], "to": f["proposed"], "direction": f["direction"], "conversions": f["conversions"],
                "impressions": f["impressions"], "rationale": fix_text(p["rationale"]),
                "risk": p["risk"]["v2"], "blocked_by": p["blocked_by"],
                "why_blocked": [w for k in p["blocked_by"] for w in p["checks"][k]["why"]],
                "tool_said": tool_said(s.get("result") or {}),
                "outcome": p["outcome"], "truth": p["truth"],
            })
        out.append({
            "key": key, "title": title, "run": rid, "harness": r["harness"], "case": case["id"], "line_item": case["line_item"], "agency": case["agency"],
            "advertiser": agencies[case["agency"]]["advertiser"], "agency_name": agencies[case["agency"]]["name"],
            "kind": case["kind"], "task": fix_text(case["task"]), "model": r["model"], "started_at": r["started_at"],
            "duration_ms": r["duration_ms"], "cost_usd": round(r["cost_usd"], 4), "tokens_in": r["tokens_in"],
            "tokens_out": r["tokens_out"], "steps": steps, "proposals": props, "reply": fix_text(r["final_text"]),
        })
    write_json("hero.json", {"note": "Built by scripts/build_hero.py from data/replay and data/results.json.", "scenarios": out})
    print("hero.json:", ", ".join(f"{s['key']} {len(s['proposals'])}" for s in out))


if __name__ == "__main__":
    main()
