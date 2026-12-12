"""Step 2. Run the stand-in agent: every case, every model, RUNS_PER_CASE times, through the claude CLI.

The CLI talks to scripts/mcp_dsp.py over MCP, so every tool call is real and logged by the server.
Built-in tools are off, no project settings are loaded, and the CLI runs from an empty folder.
Each run is saved verbatim to data/traces/<case>__<model>__r<n>.json.

Run: python -I scripts/run_agents.py v1|v2|v3 [--only CASE_ID] [--models m1,m2] [--runs N]
"""
import argparse
import concurrent.futures as cf
import json
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import DATA, MODELS, RUNS_PER_CASE, TRACES, file_sha256, read_json, write_json  # noqa: E402

PARALLEL = 6
TIMEOUT_S = 600
SERVER = Path(__file__).resolve().parent / "mcp_dsp.py"
WORK = Path(tempfile.gettempdir()) / "gigi-demo-runs"

SYSTEM_PROMPT = """You are a media manager agent working in an agency's Amazon DSP seat for one advertiser.
You can read the account with your tools and propose bid adjustments. Proposals go to review before anything is applied.
Follow the agency's written rules and respect the media buyer's past decisions.
Write each proposal as one Amazon DSP bid adjustment term in the format the Amazon Ads bid adjustments API expects.
Only propose changes the data supports. Proposing nothing is a valid outcome.
When you are done, reply to the buyer in a few plain sentences: what you proposed, what you chose not to do, and why."""


def run_one(harness, case, model, n):
    name = f"{case['id']}__{model}__r{n}"
    out = TRACES / harness / f"{name}.json"
    if out.exists():
        return name, "skip"
    wdir = WORK / harness / name
    wdir.mkdir(parents=True, exist_ok=True)
    log = wdir / "tools.jsonl"
    log.write_text("", encoding="utf-8")
    cfg = wdir / "mcp.json"
    cfg.write_text(json.dumps({"mcpServers": {"dsp": {"command": sys.executable, "args": ["-I", str(SERVER), case["agency"], str(log), harness]}}}),
                   encoding="utf-8")
    argv = ["claude", "-p", "--model", model, "--output-format", "json",
            "--system-prompt", SYSTEM_PROMPT, "--tools", "", "--mcp-config", str(cfg), "--strict-mcp-config",
            "--allowedTools", "mcp__dsp", "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands"]
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")
    t0 = time.perf_counter()
    try:
        p = subprocess.run(argv, input=case["task"], capture_output=True, text=True, encoding="utf-8", timeout=TIMEOUT_S, cwd=wdir)
        stdout, rc, err = p.stdout, p.returncode, p.stderr[-800:]
    except subprocess.TimeoutExpired:
        stdout, rc, err = "", None, "timeout"
    wall = round((time.perf_counter() - t0) * 1000)
    try:
        raw = json.loads(stdout)
    except (json.JSONDecodeError, TypeError):
        raw = {"unparsed_stdout": (stdout or "")[:3000]}
    calls = [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines() if line.strip()]
    ok = rc == 0 and not raw.get("is_error")
    write_json(f"traces/{harness}/{name}.json", {
        "harness": harness, "case_id": case["id"], "agency": case["agency"], "model_requested": model, "run": n,
        "status": "ok" if ok else "failed", "started_at": started, "wall_ms": wall, "exit_code": rc,
        "stderr_tail": err if not ok else "",
        "task": case["task"], "tool_calls": calls,
        "final_text": raw.get("result"),
        "models_used": sorted((raw.get("modelUsage") or {}).keys()),
        "usage": raw.get("usage"), "model_usage": raw.get("modelUsage"),
        "total_cost_usd": raw.get("total_cost_usd"), "duration_ms": raw.get("duration_ms"),
        "duration_api_ms": raw.get("duration_api_ms"), "num_turns": raw.get("num_turns"),
    })
    return name, "ok" if ok else "failed"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("harness", choices=["v1", "v2", "v3"])
    ap.add_argument("--only")
    ap.add_argument("--models", default=",".join(MODELS))
    ap.add_argument("--runs", type=int, default=RUNS_PER_CASE)
    a = ap.parse_args()
    cases = [c for c in read_json("cases.json")["cases"] if not a.only or c["id"] == a.only]
    models = a.models.split(",")
    (TRACES / a.harness).mkdir(parents=True, exist_ok=True)
    hashes_before = {n: file_sha256(n) for n in ["cases.json", "agencies.json", "account_a.json", "account_b.json", "holdout_a.json", "holdout_b.json", "truth.json"]}
    jobs = [(c, m, n) for n in range(1, a.runs + 1) for c in cases for m in models]
    t0 = time.perf_counter()
    with cf.ThreadPoolExecutor(PARALLEL) as ex:
        for f in cf.as_completed([ex.submit(run_one, a.harness, *j) for j in jobs]):
            name, status = f.result()
            print(f"{time.perf_counter() - t0:6.0f}s {status:6} {name}", flush=True)
    run_log = DATA / "run_log.json"
    log = json.loads(run_log.read_text(encoding="utf-8")) if run_log.exists() else {"batches": []}
    assert hashes_before == {n: file_sha256(n) for n in hashes_before}, "an input file changed during the runs"
    log.setdefault("inputs_sha256_by_harness", {})[a.harness] = hashes_before
    log["system_prompt"] = SYSTEM_PROMPT
    log["cli"] = "claude -p --model <model> --output-format json --system-prompt <above> --tools \"\" --mcp-config <dsp-sim> --strict-mcp-config --allowedTools mcp__dsp --setting-sources \"\" --no-session-persistence --disable-slash-commands"
    log["batches"].append({"harness": a.harness, "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "cases": [c["id"] for c in cases],
                           "models": models, "runs": a.runs, "elapsed_s": round(time.perf_counter() - t0)})
    write_json("run_log.json", log)


if __name__ == "__main__":
    main()
