# Autonomy Dial

An eval harness for an agent that proposes Amazon DSP bid adjustments, and a one-page site that shows what it found.
A stand-in agent (Claude, run beforehand) reads a made-up advertiser's account through tools and proposes bid
adjustment terms. Plain code checks each one against Amazon's published bid adjustment schema and the agency's
rules and buyer memory. A simulated held-out two weeks says whether each change would have helped ROAS. A risk
score decides what runs on its own and what waits for a person, and the dial shows what each setting lets through.

Built by Abdallah Safi, github.com/PohTeyToe.

## Run it

```
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check and build to dist/
npm run preview    # serve dist/
```

The site is static. No keys, no backend, no model calls from the page. Every run happened beforehand and ships as JSON.

## Rebuild the data

Python 3.11, standard library only. The agent and judge steps need the `claude` CLI signed in.

```
python -I scripts/simulate.py          # accounts, held-out windows, hidden truth (seeded)
python -I scripts/run_agents.py v1     # 72 runs, harness v1
python -I scripts/run_agents.py v2     # 72 runs, harness v2
python -I scripts/repair_encoding.py   # only for logs made before the server read UTF-8
python -I scripts/score.py             # results.json, headline.json
python -I scripts/judge.py v1 && python -I scripts/judge.py v2
python -I scripts/findings.py
python -I scripts/site.py              # site.json and replay files for the page
```

## What is real and what is made up

Real: 144 agent runs by Claude Opus 5.5 and Claude Sonnet 5.5 through the Claude Code CLI on 2026-12-12, every
tool call, the code checks, the judge's verdicts, Amazon's bid adjustment schema (public docs) and Gigi's published
numbers (Gigi Wrapped, Dec 9 2026).

Made up: the two advertisers, the two agencies, their rules and buyer memory, all performance data and the held-out
window (seeded simulation with a hidden true value per segment and nine planted traps), and the 30 rationale labels
(written by the build agent before the judge ran, not by a media buyer).

Not claimed: anything about how Gigi's agent, models or customers perform.

Full list of sources and what produced each file: `data/SOURCES.md`.

## What changed after reading results

All of it is on the page, in "Method and limits":

- Harness v2: the write tool's description lists Amazon's dimension names and strict values. v1 runs wrote
  `deviceType: "Desktop"` and `audience` as a dimension; v2 runs had no shape failures.
- Risk score v2: adds thin evidence (conversions). Written after the v1 runs, checked on the 72 new v2 runs.
- Judge v2: asks for the reason before the verdict. It did not change agreement (27 of 30 both ways).
- A scoring bug: region rows had no Amazon value, so region terms matched no data. Fixed in the held-out and truth
  files only; the account files the agent reads are byte-identical.
- An encoding bug: the tool server read the CLI's UTF-8 as cp1252, so 29 logged argument strings (mostly en dashes
  in rationales) were mangled in the logs. Repaired by `scripts/repair_encoding.py` before the judge ran. The agent
  never read these strings back.

## Cut from the brief, and why

- The brief's order puts the dial fourth. The page puts it second, right after the question, because the first
  screen tells the reader to start with it.
- "Every hit listed" for the leak test: there were no hits, so the page lists none. The leak search is a marker
  search (names, ids, note phrases); it can only find leaks that use those words.
- The judge is calibrated against labels written by the build agent, not a media buyer's approvals. A real
  calibration needs real approval history, which no public source has.
- The outcome check is a spend-shift comparison on held-out ROAS. It does not model auctions, pacing, budget caps or
  how terms multiply under `APPLY_PRODUCT`. The page says so.

## Stack

Vite, React and TypeScript. Spectral and Fragment Mono, self-hosted through Fontsource.
