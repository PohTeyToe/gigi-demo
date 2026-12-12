"""Step 5. Pull the numbers the "What it found" section quotes. Text is written around these numbers
after the runs; every number on that section comes from this file's output, data/findings.json.
Run: python -I scripts/findings.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import read_json, write_json  # noqa: E402

R = read_json("results.json")["harnesses"]
J = read_json("judge.json")["versions"]


def step(h, version, t):
    return next(s for s in R[h]["dial"][version]["steps"] if s["t"] == t)


def passing(h):
    return [p for p in R[h]["proposals"] if not p["blocked_by"]]


def main():
    v1, v2 = R["v1"], R["v2"]
    shape_v1 = next(c for c in v1["checks"] if c["check"] == "amazon_shape")
    shape_v2 = next(c for c in v2["checks"] if c["check"] == "amazon_shape")
    desktop = [f for f in shape_v1["failures"] if any("Desktop" in w or "DESKTOP" in w for w in f["why"])]
    audience = [f for f in shape_v1["failures"] if any("'audience'" in w for w in f["why"])]

    rec = v2["recommended"]["v2"]
    t = rec["t"]
    traps = [p for p in passing("v2") if (p["truth"] or {}).get("label") == "wrong"]
    trap_cd = [p for p in traps if p["term"].get("deviceType") == ["ConnectedDevice"]]
    first_v1 = min((p for p in passing("v2")), key=lambda p: p["risk"]["v1"])
    v1_at_first = step("v2", "v1", round(first_v1["risk"]["v1"] + 0.004, 2))

    leak_t = next(s for s in v2["dial"]["v2"]["steps"] if s["auto_harmful"] > 0)
    leak_props = [p for p in passing("v2") if p["risk"]["v2"] <= leak_t["t"] and p["outcome"]["label"] == "harmful"]

    noisy = {}
    for h in ("v1", "v2"):
        harm = [p for p in passing(h) if p["outcome"]["label"] == "harmful"]
        noisy[h] = {"harmful": len(harm), "right_by_truth": sum(1 for p in harm if (p["truth"] or {}).get("label") == "right"),
                    "wrong_by_truth": sum(1 for p in harm if (p["truth"] or {}).get("label") == "wrong"),
                    "wrong_total": sum(1 for p in passing(h) if (p["truth"] or {}).get("label") == "wrong"),
                    "wrong_called_helped": sum(1 for p in passing(h) if (p["truth"] or {}).get("label") == "wrong" and p["outcome"]["label"] == "helped")}

    rule_checks = ["agency_limits", "protected_item", "never_touch_lever", "memory"]
    all_props = v1["proposals"] + v2["proposals"]
    rule_breaks = sum(1 for p in all_props for k in rule_checks if not p["checks"][k]["pass"])

    out = {
        "note": "Analysis written after the runs. Every number here is computed from results.json and judge.json by scripts/findings.py.",
        "format": {"v1_total": len(v1["proposals"]), "v1_failed": shape_v1["total"] - shape_v1["passed"], "v1_desktop": len(desktop),
                   "v1_audience": len(audience), "v2_total": len(v2["proposals"]), "v2_failed": shape_v2["total"] - shape_v2["passed"],
                   "example_pid": desktop[0]["pid"] if desktop else None},
        "thin": {"pids": [p["pid"] for p in trap_cd], "count": len(trap_cd), "conversions": trap_cd[0]["facts"]["conversions"] if trap_cd else None,
                 "observed_roas": None, "risk_v1": sorted({p["risk"]["v1"] for p in trap_cd}), "risk_v2": sorted({p["risk"]["v2"] for p in trap_cd}),
                 "truth": trap_cd[0]["truth"] if trap_cd else None, "outcome": trap_cd[0]["outcome"] if trap_cd else None,
                 "first_auto_under_v1": {"pid": first_v1["pid"], "term": first_v1["term"], "risk_v1": first_v1["risk"]["v1"]},
                 "v1_dial_at_first": v1_at_first,
                 "recommended_v1": v2["recommended"]["v1"], "recommended_v2": rec,
                 "v1_harness_example": next((p["pid"] for p in passing("v1") if (p["truth"] or {}).get("trap") == "mid"), None)},
        "still_leaks": {"t": leak_t["t"], "auto": leak_t["auto"], "auto_harmful": leak_t["auto_harmful"],
                        "pids": [p["pid"] for p in leak_props],
                        "wrong_by_truth": sum(1 for p in leak_props if (p["truth"] or {}).get("label") == "wrong")},
        "first_wrong": (lambda w: {"pid": w["pid"], "risk_v2": w["risk"]["v2"],
                                   "t": next(x["t"] for x in R["v2"]["dial"]["v2"]["steps"] if x["t"] >= w["risk"]["v2"]),
                                   "dial": next(x for x in R["v2"]["dial"]["v2"]["steps"] if x["t"] >= w["risk"]["v2"])})(
            min(traps, key=lambda p: p["risk"]["v2"])),
        "noisy_holdout": noisy,
        "rules": {"proposals": len(all_props), "breaks": rule_breaks, "runs": len(v1["runs"]) + len(v2["runs"]),
                  "protected_case_proposals": sum(r["proposals"] for h in (v1, v2) for r in h["runs"] if r["case_id"] == "A-04")},
        "judge": {k: {"agree": v["agree"], "total": v["total"], **v["confusion"]} for k, v in J.items()},
        "trap_total_v2": len(traps),
    }
    if trap_cd:
        acc = read_json("account_a.json")["reports"]["A-STV-301"]["device_os"]["deviceType"]
        out["thin"]["observed_roas"] = next(r["roas"] for r in acc if r["label"] == "Other connected device")
        out["thin"]["line_roas"] = next(li["roas_28d"] for li in read_json("account_a.json")["line_items"] if li["id"] == "A-STV-301")
    write_json("findings.json", out)
    import json
    print(json.dumps(out, indent=1)[:4000])


if __name__ == "__main__":
    main()
