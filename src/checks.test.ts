import { describe, expect, it } from 'vitest'
import results from '../data/results.json'
import { HARD_CHECKS, outcome, pyRound, riskV2, runChecks, truthVerdict, type AgencyId, type Term } from './checks'
import { parseTask } from './parse'

type P = { pid: string; agency: AgencyId; line_item_id: string; term: Term; n: number; checks: Record<string, { pass: boolean; why: string[] }>; facts: any; outcome: any; truth: any; risk: { v2: number | null } }
const all = Object.values((results as any).harnesses).flatMap((h: any) => h.proposals) as P[]
// Python prints 1.0 where JavaScript prints 1; nothing else differs in the reasons.
const pyless = (s: string) => s.replace(/(\d)\.0\b/g, '$1')

describe('the TypeScript checks match scripts/checks.py on every recorded proposal', () => {
  it('covers all 526', () => expect(all.length).toBe(526))
  it.each(all.map((p) => [p.pid, p] as const))('%s', (_, p) => {
    const term = p.term && typeof p.term === 'object' ? p.term : {}
    const { res, facts } = runChecks(p.agency, p.line_item_id, term, p.n)
    for (const k of HARD_CHECKS) {
      expect(res[k].pass, k).toBe(p.checks[k].pass)
      expect(res[k].why.map(pyless), k).toEqual(p.checks[k].why.map(pyless))
    }
    expect(facts.direction).toBe(p.facts.direction)
    expect(facts.impressions).toBe(p.facts.impressions)
    expect(facts.conversions).toBe(p.facts.conversions)
    const r = riskV2(p.agency, facts)
    if (p.risk.v2 === null) expect(r).toBeNull()
    else expect(r!).toBeCloseTo(p.risk.v2, 3)
    expect(outcome(p.agency, p.line_item_id, term, facts).label).toBe(p.outcome.label)
    expect(truthVerdict(p.agency, p.line_item_id, term, facts)?.label ?? null).toBe(p.truth?.label ?? null)
  })
})

describe('parseTask reads a typed change into one Amazon term', () => {
  it('names an app and a percent', () => {
    const r = parseTask('Bid up RetroFlix 20%', 'A')
    expect(r.ok && [r.li, r.term]).toEqual(['A-STV-302', { appId: ['com.example.retroflix'], bidAdjustment: 1.2 }])
  })
  it('maps "desktop" to Amazon\'s PC and uses the live term as the start', () => {
    const r = parseTask('cut desktop on A-OLV-201 to 0.8', 'A')
    expect(r.ok && r.term).toEqual({ deviceType: ['PC'], bidAdjustment: 0.8 })
  })
  it('reads below the fold from the live 0.8 term', () => {
    const r = parseTask('lower below the fold 10% on display', 'A')
    expect(r.ok && [r.li, r.from, r.to]).toEqual(['A-DSP-101', 0.8, 0.72])
  })
  it('Texas lands on location, which Agency A never touches', () => {
    const r = parseTask('Lean into Texas 20% on A-OLV-202', 'A')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const { res } = runChecks(r.agency, r.li, r.term, 1)
    expect(res.never_touch_lever.pass).toBe(false)
  })
  it('a line item id picks the agency', () => {
    const r = parseTask('raise phones 20% on B-DSP-101', 'A')
    expect(r.ok && [r.agency, r.from, r.to]).toEqual(['B', 1.2, 1.44])
  })
  it('says what is missing instead of guessing', () => {
    expect(parseTask('make it better', 'A').ok).toBe(false)
    expect(parseTask('RetroFlix', 'A').ok).toBe(false)
  })
  it('two segments on different levers make one intersection term, which gets no risk score', () => {
    const r = parseTask('raise Tablet and MacOS 10% on A-OLV-201', 'A')
    expect(r.ok && r.term).toEqual({ deviceType: ['Tablet'], operatingSystem: ['MacOS'], bidAdjustment: 1.1 })
    if (!r.ok) return
    expect(riskV2(r.agency, runChecks(r.agency, r.li, r.term, 1).facts)).toBeNull()
  })
  it('words after "on" pick the line item and never become the segment', () => {
    const r = parseTask('raise phones 10% on online video prospecting speakers', 'A')
    expect(r.ok && [r.li, r.term]).toEqual(['A-OLV-201', { deviceType: ['Phone'], bidAdjustment: 1.1 }])
    if (!r.ok) return
    expect(runChecks(r.agency, r.li, r.term, 1).res.memory.pass).toBe(false)
  })
  it('refuses negations and exclusions', () => {
    expect(parseTask('do not raise RetroFlix 20%', 'A').ok).toBe(false)
    expect(parseTask('raise all devices except phones 10% on A-OLV-201', 'A').ok).toBe(false)
  })
  it('reads whole numbers and refuses unclear amounts', () => {
    const r = parseTask('raise phones .5% on B-DSP-101', 'A')
    expect(r.ok && r.to).toBe(1.21)
    expect(parseTask('raise phones to 1.20% on B-DSP-101', 'A').ok).toBe(false)
    expect(parseTask('raise phones 0% on B-DSP-101', 'A').ok).toBe(false)
    expect(parseTask('raise phones to 0.9 on B-DSP-101', 'A').ok).toBe(false)
    expect(parseTask('bid up 300x600 10% on display', 'A').ok && parseTask('bid up 300x600 10% on display', 'A')).toMatchObject({ to: 1.1 })
  })
  it('a protected line item with no segment says it is protected', () => {
    const r = parseTask('Push retargeting audience on A-DSP-102', 'A')
    expect(!r.ok && r.why).toMatch(/A-DSP-102 is protected/)
  })
  it('catches the second round of tricky inputs', () => {
    expect(parseTask('don\u2019t raise Tablet 10% on A-OLV-201', 'A').ok).toBe(false)
    expect(parseTask('raise phones exclude tablets 10% on B-DSP-101', 'A').ok).toBe(false)
    expect(parseTask('raise Tablet and MacOS 10% on B-DSP-101', 'A').ok).toBe(false)
    expect(parseTask('raise phones -10% on B-DSP-101', 'A').ok).toBe(false)
    expect(parseTask('raise phones to -1.3 on B-DSP-101', 'A').ok).toBe(false)
    expect(parseTask('raise phones 10 on B-DSP-101', 'A').ok).toBe(false)
    expect(parseTask('bump cinemabox like a third-ish', 'A').ok).toBe(false)
  })
  it('everyday verbs read as a direction', () => {
    expect(parseTask('Bump tablets 15% on A-DSP-101', 'A').ok).toBe(true)
  })
})

describe('risk rounding matches Python round() at a half boundary', () => {
  it('0.7505 in floating point rounds to 0.75, as in Python', () => {
    const f = { current: 1, proposed: 1.5, direction: 'up' as const, impressions: 1, conversions: 25, spend_share: 0.0006, intersection: false }
    expect(riskV2('B', f)).toBe(0.75)
  })
  it('exact ties go to even, as in Python', () => {
    expect([pyRound(0.3125, 3), pyRound(0.0625, 3), pyRound(0.125, 2), pyRound(0.375, 2), pyRound(2.675, 2)]).toEqual([0.312, 0.062, 0.12, 0.38, 2.67])
    const f = { current: 1, proposed: 1.5, direction: 'up' as const, impressions: 1, conversions: 25, spend_share: 0.075, intersection: false }
    expect(riskV2('B', f)).toBe(0.812)
  })
})
