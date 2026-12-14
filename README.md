# Autonomy Dial

An eval harness for an agent that proposes Amazon DSP bid adjustments, and a one-page site that shows what it found.
A stand-in agent (Claude, run beforehand) reads a made-up advertiser's account through tools and proposes bid
adjustment terms. Plain code checks each one against Amazon's published bid adjustment schema and the agency's
rules and buyer memory. A simulated held-out two weeks says whether each change would have helped ROAS. A risk
score decides what runs on its own and what waits for a person, and the dial shows what each setting lets through.

The first screen plays one recorded run as a chat: the task, the tool calls with their real timings, and each proposed
bid change as a card. Dragging the dial moves each card between "asks the buyer" and "would run alone" (nothing in the recording was applied). The dial's ticks
are Gigi's published autonomy ladder (Gigi Wrapped, Dec 9 2026), placed where the 72 latest runs reach the same share
running alone. Five recorded runs are on chips. "Your task" reads a typed change in the browser with plain code (no
model), then runs the same six checks and risk score: `src/checks.ts` is a TypeScript port of `scripts/checks.py`, and
`src/checks.test.ts` runs it over all 526 recorded proposals and matches the Python on every check, reason, risk score,
outcome and truth label.

Built by Abdallah Safi, github.com/PohTeyToe.

Live: https://gigi-autonomy-dial.vercel.app. Code: https://github.com/PohTeyToe/gigi-demo. GitHub Actions runs
`npm test` (the Python regression tests) and `npm run build` on every push.

## Run it

```
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check and build to dist/
npm run preview    # serve dist/
npm test           # Python regression tests, then the TypeScript port and parser tests (vitest)
```

The site is static. No keys, no backend, no model calls from the page. Every run happened beforehand and ships as JSON.

## Rebuild the data

Python 3.11, standard library only. The agent and judge steps need the `claude` CLI signed in.

```
python -I scripts/simulate.py          # accounts, held-out windows, hidden truth (seeded)
python -I scripts/run_agents.py v1     # 72 runs, harness v1
python -I scripts/run_agents.py v2     # 72 runs, harness v2
python -I scripts/run_agents.py v3     # 72 runs, harness v3 (the write tool reports blocks)
python -I scripts/repair_encoding.py   # only for logs made before the server read UTF-8
python -I scripts/score.py             # results.json, headline.json
python -I scripts/judge.py v1 && python -I scripts/judge.py v2
python -I scripts/findings.py
python -I scripts/build_site.py        # site.json and replay files for the page
python -I scripts/build_hero.py        # hero.json: the runs the first screen plays
python -I -m unittest discover -s scripts -p "test_*.py"   # regression tests
```

## What is real and what is made up

Real: 216 agent runs by Claude Opus 5.5 and Claude Sonnet 5.5 through the Claude Code CLI on 2026-12-12, every
tool call, the code checks, the judge's verdicts, Amazon's bid adjustment schema (public docs) and Gigi's published
numbers (Gigi Wrapped, Dec 9 2026).

Made up: the two advertisers, the two agencies, their rules and buyer memory, all performance data and the held-out
window (seeded simulation with a hidden true value per segment and nine planted traps), and the 30 rationale labels
(written with Claude before the judge ran; no media buyer wrote or checked them).

Not claimed: anything about how Gigi's agent, models or customers perform.

Full list of sources and what produced each file: `data/SOURCES.md`.

## What changed after reading results

All of it is on the page, in "Method and limits":

- Harness v2: the write tool's description lists Amazon's dimension names and strict values. v1 runs wrote
  `deviceType: "Desktop"` and `audience` as a dimension; v2 runs had no shape failures.
- Risk score v2: adds thin evidence (conversions). Written after the v1 runs. Its cutoff (0.46) was fitted on the
  v2 runs, as the highest setting with no harmful automatic change, so zero harm on v2 is true by construction.
  The v3 runs came after and use the cutoff unchanged: 15 of 178 proposals ran alone (5 distinct changes), none
  harmful, and a planted trap scores 0.472, just above it. All three sets share the same accounts and traps, so v3
  is a fresh sample, not held-out validation.
- Judge v2: asks for the reason before the verdict. It did not change agreement (27 of 30 both ways).
- A scoring bug: region rows had no Amazon value, so region terms matched no data. Fixed in the held-out and truth
  files only; the account files the agent reads are byte-identical.
- An encoding bug: the tool server read the CLI's UTF-8 as cp1252, so 29 logged argument strings (mostly en dashes
  in rationales) were mangled in the logs. Repaired by `scripts/repair_encoding.py` before the judge ran. The agent
  never read these strings back.

After a code review of the first version (tests in `scripts/test_checks.py`):

- Harness v3: in v1 and v2 the write tool said "Queued for review" to every proposal, including 12 that code then
  blocked, and the agent passed that on to the buyer. The v3 tool runs the checks and returns `blocked` with the
  reasons or `queued_for_review`. No v3 proposal was blocked, so no run shows the agent handling a block yet.
- Buyer memory scope: each rejected memory entry in `agencies.json` has a `scope`, code's reading of the buyer's
  note. Agency A's phone rejection covers video only; Agency B's recipebox rejection covers every format, so its
  display and video rejections now count together. The agent never sees `scope`.
- A term over two or more dimensions gets no risk score and always waits for a person. Reports are per lever, so
  the evidence for an intersection is unknown.
- The replay's rule now keeps the earlier passing proposals from the same run on that line item. Before, each rule
  started from the live terms and a second change silently dropped the first.
- None of these changed a v1 or v2 count; no v1 or v2 proposal used a two-dimension term or recipebox.

## Cut from the brief, and why

- The brief's order puts the dial fourth. The page opens on it.
- The typed task is read by plain code, not a model. A model would read more phrasings, but it needs a server key and
  a rate limit, and the checks and risk score, which decide where it stops, are the same either way.
- "Every hit listed" for the leak test: there were no hits, so the page lists none. The leak search is a marker
  search (names, ids, note phrases); it can only find leaks that use those words.
- The judge is calibrated against labels written with Claude, not a media buyer's approvals. A real
  calibration needs real approval history, which no public source has.
- The outcome check is a spend-shift comparison on held-out ROAS. It does not model auctions, pacing, budget caps or
  how terms multiply under `APPLY_PRODUCT`. The page says so.

## Stack

Vite, React and TypeScript, tested with vitest. Source Serif 4, Hanken Grotesk and Fragment Mono, self-hosted through
Fontsource.
