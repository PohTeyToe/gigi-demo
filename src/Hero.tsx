import { useEffect, useMemo, useRef, useState } from 'react'
import heroJson from '../data/hero.json'
import { site, gigi, MODEL_NAMES } from './data'
import { AGENCIES, CHECK_LABELS, HARD_CHECKS, lineItem, matchedRows, outcome, riskV2, runChecks, truthVerdict, type AgencyId, type CheckResult } from './checks'
import { parseTask } from './parse'

export const LO = 0.3
export const HI = 0.8
const SCALE = 1 / 3 // the recorded run plays at 3x speed
const SWEEP_START = 700
const SWEEP_MS = 1600
const EPS = 1e-9

type Outcome = { label: string; holdout_roas_matched?: number; holdout_roas_rest?: number }
type Truth = { label: string; true_roas_matched: number; true_roas_rest: number; trap: string | null } | null
export type Prop = {
  n: number; t_ms: number; line_item: string; term: Record<string, unknown>; label: string; from: number; to: number | null
  direction: string; conversions: number; impressions: number; rationale: string; risk: number | null
  blocked_by: string[]; why_blocked: string[]; tool_said: string | null; outcome: Outcome; truth: Truth; checks?: CheckResult
}
type Scenario = {
  key: string; title: string; run: string; harness: string; case: string; line_item: string; agency: AgencyId; advertiser: string; agency_name: string
  kind: string; task: string; model: string; started_at: string; duration_ms: number; cost_usd: number; tokens_in: number
  tokens_out: number; steps: { t_ms: number; tool: string; label: string }[]; proposals: Prop[]; reply: string
}
const SCENARIOS = (heroJson as unknown as { scenarios: Scenario[] }).scenarios

// Gigi's published ladder, each month placed at the lowest setting where at least that share of the latest runs'
// proposals would run alone. `got` is the share actually reached there, which can be a little higher.
const STEPS = site.harnesses.v3.dial.v2.steps
const share = (x: (typeof STEPS)[number]) => x.auto / (x.auto + x.queued + x.blocked)
export const LADDER = gigi.ladder.map((m) => {
  const s = STEPS.find((x) => x.t >= LO - EPS && share(x) >= m.auto_pct / 100 - EPS)
  return { label: m.label, pct: m.auto_pct, t: s ? s.t : HI, got: s ? Math.round(100 * share(s)) : 100 }
})
export const MY_CALL = site.headline.threshold
const MONTH1 = LADDER[0].t

// The two ends of the dial mean what they say: every scored change asks, or every scored change runs alone,
// even a typed change scoring outside the 0.30 to 0.80 the recorded runs span. Unscored changes always ask.
const effective = (t: number) => (t <= LO + EPS ? -Infinity : t >= HI - EPS ? Infinity : t)
export type Gate = 'blocked' | 'asks' | 'alone' | 'harm'
export const gateOf = (p: Prop, t: number): Gate =>
  p.blocked_by.length ? 'blocked' : p.risk === null || p.risk > effective(t) + EPS ? 'asks' : p.outcome.label === 'harmful' ? 'harm' : 'alone'
const GATE_TEXT: Record<Gate, string> = { blocked: 'Blocked by code', asks: 'Asks the buyer', alone: 'Would run alone', harm: 'Would run alone, hurt ROAS' }
const fmt = (n: number) => n.toFixed(2)
const termJson = (t: Record<string, unknown>) => JSON.stringify(t).replace(/,"/g, ', "').replace(/":/g, '": ')

function settingName(t: number) {
  const hit = (x: number) => Math.abs(x - t) < 0.005
  if (hit(MY_CALL)) return 'My call'
  const m = LADDER.find((l) => hit(l.t))
  if (m) return `Gigi's ${m.label.toLowerCase()} share`
  if (t <= LO + EPS) return 'Ask about everything'
  if (t >= HI - EPS) return 'Run everything scored'
  return 'Custom'
}

function caption(s: Scenario | null, props: Prop[], t: number) {
  const g = props.map((p) => gateOf(p, t))
  const harm = props.find((p) => gateOf(p, t) === 'harm')
  // A buyer request the agent turned down leads with the agent's own first sentence.
  const said = s && /^I didn't/.test(s.reply) ? `"${s.reply.split(/(?<=\.)\s/)[0]}" ` : ''
  if (!s && !props.length) return 'Type a change to see where it would stop.'
  if (harm) return `${harm.label} would run alone and hurt ROAS.${harm.truth?.trap ? ' It was a planted trap.' : ''}`
  if (props.length && g.every((x) => x === 'blocked')) return 'Code blocks it at every setting.'
  const blocked = props.filter((p) => p.blocked_by.length)
  if (blocked.length && s?.harness === 'v1') return `Code blocked "${(blocked[0].term.deviceType as string[] | undefined)?.[0] ?? blocked[0].label}", which Amazon doesn't accept. The tool still told the agent it was queued.`
  const aloneP = props.filter((p) => gateOf(p, t) === 'alone')
  const alone = aloneP.length
  const unscored = aloneP.filter((p) => !['helped', 'neutral'].includes(p.outcome.label)).length
  if (alone) return `${said}${alone} of ${props.length} would run alone. ${unscored ? `${unscored} ${unscored === 1 ? 'has' : 'have'} no held-out data to judge.` : 'None hurt ROAS.'}`
  if (props.length) return `${said}${props.length === 1 ? 'Its one change waits' : 'Every change waits'} for the buyer.`
  if (!s) return ''
  return `${said}Nothing to approve${AGENCIES[s.agency].rules.protected_line_items.includes(s.line_item) ? `: ${s.line_item} is protected` : ''}.`
}

// ---------- The dial ----------
const CX = 200, CY = 206, R = 168
const angleOf = (t: number) => Math.PI * (1 - (Math.min(HI, Math.max(LO, t)) - LO) / (HI - LO))
const pt = (t: number, r: number) => [CX + r * Math.cos(angleOf(t)), CY - r * Math.sin(angleOf(t))] as const
function arc(t0: number, t1: number, r: number) {
  const [x0, y0] = pt(t0, r), [x1, y1] = pt(t1, r)
  return `M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`
}

function Dial({ t, setT, props }: { t: number; setT: (t: number) => void; props: Prop[] }) {
  const ref = useRef<SVGSVGElement>(null)
  const drag = useRef(false)
  const toT = (e: React.PointerEvent) => {
    const box = ref.current!.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * 480 - 40 - CX
    const y = CY - ((e.clientY - box.top) / box.height) * 240
    const a = Math.atan2(Math.max(y, 0), x)
    setT(Math.round((LO + (1 - a / Math.PI) * (HI - LO)) * 100) / 100)
  }
  const key = (e: React.KeyboardEvent) => {
    const d = { ArrowRight: 0.01, ArrowUp: 0.01, ArrowLeft: -0.01, ArrowDown: -0.01, PageUp: 0.05, PageDown: -0.05 }[e.key]
    if (e.key === 'Home') setT(LO)
    else if (e.key === 'End') setT(HI)
    else if (d) setT(Math.round(Math.min(HI, Math.max(LO, t + d)) * 100) / 100)
    else return
    e.preventDefault()
  }
  // Pins sit on the arc by risk score; pins within 0.02 of each other step inward so each stays visible.
  const pins = useMemo(() => {
    const placed: { p: Prop; r: number }[] = []
    for (const p of [...props].filter((p) => !p.blocked_by.length && p.risk !== null).sort((a, b) => a.risk! - b.risk!)) {
      let r = R - 26
      while (placed.some((q) => Math.abs(q.p.risk! - p.risk!) < 0.02 && q.r === r)) r -= 22
      placed.push({ p, r })
    }
    return placed
  }, [props])
  const [nx, ny] = pt(t, R + 4), [mx, my] = pt(t, R - 58)
  return (
    <svg ref={ref} viewBox="-40 0 480 240" className="dial-svg" role="slider" tabIndex={0}
      aria-label="Autonomy: changes with a risk score at or below this setting run without asking the buyer"
      aria-valuemin={LO} aria-valuemax={HI} aria-valuenow={t} aria-valuetext={`${t.toFixed(2)}, ${settingName(t)}`}
      onKeyDown={key}
      onPointerDown={(e) => { drag.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); toT(e) }}
      onPointerMove={(e) => drag.current && toT(e)}
      onPointerUp={() => { drag.current = false }}
      onPointerCancel={() => { drag.current = false }}
      onLostPointerCapture={() => { drag.current = false }}>
      <path d={arc(LO, HI, R)} className="track" />
      {t > LO + EPS && <path d={arc(LO, t, R)} className="zone" />}
      {LADDER.map((m, i) => {
        const [x0, y0] = pt(m.t, R + 12), [x1, y1] = pt(m.t, R - 12), [lx, ly] = pt(m.t, R + 24)
        const right = m.t > (LO + HI) / 2
        return <g key={m.label} className="tick" onPointerDown={(e) => { e.stopPropagation(); setT(m.t) }}>
          <line x1={x0} y1={y0} x2={x1} y2={y1} />
          <text x={lx} y={ly - (i === 3 ? 0 : 2)} textAnchor={right ? 'start' : 'end'}>{m.label.replace('Month', 'Gigi mo.')}</text>
        </g>
      })}
      {(() => {
        const [x0, y0] = pt(MY_CALL, R + 12), [x1, y1] = pt(MY_CALL, R - 12), [lx, ly] = pt(MY_CALL, R + 20)
        return <g className="tick mine" onPointerDown={(e) => { e.stopPropagation(); setT(MY_CALL) }}><line x1={x0} y1={y0} x2={x1} y2={y1} /><text x={lx - 4} y={ly + 12} textAnchor="end">my call</text></g>
      })()}
      {pins.map(({ p, r }) => {
        const [x, y] = pt(p.risk!, r)
        const g = gateOf(p, t)
        return <g key={p.n} className={`pin ${g}`} transform={`translate(${x} ${y})`}>
          <circle r="10" /><text dy="3.6">{p.n}</text>
        </g>
      })}
      <line x1={mx} y1={my} x2={nx} y2={ny} className="needle" />
      <circle cx={nx} cy={ny} r="11" className="knob" />
      <text x={CX} y={CY - 26} className="read-big" textAnchor="middle">{t <= LO + EPS ? 'ask all' : t >= HI - EPS ? 'run all' : t.toFixed(2)}</text>
      <text x={CX} y={CY - 4} className="read-small" textAnchor="middle">{settingName(t)}</text>
      <text x={CX - R} y={CY + 22} className="end" textAnchor="middle">ask about everything</text>
      <text x={CX + R} y={CY + 22} className="end" textAnchor="middle">run everything</text>
    </svg>
  )
}

// ---------- One proposal card ----------
function Card({ p, t, show }: { p: Prop; t: number; show: boolean }) {
  const g = gateOf(p, t)
  const o = p.outcome
  return (
    <li className={`card ${g} ${show ? 'in' : ''}`}>
      <div className="card-top">
        <span className="pin-n">{p.n}</span>
        <span className="what"><b>{p.label}</b> <span className="arrow">bid {fmt(p.from)} to {p.to === null ? '?' : fmt(p.to)}{p.risk !== null && g !== 'blocked' ? <>, risk {fmt(p.risk)}</> : null}</span></span>
        <span className={`badge ${g}`}>{GATE_TEXT[g]}</span>
      </div>
      {p.checks && <ul className="checks-mini">{HARD_CHECKS.map((k) => <li key={k} className={p.checks![k].pass ? 'ok' : 'no'}>{p.checks![k].pass ? '✓' : '✕'} {CHECK_LABELS[k]}{p.checks![k].pass ? '' : `: ${p.checks![k].why.join('; ')}`}</li>)}</ul>}
      <p className="card-foot">
        {g === 'blocked' && !p.checks && <>Code: {p.why_blocked[0]}.{p.tool_said ? <> The tool told the agent "{p.tool_said}"</> : null}</>}
        {g === 'asks' && p.risk === null && <>No risk score: two levers at once, which no report measures. Always waits.</>}
        {(g === 'alone' || g === 'harm') && o.holdout_roas_matched !== undefined && <>Held-out ROAS {fmt(o.holdout_roas_matched)}, against {fmt(o.holdout_roas_rest!)} for the rest of the line.{p.truth?.trap ? ' A planted trap: its first 28 days were lucky.' : ''}{o.label === 'harmful' && p.truth?.label === 'right' ? ' The hidden true values say it was the right move; the held-out window is noisy.' : ''}</>}
        {(g === 'alone' || g === 'harm') && o.holdout_roas_matched === undefined && <>No held-out data to judge it.</>}
      </p>
      <details className="why"><summary>Amazon term{p.checks ? '' : ' and the agent\'s reason'}</summary>
        <code className="term">{termJson(p.term)}</code>
        {!p.checks && <p>"{p.rationale}"</p>}
      </details>
    </li>
  )
}

// ---------- The visitor's own task ----------
const EXAMPLES = ['Bid up RetroFlix 20%', 'Lean into Texas 20% on A-OLV-202', 'Cut desktop on A-OLV-201 to 0.8', 'Raise phones 20% on B-DSP-101']

function ownProposal(text: string): { prop: Prop | null; note: string[]; error?: string; agency?: AgencyId; li?: string; steps: string[] } {
  const r = parseTask(text, 'A')
  if (!r.ok) return { prop: null, note: [], error: r.why, steps: [] }
  const { res, facts } = runChecks(r.agency, r.li, r.term, 1)
  const blocked = HARD_CHECKS.filter((k) => !res[k].pass)
  const rows = Object.values(matchedRows(r.agency, r.li, r.term)).flatMap((m) => m.hit)
  const li = lineItem(r.agency, r.li)!
  return {
    agency: r.agency, li: r.li, note: r.notes,
    steps: ["Read the agency's rules", "Read the buyer's past approvals and rejections",
      ...(rows.length ? rows.map((row) => `Report row on ${li.name}: ${row.label.replace(/\s*\((audience|app) id [^)]*\)/, '')}, ${row.impressions.toLocaleString('en-US')} impressions, ${row.conversions} conversions, ROAS ${fmt(row.roas)}`) : [`No report row for ${r.label} on ${r.li}`])],
    prop: {
      n: 1, t_ms: 0, line_item: r.li, term: r.term, label: r.label, from: r.from, to: r.to, direction: facts.direction,
      conversions: facts.conversions, impressions: facts.impressions, rationale: '', checks: res,
      risk: blocked.length ? null : riskV2(r.agency, facts), blocked_by: blocked, why_blocked: blocked.flatMap((k) => res[k].why),
      tool_said: null, outcome: outcome(r.agency, r.li, r.term, facts), truth: truthVerdict(r.agency, r.li, r.term, facts),
    },
  }
}

// ---------- The first screen ----------
export function Hero({ t, setT, touched }: { t: number; setT: (t: number) => void; touched: boolean }) {
  const reduced = useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, [])
  const [key, setKey] = useState(SCENARIOS[0].key)
  const [clock, setClock] = useState(reduced ? Infinity : 0)
  const [playing, setPlaying] = useState(!reduced)
  const [autoNeedle, setAutoNeedle] = useState(!reduced)
  const [draft, setDraft] = useState('')
  const [own, setOwn] = useState<ReturnType<typeof ownProposal> | null>(null)
  const [ownText, setOwnText] = useState('')
  const s = key === 'own' ? null : SCENARIOS.find((x) => x.key === key)!
  const props: Prop[] = s ? s.proposals : own?.prop ? [own.prop] : []
  // The reply shows at the run's recorded end. The needle starts its sweep once the last proposal is on screen.
  const endMs = s ? s.duration_ms * SCALE : 1400
  const sweepStart = SWEEP_START

  useEffect(() => {
    if (!playing) return
    let raf = 0, last = performance.now()
    const tick = (now: number) => {
      setClock((c) => c + (now - last))
      last = now
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  // The needle sweeps once, from "ask about everything" to Gigi's month-one share, after the first run has played.
  useEffect(() => {
    if (!autoNeedle || touched) return
    if (clock < sweepStart) { if (t !== LO) setT(LO); return }
    const k = Math.min(1, (clock - sweepStart) / SWEEP_MS)
    const e = 1 - Math.pow(1 - k, 4)
    setT(Math.round((LO + (MONTH1 - LO) * e) * 100) / 100)
    if (k >= 1) setAutoNeedle(false)
  }, [clock, autoNeedle, touched, sweepStart, setT, t])

  useEffect(() => { if (reduced) setT(MONTH1) }, [reduced, setT])
  useEffect(() => { if (touched) setAutoNeedle(false) }, [touched])
  // Playback stops at the end of the run once the needle is done, so nothing keeps redrawing.
  useEffect(() => { if (playing && !autoNeedle && clock >= Math.max(endMs, 1400)) setPlaying(false) }, [playing, autoNeedle, clock, endMs])

  const userSetT = (x: number) => { setAutoNeedle(false); setT(x) }
  const pick = (k: string) => {
    setKey(k)
    if (autoNeedle) { setAutoNeedle(false); setT(MONTH1) }
    setClock(reduced ? Infinity : 0); setPlaying(!reduced)
  }
  const submit = (text: string) => {
    setDraft(text); setOwnText(text); setOwn(ownProposal(text))
    setClock(reduced ? Infinity : 0); setPlaying(!reduced)
  }
  const done = clock >= endMs
  const showAt = (ms: number) => clock >= ms * SCALE
  // Dots, caption and counts follow the cards: a change counts once the run has proposed it.
  const seen = s ? props.filter((p) => showAt(p.t_ms)) : props
  const gates = seen.map((p) => gateOf(p, t))
  const asks = gates.filter((g) => g === 'asks').length
  const alone = gates.filter((g) => g === 'alone' || g === 'harm').length
  const harm = gates.filter((g) => g === 'harm').length
  const paras = s ? s.reply.split(/\n\n+/) : []

  return (
    <section className="hero" id="dial">
      <div className="wrap hero-grid">
        <div className="hero-left">
          <h1>A person approves {100 - gigi.ladder[0].auto_pct}% of Gigi's bid changes in month one.</h1>
          <p className="src"><a href={gigi.source}>Gigi Wrapped</a>, {gigi.published}, medians across {gigi.advertisers} advertisers.</p>
          <p className="try">{s ? 'Drag the dial. Dots are the bid changes a recorded Claude run proposed.' : 'Drag the dial to see where your change stops.'}</p>
          <Dial t={t} setT={userSetT} props={seen} />
          <p className="caption" aria-live="polite">{s && !seen.length && props.length ? 'The agent is reading the account.' : caption(s, seen, t)}</p>
          <div className="tally">
            <div><span className="n">{asks}</span><span className="l">{asks === 1 ? 'stop' : 'stops'} for the buyer</span></div>
            <div><span className="n">{alone}</span><span className="l">would run alone</span></div>
            <div className={harm ? 'bad' : ''}><span className="n">{harm}</span><span className="l">hurt ROAS in the simulated next 14 days</span></div>
          </div>
          <div className="presets" role="group" aria-label="Dial settings">
            <button className={Math.abs(t - LO) < 0.005 ? 'on' : ''} onClick={() => userSetT(LO)}>Ask all</button>
            <button className={Math.abs(t - MY_CALL) < 0.005 ? 'on mine' : 'mine'} onClick={() => userSetT(MY_CALL)}>My call {MY_CALL.toFixed(2)}</button>
            {LADDER.map((m) => <button key={m.label} className={Math.abs(t - m.t) < 0.005 ? 'on' : ''} onClick={() => userSetT(m.t)}>Gigi {m.label.toLowerCase()}</button>)}
          </div>
          <p className="ticks-note">Gigi ticks: Gigi's published shares placed on my score, not Gigi's own.</p>
        </div>

        <div className="hero-right">
          <div className="chips" role="tablist" aria-label="Recorded runs">
            {SCENARIOS.map((x) => <button key={x.key} role="tab" aria-selected={key === x.key} className={key === x.key ? 'on' : ''} onClick={() => pick(x.key)}>{x.title}</button>)}
            <button role="tab" aria-selected={key === 'own'} className={'own ' + (key === 'own' ? 'on' : '')} onClick={() => pick('own')}>Your task</button>
          </div>
          <div className="run">
            <div className="run-head">
              {s ? <>
                <span>Recorded run · {MODEL_NAMES[s.model]} · {(s.duration_ms / 1000).toFixed(1)} s · ${s.cost_usd.toFixed(3)}{reduced ? '' : ' · plays at 3x'}</span>
                <a href={`https://github.com/PohTeyToe/gigi-demo/blob/master/data/traces/${s.run}.json`}>trace</a>
              </> : <span>Your task · read and checked by plain code in your browser, no model</span>}
              {!reduced && s && (playing
                ? <button className="pause" onClick={() => setPlaying(false)}>Pause</button>
                : <button className="pause" onClick={() => { if (done && !autoNeedle) setClock(0); setPlaying(true) }}>{done && !autoNeedle ? 'Replay' : 'Play'}</button>)}
            </div>

            {s && <>
              <p className="msg task" title={s.task}><span className="who">{s.kind === 'scheduled' ? 'Scheduled task' : 'Buyer'}</span>{s.kind === 'scheduled' ? `Weekly tune-up of ${s.line_item}` : s.task.replace(/^Buyer message: /, '').replace(/^"|"$/g, '')}</p>
              <details className="calls">
                <summary>
                  <span className="dots" aria-hidden="true">{s.steps.map((x, i) => <i key={i} className={showAt(x.t_ms) ? 'in' : ''} />)}</span>
                  {s.steps.length} tool calls in {(Math.max(...s.steps.map((x) => x.t_ms)) / 1000).toFixed(1)} s: rules, buyer memory, reports
                </summary>
                <ol className="steps">{s.steps.map((x, i) => <li key={i} className="in"><span className="ms">{(x.t_ms / 1000).toFixed(1)}s</span>{x.label}</li>)}</ol>
              </details>
              {s.proposals.length > 0 && <>
                <p className="cards-note">At this setting. Nothing was applied in the recording.</p>
                <ol className="cards">{s.proposals.map((p) => <Card key={p.n} p={p} t={t} show={showAt(p.t_ms)} />)}</ol>
              </>}
              <details className={'msg agent reply ' + (done ? 'in' : '')}>
                <summary>The agent's reply to the buyer</summary>
                {paras.map((x, i) => <p key={i}>{x}</p>)}
              </details>
            </>}

            {!s && <>
              <form className="ask" onSubmit={(e) => { e.preventDefault(); submit(draft) }}>
                <label htmlFor="own-task">A bid change for Northlake Audio (or name a B- line item for Copperleaf Home)</label>
                <div className="ask-row">
                  <input id="own-task" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Bid up RetroFlix 20%" autoComplete="off" />
                  <button type="submit">Check it</button>
                </div>
                <div className="examples">{EXAMPLES.map((x) => <button type="button" key={x} onClick={() => submit(x)}>{x}</button>)}</div>
              </form>
              {own && <>
                <p className="msg task"><span className="who">You</span>{ownText}</p>
                {own.error ? <p className="msg agent in"><span className="who">Parser</span>{own.error}</p> : <>
                  <p className="readas">Read as <code>{termJson(own.prop!.term)}</code> on {own.li} ({AGENCIES[own.agency!].advertiser}). {own.note.join(' ')}</p>
                  <ol className="steps">{own.steps.map((x, i) => <li key={i} className={showAt(250 * (i + 1) / SCALE) ? 'in' : ''}><span className="ms">{i + 1}</span>{x}</li>)}</ol>
                  <ol className="cards"><Card p={own.prop!} t={t} show={showAt(1000 / SCALE)} /></ol>
                </>}
              </>}
            </>}
          </div>
          <p className="fine-run">{s ? `Made-up advertiser (${s.advertiser}); real Claude run.` : 'Same six checks and risk score as the recorded runs. A test runs this code over all ' + site.findings.rules.proposals + ' recorded proposals and matches the Python on every one.'}</p>
        </div>
      </div>
    </section>
  )
}
