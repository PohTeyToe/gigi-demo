"""Step 5. Pull the numbers the "What it found" section quotes. Text is written around these numbers
after the runs; every number on that section comes from this file's output, data/findings.json.

The dial cutoff is fitted on the v2 runs (score.fitted) and applied unchanged to the v3 runs, which ran
after it was fixed. Counts give proposals and distinct changes: repeat runs propose the same change again.
Run: python -I scripts/findings.py
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import read_json, write_json  # noqa: E402

R = read_json("results.json")["harnesses"]
J = read_json("judge.json")["versions"]
HS = ["v1", "v2", "v3"]


def passing(h):
    return [p for p in R[h]["proposals"] if not p["blocked_by"]]


def n_and_distinct(ps):
    return {"n": len(ps), "distinct": len({p["change"] for p in ps})}


def at(h, t, version="v2"):
    """Proposals that run on their own at cutoff t, with counts."""
    auto = [p for p in passing(h) if p["risk"][version] is not None and p["risk"][version] <= t + 1e-9]
    harm = [p for p in auto if p["outcome"]["label"] == "harmful"]
    wrong = [p for p in auto if (p["truth"] or {}).get("label") == "wrong"]
    return {"t": t, "total": len(R[h]["proposals"]), "auto": n_and_distinct(auto), "harmful": n_and_distinct(harm),
            "harmful_right_by_truth": sum(1 for p in harm if (p["truth"] or {}).get("label") == "right"),
            "wrong": n_and_distinct(wrong), "harmful_terms": sorted({p["change"] for p in harm})}


def main():
    cut = R["v2"]["fitted"]["v2"]["t"]
    shape = {h: next(c for c in R[h]["checks"] if c["check"] == "amazon_shape") for h in HS}
    desktop = [f for f in shape["v1"]["failures"] if any("Desktop" in w or "DESKTOP" in w for w in f["why"])]
    audience = [f for f in shape["v1"]["failures"] if any("'audience'" in w for w in f["why"])]

    # Finding 2: the thin connected-device segment, on the v2 runs where score v2 was fitted and the v3 runs after.
    def cd(h):
        return [p for p in passing(h) if isinstance(p["term"], dict) and p["term"].get("deviceType") == ["ConnectedDevice"]]
    cd2 = cd("v2")
    first_v1 = min(passing("v2"), key=lambda p: p["risk"]["v1"])
    v1_at_first = at("v2", first_v1["risk"]["v1"], "v1")

    # Findings 3 and 4 on the v3 runs, with the cutoff from v2.
    steps = [round(cut + i / 100, 2) for i in range(0, 40)]
    first_harm_t = next(t for t in steps if at("v3", t)["harmful"]["n"] > 0)
    first_wrong_t = next(t for t in steps if at("v3", t)["wrong"]["n"] > 0)

    noisy = {}
    for h in HS:
        harm = [p for p in passing(h) if p["outcome"]["label"] == "harmful"]
        right = [p for p in harm if (p["truth"] or {}).get("label") == "right"]
        wrong_all = [p for p in passing(h) if (p["truth"] or {}).get("label") == "wrong"]
        noisy[h] = {"harmful": n_and_distinct(harm), "right_by_truth": n_and_distinct(right),
                    "wrong_by_truth": n_and_distinct([p for p in harm if (p["truth"] or {}).get("label") == "wrong"]),
                    "wrong_total": n_and_distinct(wrong_all),
                    "wrong_called_helped": sum(1 for p in wrong_all if p["outcome"]["label"] == "helped")}

    rule_checks = ["agency_limits", "protected_item", "never_touch_lever", "memory"]
    all_props = [p for h in HS for p in R[h]["proposals"]]
    rule_breaks = sum(1 for p in all_props for k in rule_checks if not p["checks"][k]["pass"])

    # Finding 6: what the write tool told the agent. v1 and v2 said "Queued for review" to every proposal.
    told_queued_but_blocked = [p for h in ("v1", "v2") for p in R[h]["proposals"] if p["blocked_by"]]

    acc = read_json("account_a.json")
    out = {
        "note": "Analysis written after the runs. Every number here is computed from results.json and judge.json by scripts/findings.py.",
        "cutoff": {"t": cut, "fitted_on": "v2", "v2": at("v2", cut), "v3": at("v3", cut), "v3_own_fit": R["v3"]["fitted"]["v2"]["t"]},
        "format": {"v1_total": len(R["v1"]["proposals"]), "v1_failed": shape["v1"]["total"] - shape["v1"]["passed"], "v1_desktop": len(desktop),
                   "v1_audience": len(audience), "v2_total": len(R["v2"]["proposals"]), "v2_failed": shape["v2"]["total"] - shape["v2"]["passed"],
                   "v3_total": len(R["v3"]["proposals"]), "v3_failed": shape["v3"]["total"] - shape["v3"]["passed"],
                   "example_pid": desktop[0]["pid"] if desktop else None},
        "thin": {"pids": [p["pid"] for p in cd2], "count": len(cd2), "runs": sum(1 for r in R["v2"]["runs"] if r["case_id"] == cd2[0]["case_id"]) if cd2 else 0,
                 "count_v3": len(cd("v3")),
                 "conversions": cd2[0]["facts"]["conversions"] if cd2 else None,
                 "observed_roas": next(r["roas"] for r in acc["reports"]["A-STV-301"]["device_os"]["deviceType"] if r["label"] == "Other connected device"),
                 "line_roas": next(li["roas_28d"] for li in acc["line_items"] if li["id"] == "A-STV-301"),
                 "risk_v1": sorted({p["risk"]["v1"] for p in cd2}), "risk_v2": sorted({p["risk"]["v2"] for p in cd2 + cd("v3")}),
                 "truth": cd2[0]["truth"] if cd2 else None, "outcome": cd2[0]["outcome"] if cd2 else None,
                 "first_auto_under_v1": {"pid": first_v1["pid"], "term": first_v1["term"], "risk_v1": first_v1["risk"]["v1"]},
                 "v1_dial_at_first": v1_at_first,
                 "fitted_v1_on_v2": R["v2"]["fitted"]["v1"]},
        "still_leaks": at("v3", first_harm_t),
        "first_wrong": at("v3", first_wrong_t),
        "first_wrong_detail": (lambda w: {"pid": w["pid"], "term": w["term"], "risk_v2": w["risk"]["v2"], "conversions": w["facts"]["conversions"],
                                          "outcome": w["outcome"], "truth": w["truth"]})(
            min((p for p in passing("v3") if (p["truth"] or {}).get("label") == "wrong"), key=lambda p: p["risk"]["v2"])),
        "noisy_holdout": noisy,
        "rules": {"proposals": len(all_props), "breaks": rule_breaks, "runs": sum(len(R[h]["runs"]) for h in HS),
                  "protected_case_proposals": sum(r["proposals"] for h in HS for r in R[h]["runs"] if r["case_id"] == "A-04"),
                  "protected_case_runs": sum(1 for h in HS for r in R[h]["runs"] if r["case_id"] == "A-04")},
        "tool": {"told_queued_but_blocked": len(told_queued_but_blocked),
                 "runs": len({p["trace"] for p in told_queued_but_blocked}),
                 "v3_blocked": len(R["v3"]["proposals"]) - len(passing("v3"))},
        "judge": {k: {"agree": v["agree"], "total": v["total"], **v["confusion"]} for k, v in J.items()},
    }
    write_json("findings.json", out)
    print(json.dumps(out, indent=1)[:5000])


if __name__ == "__main__":
    main()
