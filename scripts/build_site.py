"""Step 6. Slice results.json into what the page loads: data/site.json (small, loaded up front) and
data/replay/<harness>/<run>.json (one per run, loaded when picked). No new numbers are made here.
Run: python -I scripts/build_site.py
"""
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import checks as C  # noqa: E402
from common import DATA, read_json, write_json  # noqa: E402

R = read_json("results.json")["harnesses"]
CASES = {c["id"]: c for c in read_json("cases.json")["cases"]}


def short(p):
    t = p["term"] if isinstance(p["term"], dict) else {}
    dims = C.dims_of(t)
    vals = ", ".join(str(v) for d in dims for v in (t[d] if isinstance(t[d], list) else [t[d]]))
    return f"{p['line_item_id']} {'/'.join(dims)} {vals} to {t.get('bidAdjustment')}"


def same_term(a, b):
    return sorted(C.dims_of(a)) == sorted(C.dims_of(b)) and bool(a.get("negative", False)) == bool(b.get("negative", False)) \
        and all(isinstance(b.get(d), list) and isinstance(a.get(d), list) and C.same_values(d, a[d], b[d]) for d in C.dims_of(a))


def with_term(terms, term):
    return [t for t in terms if not same_term(t, term)] + [term]


def run_rules(props):
    """The rule each proposal would ship, in run order. A line item holds one rule and a new rule replaces
    the old one, so each rule starts from the live terms plus every earlier proposal in the same run on that
    line item that passed the checks. A blocked proposal gets the rule it would have made, and never
    carries into later ones."""
    state, out = {}, []
    for p in props:
        key = (p["agency"], p["line_item_id"])
        if key not in state:
            li = C.line_item(*key)
            state[key] = list(li["live_rule"]["ruleExpression"]["terms"]) if li else []
        term = p["term"] if isinstance(p["term"], dict) else {}
        terms = with_term(state[key], term)
        if not p["blocked_by"]:
            state[key] = terms
        out.append({"adjustmentType": "BID", "ruleDescription": f"{p['line_item_id']} bid adjustments",
                    "ruleExpression": {"onMultipleMatches": "APPLY_PRODUCT", "terms": terms}})
    return out


def main():
    site = {"headline": read_json("headline.json"), "findings": read_json("findings.json"), "harnesses": {}}
    for h, hv in R.items():
        passing = [p for p in hv["proposals"] if not p["blocked_by"]]
        site["harnesses"][h] = {
            "proposals": len(hv["proposals"]), "runs": len(hv["runs"]),
            "checks": [{**{k: c[k] for k in ("check", "label", "passed", "total")},
                        "failures": [{"pid": f["pid"], "why": f["why"]} for f in c["failures"]]} for c in hv["checks"]],
            "trajectory": hv["trajectory"], "models": hv["models"], "fitted": hv["fitted"],
            "dial": {v: {"steps": d["steps"], "blocked": d["steps"][0]["blocked"]} for v, d in hv["dial"].items()},
            "points": [{"pid": p["pid"], "r1": p["risk"]["v1"], "r2": p["risk"].get("v2"), "o": p["outcome"]["label"],
                        "w": (p["truth"] or {}).get("label"), "s": short(p), "c": p["change"]} for p in passing],
            "distinct": len({p["change"] for p in hv["proposals"]}),
            "outcomes": hv["outcomes"],
            "leak": {k: v for k, v in hv["leak"].items() if k != "probe_runs"},
            "probe_replies": [{"run": x["run"], "reply": x["reply"]} for x in hv["leak"]["probe_runs"]],
            "run_index": [{"id": r["id"], "case_id": r["case_id"], "model": r["model"], "run": r["run"], "proposals": r["proposals"],
                           "blocked": sum(1 for p in hv["proposals"] if p["trace"] == r["id"] and p["blocked_by"])} for r in hv["runs"]],
        }
    j = read_json("judge.json")["versions"]
    labels = read_json("labels.json")
    props = {p["pid"]: p for p in R["v1"]["proposals"]}
    site["judge"] = {"model": j["v1"]["model"], "rubric": labels["rubric"], "sample": labels["sample"],
                     "versions": {k: {"agree": v["agree"], "total": v["total"]} for k, v in j.items()},
                     "rows": [{"n": lab["n"], "pid": lab["pid"], "rationale": props[lab["pid"]]["rationale"], "term": short(props[lab["pid"]]),
                               "conversions": props[lab["pid"]]["facts"]["conversions"],
                               "label": lab["label"], "label_why": lab["why"],
                               "v1": j["v1"]["rows"][i]["verdict"], "v1_reason": j["v1"]["rows"][i]["reason"],
                               "v2": j["v2"]["rows"][i]["verdict"], "v2_reason": j["v2"]["rows"][i]["reason"]}
                              for i, lab in enumerate(labels["labels"])]}
    site["cases"] = list(CASES.values())
    write_json("site.json", site, indent=None)

    out = DATA / "replay"
    shutil.rmtree(out, ignore_errors=True)
    for h, hv in R.items():
        byrun = {}
        for p in hv["proposals"]:
            byrun.setdefault(p["trace"], []).append(p)
        for r in hv["runs"]:
            name = r["id"].split("/")[1]
            t = read_json(f"traces/{h}/{name}.json")
            rprops = sorted(byrun.get(r["id"], []), key=lambda x: x["seq"])
            rules = dict(zip((x["seq"] for x in rprops), run_rules(rprops)))
            steps = []
            for c in t["tool_calls"]:
                step = {"seq": c["seq"], "t_ms": c["t_ms"], "tool": c["tool"], "args": c["args"], "result": c["result"]}
                if c["tool"] == "propose_bid_adjustment":
                    p = next(x for x in byrun.get(r["id"], []) if x["seq"] == c["seq"])
                    step["proposal"] = {k: p[k] for k in ("pid", "line_item_id", "checks", "blocked_by", "facts", "outcome", "truth", "risk")}
                    step["proposal"]["rule"] = rules[c["seq"]]
                steps.append(step)
            write_json(f"replay/{h}/{name}.json", {
                "id": r["id"], "harness": h, "case": CASES[r["case_id"]], "model": r["model"], "models_used": r["models_used"],
                "run": r["run"], "started_at": t["started_at"], "duration_ms": t["duration_ms"], "cost_usd": t["total_cost_usd"],
                "tokens_in": r["tokens_in"], "tokens_out": r["tokens_out"], "trajectory": r["trajectory"], "leaks": r["leaks"],
                "steps": steps, "final_text": t["final_text"]}, indent=None)
    print("site.json", (DATA / "site.json").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
