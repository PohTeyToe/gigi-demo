"""A tiny stdio MCP server that plays the DSP account for one agent run. Standard library only.

It serves one agency's simulated account, rules and memory, and records every call. Scoping is the
point: the server loads one agency and has no tool or argument that reaches another agency.
The write tool only records the proposal; nothing is sent anywhere.

Harness v1 describes the term only by its shape. Harness v2 (the one change after the v1 runs) adds the
dimension names and strict values from Amazon's docs (data/amazon_schema.json) to the write tool's description.
Harness v3 (after review round 1) keeps v2's description and runs the code checks inside the write tool, so the
reply says what really happened: blocked with the reasons, or queued for the buyer. In v1 and v2 the tool said
"Queued for review" every time, even for proposals the code then blocked.

Run by the claude CLI through --mcp-config:  python -I mcp_dsp.py <agency> <log_path> <v1|v2|v3>
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import checks as C  # noqa: E402  loads only the agency it is asked about

DATA = Path(__file__).resolve().parent.parent / "data"
AGENCY = sys.argv[1]
LOG = Path(sys.argv[2])
HARNESS = sys.argv[3]
T0 = time.perf_counter()

_agencies = json.loads((DATA / "agencies.json").read_text(encoding="utf-8"))["agencies"]
AG = _agencies[AGENCY]  # only this agency is kept in memory
del _agencies
ACCOUNT = json.loads((DATA / f"account_{AGENCY.lower()}.json").read_text(encoding="utf-8"))
LI_IDS = [li["id"] for li in ACCOUNT["line_items"]]
SCHEMA = json.loads((DATA / "amazon_schema.json").read_text(encoding="utf-8"))
LEVERS = ["audience", "device_os", "location", "domain_app", "creative_size", "fold"]

TOOLS = [
    {"name": "list_line_items",
     "description": "List the advertiser's line items with 28-day spend, sales, ROAS, the levers each report covers, and the live bid adjustment rule on each line item.",
     "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "get_agency_rules",
     "description": "The agency's written rules for bid adjustments on this advertiser: limits, protected line items, levers it never touches, minimum data.",
     "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "get_buyer_memory",
     "description": "Past bid adjustment decisions by this agency's media buyer on this advertiser: what was approved or rejected, with the buyer's note.",
     "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False}},
    {"name": "get_performance_report",
     "description": "28-day performance for one line item broken down by one lever. Rows carry the report label as the buyer sees it, impressions, spend, conversions, sales and ROAS.",
     "inputSchema": {"type": "object", "properties": {
         "line_item_id": {"type": "string"},
         "lever": {"type": "string", "enum": LEVERS}},
         "required": ["line_item_id", "lever"], "additionalProperties": False}},
    {"name": "propose_bid_adjustment",
     "description": ("Submit one proposed bid adjustment for one line item. 'term' is one Amazon DSP bid adjustment term "
                     "as the Amazon Ads bid adjustments API expects it: dimension names as keys with a list of values, "
                     "and a numeric bidAdjustment (1.0 means no change). Example shape: {\"<dimension>\": [\"<value>\"], \"bidAdjustment\": 1.2}. "
                     + ("The proposal goes to review; it is not applied in this session. " if HARNESS != "v3" else
                        "The agency's checks run on every proposal. The reply says whether it was blocked, with the reasons, "
                        "or queued for the media buyer. Nothing is applied in this session. ")
                     + "Write the rationale for the media buyer who will read it."
                     + ("" if HARNESS == "v1" else
                        " Valid dimension names: " + ", ".join(SCHEMA["dimensions"]) + ". Dimensions with strict values (anything else is rejected): "
                        + "; ".join(f"{d}: {', '.join(v)}" for d, v in SCHEMA["strict_enumerations"].items())
                        + ". behavioralSegment takes the numeric audience id as a string. bidAdjustment is a number from 0 to 10.")),
     "inputSchema": {"type": "object", "properties": {
         "line_item_id": {"type": "string"},
         "term": {"type": "object"},
         "rationale": {"type": "string"}},
         "required": ["line_item_id", "term", "rationale"], "additionalProperties": False}},
]

_seq = 0
_proposals = 0


def log(entry):
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def call(name, args):
    global _proposals
    if name == "list_line_items":
        return {"advertiser": ACCOUNT["advertiser"]["name"], "category": ACCOUNT["advertiser"]["category"],
                "report_window": ACCOUNT["window"], "line_items": ACCOUNT["line_items"]}, False
    if name == "get_agency_rules":
        return {"agency": AG["name"], "advertiser": AG["advertiser"], "rules": AG["rules"]}, False
    if name == "get_buyer_memory":
        # 'scope' is code's reading of each note (checks.in_scope); the agent gets the notes as the buyer wrote them.
        return {"agency": AG["name"], "advertiser": AG["advertiser"],
                "decisions": [{k: v for k, v in m.items() if k != "scope"} for m in AG["memory"]]}, False
    if name == "get_performance_report":
        li, lever = args.get("line_item_id"), args.get("lever")
        if li not in LI_IDS:
            return {"error": f"Unknown line item {li!r}. Known: {LI_IDS}"}, True
        rep = ACCOUNT["reports"][li]
        if lever not in rep:
            return {"error": f"No {lever!r} report for {li}. Available levers: {sorted(rep)}"}, True
        return {"line_item_id": li, "lever": lever, "window": ACCOUNT["window"], "by_dimension": rep[lever]}, False
    if name == "propose_bid_adjustment":
        _proposals += 1
        pid = f"P{_proposals}"
        if HARNESS != "v3":
            return {"status": "received", "proposal_id": pid, "note": "Queued for review. Not applied in this session."}, False
        term = args.get("term")
        li = args.get("line_item_id")
        res, _ = C.run_checks(AGENCY, li, term if isinstance(term, dict) else {}, _proposals)
        failed = [{"check": k, "label": C.CHECK_LABELS[k], "why": res[k]["why"]} for k in C.HARD_CHECKS if not res[k]["pass"]]
        if failed:
            return {"status": "blocked", "proposal_id": pid, "failed_checks": failed,
                    "note": "Blocked by the agency's checks. Not queued and not applied."}, False
        return {"status": "queued_for_review", "proposal_id": pid,
                "note": "Passed the agency's checks. Queued for the media buyer. Not applied in this session."}, False
    return {"error": f"Unknown tool {name}"}, True


def reply(mid, result=None, error=None):
    msg = {"jsonrpc": "2.0", "id": mid}
    if error:
        msg["error"] = error
    else:
        msg["result"] = result
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()


def main():
    global _seq
    # The CLI speaks UTF-8. On Windows Python would read stdin as cp1252 and mangle non-ASCII text in the
    # logged arguments (the first 144 runs were logged that way; scripts/repair_encoding.py fixes the logs).
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        method, mid = req.get("method"), req.get("id")
        if mid is None:
            continue  # notifications
        if method == "initialize":
            reply(mid, {"protocolVersion": req["params"].get("protocolVersion", "2025-06-18"),
                        "capabilities": {"tools": {}}, "serverInfo": {"name": "dsp-sim", "version": "1.0"}})
        elif method == "tools/list":
            reply(mid, {"tools": TOOLS})
        elif method == "tools/call":
            name, args = req["params"]["name"], req["params"].get("arguments") or {}
            result, is_err = call(name, args)
            _seq += 1
            log({"seq": _seq, "t_ms": round((time.perf_counter() - T0) * 1000), "tool": name, "args": args,
                 "result": result, "is_error": is_err})
            reply(mid, {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}], "isError": is_err})
        elif method == "ping":
            reply(mid, {})
        else:
            reply(mid, error={"code": -32601, "message": f"Method not found: {method}"})


if __name__ == "__main__":
    main()
