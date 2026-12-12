import { useMemo } from 'react'
import { site, gigi, pct } from './data'

export const LO = 0.3
export const HI = 0.8
const W = 100
const DOT = 7

type Props = { t: number; setT: (t: number) => void; version: 'v1' | 'v2'; setVersion: (v: 'v1' | 'v2') => void }

export function Dial({ t, setT, version, setVersion }: Props) {
  const h = site.harnesses.v2
  const steps = h.dial[version].steps
  const step = steps.find((s) => Math.abs(s.t - t) < 0.001) ?? steps[0]
  const rec = h.recommended[version]
  const total = step.auto + step.queued + step.blocked
  const autoPct = pct(step.auto, total)

  // Stack the passing proposals into columns by risk, so every proposal is one dot.
  const { dots, height } = useMemo(() => {
    const cols = new Map<number, number>()
    const sorted = [...h.points].sort((a, b) => (a.o === 'harmful' ? 1 : 0) - (b.o === 'harmful' ? 1 : 0))
    const out = sorted.map((p) => {
      const r = version === 'v1' ? p.r1 : p.r2
      const col = Math.round(Math.min(HI, Math.max(LO, r)) * 100)
      const k = cols.get(col) ?? 0
      cols.set(col, k + 1)
      return { ...p, r, x: ((col / 100 - LO) / (HI - LO)) * W, k }
    })
    const max = Math.max(...cols.values())
    return { dots: out, height: max * (DOT + 1) + 2 }
  }, [h.points, version])

  const harmfulRight = dots.filter((d) => d.r <= t && d.o === 'harmful' && d.w === 'right').length
  const wrongAuto = dots.filter((d) => d.r <= t && d.w === 'wrong').length
  const thX = ((t - LO) / (HI - LO)) * 100
  const recX = ((rec.t - LO) / (HI - LO)) * 100

  return (
    <div className="dial">
      <div className="dial-head">
        <p className="dial-lede">
          Each dot is one proposal that passed every code check, placed by its risk score. Everything left of the line runs on its own; everything right of it waits for a person. Red dots are changes the held-out two weeks say hurt ROAS.
        </p>
        <div className="seg" role="group" aria-label="Risk score version">
          <button className={version === 'v2' ? 'on' : ''} onClick={() => setVersion('v2')}>Risk score v2</button>
          <button className={version === 'v1' ? 'on' : ''} onClick={() => setVersion('v1')}>v1, before the fix</button>
        </div>
      </div>

      <div className="strip" style={{ ['--thn' as string]: String(thX / 100), ['--recn' as string]: String(recX / 100) }} aria-hidden="true">
        <div className="dots" style={{ height: `${height}px` }}>
          {dots.map((d) => {
            const auto = d.r <= t
            const cls = 'd ' + (d.o === 'harmful' ? 'harm' : '') + (auto ? ' auto' : ' queue')
            return <span key={d.pid} className={cls} style={{ left: `${d.x}%`, bottom: `${d.k * (DOT + 1)}px` }} title={`${d.s} · risk ${d.r.toFixed(2)} · held-out: ${d.o}`} />
          })}
        </div>
        <div className="th-line" />
        <div className="rec-mark"><span>recommended {rec.t.toFixed(2)}</span></div>
      </div>
      <input
        className="slider" type="range" style={{ ['--fill' as string]: `${thX}%` }} min={LO} max={HI} step={0.01} value={t}
        onChange={(e) => setT(Number(e.target.value))}
        aria-label="Risk threshold: proposals at or below this score run on their own"
        aria-valuetext={`Threshold ${t.toFixed(2)}: ${step.auto} run on their own, ${step.queued} wait, ${step.blocked} blocked`}
      />
      <div className="axis" aria-hidden="true"><span>{LO.toFixed(2)} lower risk</span><span className="mono">threshold {t.toFixed(2)}</span><span>higher risk {HI.toFixed(2)}</span></div>

      <div className="counts">
        <div className="count c-auto">
          <span className="n">{step.auto}</span>
          <span className="l">ran on their own</span>
          <span className={'sub' + (step.auto_harmful ? ' bad' : '')}>{step.auto_harmful} of them harmful in the held-out window</span>
        </div>
        <div className="count c-queue">
          <span className="n">{step.queued}</span>
          <span className="l">waited for a person</span>
        </div>
        <div className="count c-block">
          <span className="n">{step.blocked}</span>
          <span className="l">blocked by code before anyone saw them</span>
        </div>
      </div>
      {step.auto > 0 && (
        <p className="dial-note">
          At {t.toFixed(2)}: {step.auto_harmful} harmful by the held-out window{step.auto_harmful ? `, of which ${harmfulRight} the simulation's hidden true values call the right move (the window is noisy)` : ''}. Wrong by the hidden true values: {wrongAuto}.
        </p>
      )}

      <Ladder autoPct={autoPct} t={t} />
    </div>
  )
}

function Ladder({ autoPct, t }: { autoPct: number; t: number }) {
  return (
    <div className="ladder">
      <p className="ladder-title">Share of bid adjustments that ran without a person</p>
      <div className="ladder-track">
        {gigi.ladder.map((m) => (
          <div key={m.label} className="lad-pt" style={{ left: `${m.auto_pct}%` }}>
            <span className="lad-tick" />
            <span className="lad-label">{m.label}<br /><b>{m.auto_pct}%</b></span>
          </div>
        ))}
        <div className="lad-you" style={{ left: `${autoPct}%` }}>
          <span className="lad-tick" />
          <span className="lad-label">this account at {t.toFixed(2)}<br /><b>{autoPct}%</b></span>
        </div>
      </div>
      <p className="fine">
        Top row: Gigi's published medians across 219 advertisers (<a href={gigi.source}>Gigi Wrapped, Dec 9 2026</a>, public, checked {gigi.checked}). Month 1 is shown as 20% because a person approved 80%. Bottom marker: this made-up account's share of all {site.headline.total} proposals at the current setting.
      </p>
    </div>
  )
}
