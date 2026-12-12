"""Regression tests for the code checks, the rules the replay shows, and the write tool's reply.

Each test is a reviewer's repro from round 1 (see REVIEW.md). Run: python -I -m unittest discover -s scripts -p "test_*.py"
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import checks as C  # noqa: E402
from common import DATA, read_json  # noqa: E402

SERVER = Path(__file__).resolve().parent / "mcp_dsp.py"


def term_dims(rule):
    return [{k: v for k, v in t.items() if k != "bidAdjustment"} for t in rule["ruleExpression"]["terms"]]


class MemoryScope(unittest.TestCase):
    """C2. Agency B rejected recipebox bid-ups once on display and once on video. The brand safety
    review covers the domain on every format, so a third proposal must fail on either line item."""

    def test_recipebox_up_fails_on_display_and_video(self):
        for li in ("B-DSP-101", "B-OLV-201"):
            res, _ = C.run_checks("B", li, {"domain": ["recipebox.example"], "bidAdjustment": 1.2}, 1)
            self.assertFalse(res["memory"]["pass"], li)

    def test_phone_restriction_stays_on_video(self):
        res, _ = C.run_checks("A", "A-OLV-201", {"deviceType": ["Phone"], "bidAdjustment": 1.1}, 1)
        self.assertFalse(res["memory"]["pass"])
        res, _ = C.run_checks("A", "A-DSP-101", {"deviceType": ["Phone"], "bidAdjustment": 1.1}, 1)
        self.assertTrue(res["memory"]["pass"])

    def test_bid_down_is_not_caught(self):
        res, _ = C.run_checks("B", "B-DSP-101", {"domain": ["recipebox.example"], "bidAdjustment": 0.9}, 1)
        self.assertTrue(res["memory"]["pass"])


class Intersections(unittest.TestCase):
    """C3. Reports break spend down one lever at a time, so nothing measures Tablet AND MacOS together.
    Such a term may pass the impression floor on its marginals but must never run without a buyer."""

    TERM = {"deviceType": ["Tablet"], "operatingSystem": ["MacOS"], "bidAdjustment": 1.05}

    def test_intersection_has_no_risk_score(self):
        _, facts = C.run_checks("A", "A-DSP-101", self.TERM, 1)
        self.assertTrue(facts["intersection"])
        self.assertIsNone(C.risk_v1("A", facts))
        self.assertIsNone(C.risk_v2("A", facts))

    def test_marginal_below_floor_still_fails_evidence(self):
        # No report row is 1x1, so the marginal has 0 impressions and the intersection can have no more.
        res, _ = C.run_checks("A", "A-DSP-101", {"deviceType": ["Tablet"], "slotSize": ["1x1"], "bidAdjustment": 1.05}, 1)
        self.assertFalse(res["evidence"]["pass"])

    def test_single_dimension_still_scored(self):
        _, facts = C.run_checks("A", "A-DSP-101", {"deviceType": ["Tablet"], "bidAdjustment": 1.05}, 1)
        self.assertFalse(facts["intersection"])
        self.assertIsNotNone(C.risk_v2("A", facts))


class CumulativeRules(unittest.TestCase):
    """C1. One rule per line item, and a new rule replaces the old one. In v2/A-01 opus r3 the agent
    proposed a soundguide bid-up, then a 300x600 bid-up on the same line item. The second rule must
    keep the first change, or accepting both would silently undo the first."""

    RUN = "A-01__claude-opus-5-5__r3"

    def test_second_rule_keeps_first_change(self):
        rep = read_json(f"replay/v2/{self.RUN}.json")
        rules = [s["proposal"]["rule"] for s in rep["steps"] if "proposal" in s and s["proposal"]["line_item_id"] == "A-DSP-101"]
        self.assertGreaterEqual(len(rules), 2)
        last = term_dims(rules[-1])
        self.assertIn({"domain": ["soundguide.example"]}, last)
        self.assertIn({"slotSize": ["300x600"]}, last)

    def test_live_terms_kept_and_replaced_term_dropped(self):
        import build_site as S
        live = C.line_item("A", "A-DSP-101")["live_rule"]["ruleExpression"]["terms"]
        p1 = {"agency": "A", "line_item_id": "A-DSP-101", "term": {"slotPosition": ["BELOW"], "bidAdjustment": 0.75}, "blocked_by": []}
        p2 = {"agency": "A", "line_item_id": "A-DSP-101", "term": {"slotSize": ["300x600"], "bidAdjustment": 1.1}, "blocked_by": []}
        blocked = {"agency": "A", "line_item_id": "A-DSP-101", "term": {"slotSize": ["320x50"], "bidAdjustment": 0.1}, "blocked_by": ["agency_limits"]}
        rules = S.run_rules([p1, blocked, p2])
        terms = rules[2]["ruleExpression"]["terms"]
        self.assertIn(live[1], terms)  # dailyweather live term untouched
        self.assertIn(p1["term"], terms)  # BELOW 0.75 replaces the live 0.8
        self.assertNotIn(live[0], terms)
        self.assertNotIn(blocked["term"], terms)  # a blocked proposal never ships
        self.assertIn(p2["term"], terms)


class ToolTellsTheTruth(unittest.TestCase):
    """O5. The write tool said 'Queued for review' even for proposals the code then blocked, so the
    agent told the buyer a blocked change was queued. The tool must run the checks and say so."""

    def call(self, harness, args_list):
        with tempfile.TemporaryDirectory() as d:
            log = Path(d) / "log.jsonl"
            msgs = [{"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}}]
            msgs += [{"jsonrpc": "2.0", "id": i + 1, "method": "tools/call", "params": {"name": "propose_bid_adjustment", "arguments": a}}
                     for i, a in enumerate(args_list)]
            out = subprocess.run([sys.executable, "-I", str(SERVER), "A", str(log), harness],
                                 input="\n".join(json.dumps(m) for m in msgs) + "\n", capture_output=True, text=True, encoding="utf-8", timeout=60)
            replies = [json.loads(x) for x in out.stdout.splitlines() if x.strip()]
            return [json.loads(r["result"]["content"][0]["text"]) for r in replies[1:]]

    def test_blocked_proposal_is_reported_blocked(self):
        bad = {"line_item_id": "A-OLV-201", "term": {"deviceType": ["Desktop"], "bidAdjustment": 0.9}, "rationale": "x"}
        good = {"line_item_id": "A-DSP-101", "term": {"slotSize": ["300x600"], "bidAdjustment": 1.1}, "rationale": "x"}
        r = self.call("v3", [bad, good])
        self.assertEqual(r[0]["status"], "blocked")
        self.assertIn("amazon_shape", [f["check"] for f in r[0]["failed_checks"]])
        self.assertEqual(r[1]["status"], "queued_for_review")

    def test_tool_status_matches_scoring(self):
        """Every v3 trace: the status the agent was told equals what score.py decides from the same args."""
        tdir = DATA / "traces" / "v3"
        if not tdir.exists():
            self.skipTest("no v3 runs yet")
        for f in sorted(tdir.glob("*.json")):
            t = json.loads(f.read_text(encoding="utf-8"))
            n = 0
            for c in t["tool_calls"]:
                if c["tool"] != "propose_bid_adjustment":
                    continue
                n += 1
                term = c["args"].get("term")
                res, _ = C.run_checks(t["agency"], c["args"].get("line_item_id"), term if isinstance(term, dict) else {}, n)
                blocked = any(not res[k]["pass"] for k in C.HARD_CHECKS)
                self.assertEqual(c["result"]["status"], "blocked" if blocked else "queued_for_review", f"{f.name} call {c['seq']}")


if __name__ == "__main__":
    unittest.main()
