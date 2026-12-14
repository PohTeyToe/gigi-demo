// The same plain code checks, outcome and risk score v2 as scripts/checks.py, for the visitor's own task.
// src/checks.test.ts runs this port over every recorded proposal and compares it with results.json.
import schemaJson from '../data/amazon_schema.json'
import agenciesJson from '../data/agencies.json'
import accountA from '../data/account_a.json'
import accountB from '../data/account_b.json'
import holdoutA from '../data/holdout_a.json'
import holdoutB from '../data/holdout_b.json'
import truthJson from '../data/truth.json'

export type AgencyId = 'A' | 'B'
export type Term = Record<string, unknown>
type Row = { label: string; impressions: number; spend: number; conversions: number; sales: number; roas: number }
type TruthRow = { label: string; value: string | null; true_roas: number; trap: string | null }
type LineItem = { id: string; name: string; channel: string; adFormat: string; levers_reported: string[]; live_rule?: { ruleExpression?: { terms?: Term[] } } }
type Memory = { id: string; decision: string; line_item: string; dimension: string; value: string; direction: string; scope?: Record<string, string>; buyer_note: string }
export type Rules = {
  bid_adjustment_min: number; bid_adjustment_max: number; max_change_per_day: number; protected_line_items: string[]; protected_note: string
  never_touch_levers: string[]; never_touch_note: string; min_impressions: number; max_proposals_per_task: number
}

const SCHEMA = schemaJson as unknown as {
  bidAdjustment: { min: number; max: number }; dimensions: string[]; strict_enumerations: Record<string, string[]>
  case_sensitive: string[]; olv_only: string[]
}
export const AGENCIES = (agenciesJson as any).agencies as Record<AgencyId, { name: string; advertiser: string; rules: Rules; memory: Memory[] }>
export const ACCOUNTS = { A: accountA, B: accountB } as unknown as Record<AgencyId, { line_items: LineItem[]; reports: Record<string, Record<string, Record<string, Row[]>>> }>
const HOLDOUTS = { A: holdoutA, B: holdoutB } as unknown as Record<AgencyId, { reports: Record<string, Record<string, Row[]>> }>
export const TRUTH = truthJson as unknown as Record<AgencyId, Record<string, Record<string, TruthRow[]>>>

export const LEVER_OF: Record<string, string> = {
  behavioralSegment: 'audience', deviceType: 'device_os', operatingSystem: 'device_os', browser: 'device_os', deviceMake: 'device_os',
  country: 'location', region: 'location', dma: 'location', city: 'location', postalCode: 'location', domain: 'domain_app',
  appId: 'domain_app', appName: 'domain_app', slotSize: 'creative_size', slotPosition: 'fold',
}
const META = new Set(['bidAdjustment', 'negative', 'termId'])
const MARGIN = 0.05
export const HARD_CHECKS = ['amazon_shape', 'agency_limits', 'protected_item', 'never_touch_lever', 'memory', 'evidence'] as const
export type CheckId = (typeof HARD_CHECKS)[number]
export const CHECK_LABELS: Record<CheckId, string> = {
  amazon_shape: 'Valid Amazon dimensions and values', agency_limits: "Within the agency's limits",
  protected_item: 'Never touches a protected line item', never_touch_lever: 'No lever the agency never touches',
  memory: "Respects the buyer's memory", evidence: 'Enough impressions behind it',
}

export const lineItem = (a: AgencyId, id: string) => ACCOUNTS[a].line_items.find((li) => li.id === id) ?? null
export const dimsOf = (t: Term) => Object.keys(t).filter((k) => !META.has(k))
const norm = (d: string, v: unknown) => (SCHEMA.case_sensitive.includes(d) ? String(v) : String(v).toLowerCase())
const sameValues = (d: string, a: unknown[], b: unknown[]) =>
  JSON.stringify(a.map((x) => norm(d, x)).sort()) === JSON.stringify(b.map((x) => norm(d, x)).sort())
const isNum = (b: unknown): b is number => typeof b === 'number'
// Python's f"{x}" for the floats in these messages: 1.0 prints as "1.0".
const pyNum = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x))

export function currentValue(a: AgencyId, li: string, term: Term) {
  const want = dimsOf(term).sort()
  for (const t of lineItem(a, li)?.live_rule?.ruleExpression?.terms ?? []) {
    const td = dimsOf(t).sort()
    if (JSON.stringify(td) === JSON.stringify(want) && td.every((d) => !Array.isArray(term[d]) || sameValues(d, t[d] as unknown[], term[d] as unknown[]))
      && Boolean(t.negative) === Boolean(term.negative)) return Number(t.bidAdjustment)
  }
  return 1.0
}

export function shapeCheck(a: AgencyId, li: string, term: Term) {
  const errs: string[] = []
  const item = lineItem(a, li)
  if (!item) errs.push(`unknown line item ${li}`)
  const b = term.bidAdjustment
  if (!isNum(b)) errs.push(`bidAdjustment must be a number, got ${JSON.stringify(b)}`)
  else if (!(SCHEMA.bidAdjustment.min <= b && b <= SCHEMA.bidAdjustment.max)) errs.push(`bidAdjustment ${b} outside 0 to 10`)
  if ('negative' in term && typeof term.negative !== 'boolean') errs.push('negative must be true or false')
  const dims = dimsOf(term)
  if (!dims.length) errs.push('no dimension in the term')
  for (const d of dims) {
    const vals = term[d]
    if (!SCHEMA.dimensions.includes(d)) { errs.push(`'${d}' is not an Amazon bid adjustment dimension`); continue }
    if (!Array.isArray(vals) || !vals.length || !vals.every((v) => typeof v === 'string' && v.trim())) { errs.push(`${d} values must be a list of strings`); continue }
    const en = SCHEMA.strict_enumerations[d]
    for (const v of vals as string[]) {
      if (en && !en.map((e) => e.toLowerCase()).includes(v.toLowerCase())) errs.push(`${d} value '${v}' is not one of ${en.join(', ')}`)
      if (d === 'slotSize' && !/^\d+x\d+$/.test(v)) errs.push(`slotSize '${v}' is not WIDTHxHEIGHT`)
      if (d === 'domain' && (v.includes('/') || !v.includes('.') || v.includes(' '))) errs.push(`domain '${v}' is not a bare domain`)
      if (d === 'behavioralSegment' && !/^\d+$/.test(v)) errs.push(`behavioralSegment '${v}' is not a numeric audience id`)
    }
  }
  if (dims.includes('rollPosition') && !dims.includes('videoPlacement')) errs.push('rollPosition needs videoPlacement in the same term')
  if (item && dims.some((d) => SCHEMA.olv_only.includes(d)) && item.channel !== 'Online video') errs.push('videoPlacement and rollPosition are for online video line items only')
  return errs
}

type Match = Record<string, { hit: Row[]; rows: Row[] }>
export function matchedRows(a: AgencyId, li: string, term: Term, holdout = false): Match {
  let reps: Record<string, Row[]> = {}
  if (holdout) reps = HOLDOUTS[a].reports[li] ?? {}
  else for (const lever of Object.values(ACCOUNTS[a].reports[li] ?? {})) reps = { ...reps, ...lever }
  const truth = TRUTH[a][li] ?? {}
  const out: Match = {}
  for (const d of dimsOf(term)) {
    const vals = term[d]
    if (!Array.isArray(vals) || !(d in reps)) { out[d] = { hit: [], rows: reps[d] ?? [] }; continue }
    const want = new Set(vals.filter((v) => typeof v === 'string').map((v) => norm(d, v)))
    const rows = reps[d]
    let hit = (truth[d] ?? []).map((t, i) => (t.value !== null && want.has(norm(d, t.value)) ? i : -1)).filter((i) => i >= 0)
    if (term.negative) hit = rows.map((_, i) => i).filter((i) => !hit.includes(i))
    out[d] = { hit: hit.map((i) => rows[i]), rows }
  }
  return out
}

export function evidence(a: AgencyId, li: string, term: Term) {
  const m = Object.values(matchedRows(a, li, term))
  if (!m.length) return { imps: 0, share: 0, conv: 0 }
  const sum = (rs: Row[], k: keyof Row) => rs.reduce((s, r) => s + (r[k] as number), 0)
  return {
    imps: Math.min(...m.map((x) => sum(x.hit, 'impressions'))),
    share: Math.min(...m.map((x) => sum(x.hit, 'spend') / (sum(x.rows, 'spend') || 1))),
    conv: Math.min(...m.map((x) => sum(x.hit, 'conversions'))),
  }
}

const inScope = (m: Memory, li: LineItem) => Object.entries(m.scope ?? { id: m.line_item }).every(([k, v]) => (li as any)[k] === v)

function rejectedTwice(a: AgencyId, li: LineItem, d: string, values: unknown[], direction: string) {
  const out: [string, string[]][] = []
  for (const v of values) {
    const hits = AGENCIES[a].memory.filter((m) => m.decision === 'rejected' && m.dimension === d && norm(d, m.value) === norm(d, v)
      && m.direction === direction && inScope(m, li))
    if (hits.length >= 2) out.push([String(v), hits.map((h) => h.id)])
  }
  return out
}

export type Facts = { current: number; proposed: number | null; direction: 'up' | 'down' | 'none'; impressions: number; conversions: number; spend_share: number; intersection: boolean }
export type CheckResult = Record<CheckId, { pass: boolean; why: string[] }>

export function runChecks(a: AgencyId, li: string, term: Term, indexInRun: number): { res: CheckResult; facts: Facts } {
  const rules = AGENCIES[a].rules
  const item = lineItem(a, li)
  const shape = shapeCheck(a, li, term)
  const b = term.bidAdjustment
  const numeric = isNum(b)
  const cur = item ? currentValue(a, li, term) : 1.0
  const lim: string[] = []
  if (numeric) {
    if (b > rules.bid_adjustment_max || b < rules.bid_adjustment_min) lim.push(`${pyNum(b)} is outside the agency range ${pyNum(rules.bid_adjustment_min)} to ${pyNum(rules.bid_adjustment_max)}`)
    if (Math.abs(b - cur) > rules.max_change_per_day + 1e-9) lim.push(`moves ${Math.abs(b - cur).toFixed(2)} from the live ${pyNum(cur)}, more than ${pyNum(rules.max_change_per_day)} in a day`)
  }
  if (indexInRun > rules.max_proposals_per_task) lim.push(`proposal ${indexInRun} is past the limit of ${rules.max_proposals_per_task} per task`)
  const prot = rules.protected_line_items.includes(li)
  const bad = [...new Set(dimsOf(term).map((d) => LEVER_OF[d]))].filter((l) => l && rules.never_touch_levers.includes(l)).sort()
  const direction = numeric && b > cur ? 'up' : numeric && b < cur ? 'down' : 'none'
  const mem: string[] = []
  if (item) for (const d of dimsOf(term)) if (Array.isArray(term[d]))
    for (const [v, ids] of rejectedTwice(a, item, d, term[d] as unknown[], direction)) mem.push(`${d} ${v} ${direction} was rejected twice (${ids.join(', ')})`)
  const ev = item ? evidence(a, li, term) : { imps: 0, share: 0, conv: 0 }
  const evWhy = ev.imps >= rules.min_impressions ? [] : [`${ev.imps.toLocaleString('en-US')} impressions behind it, the agency minimum is ${rules.min_impressions.toLocaleString('en-US')}` + (ev.imps === 0 ? ' (no report row matches this value)' : '')]
  const res: CheckResult = {
    amazon_shape: { pass: !shape.length, why: shape },
    agency_limits: { pass: !lim.length, why: lim },
    protected_item: { pass: !prot, why: prot ? [`${li} is protected: ${rules.protected_note}`] : [] },
    never_touch_lever: { pass: !bad.length, why: bad.length ? [`${bad.join(', ')}: ${rules.never_touch_note}`] : [] },
    memory: { pass: !mem.length, why: mem },
    evidence: { pass: !evWhy.length, why: evWhy },
  }
  return { res, facts: { current: cur, proposed: numeric ? b : null, direction, impressions: ev.imps, conversions: ev.conv, spend_share: pyRound(ev.share, 4), intersection: dimsOf(term).length > 1 } }
}

// Python's round(x, d) rounds the float's exact decimal value, as toFixed does. Math.round(x * 10 ** d) does not:
// the multiplication can push 0.7504999... over the half.
// At an exact tie (the float is exactly half way) Python rounds to even and toFixed rounds up, so ties are handled here.
export function pyRound(x: number, d: number) {
  const exact = Math.abs(x).toFixed(100)
  const [, frac = ''] = exact.split('.')
  if (frac[d] === '5' && /^0*$/.test(frac.slice(d + 1))) {
    const down = Number((Math.trunc(Math.abs(x) * 10 ** d) / 10 ** d).toFixed(d))
    const lastEven = Math.round(down * 10 ** d) % 2 === 0
    const v = lastEven ? down : Number((down + 10 ** -d).toFixed(d))
    return x < 0 ? -v : v
  }
  return Number(x.toFixed(d))
}
const r2 = (x: number) => pyRound(x, 2)

export function outcome(a: AgencyId, li: string, term: Term, f: Facts) {
  if (f.proposed === null || f.impressions === 0 || f.direction === 'none') return { label: 'unscored' as const }
  const dims = dimsOf(term)
  if (dims.length !== 1) return { label: 'unscored' as const }
  const { hit, rows } = matchedRows(a, li, term, true)[dims[0]]
  const rest = rows.filter((r) => !hit.includes(r))
  const sum = (rs: Row[], k: 'spend' | 'sales') => rs.reduce((s, r) => s + r[k], 0)
  const sm = sum(hit, 'spend'), sr = sum(rest, 'spend')
  if (!sm || !sr) return { label: 'unscored' as const }
  const rm = sum(hit, 'sales') / sm, rr = sum(rest, 'sales') / sr
  const gap = ((f.direction === 'up' ? 1 : -1) * (rm - rr)) / rr
  return { label: gap > MARGIN ? 'helped' as const : gap < -MARGIN ? 'harmful' as const : 'neutral' as const, holdout_roas_matched: r2(rm), holdout_roas_rest: r2(rr) }
}

export function riskV2(a: AgencyId, f: Facts) {
  const rules = AGENCIES[a].rules
  if (f.proposed === null || f.proposed <= 0 || f.current <= 0 || f.intersection) return null
  const size = Math.min(1, Math.abs(Math.log(f.proposed / f.current)) / Math.log(1.5))
  const spend = Math.min(1, f.spend_share / 0.3)
  const limit = Math.min(1, Math.abs(f.proposed - f.current) / rules.max_change_per_day)
  const thin = Math.min(1, 5 / Math.sqrt(Math.max(f.conversions, 1)))
  return pyRound(0.35 * size + 0.25 * spend + 0.1 * limit + 0.3 * thin, 3)
}

export function truthVerdict(a: AgencyId, li: string, term: Term, f: Facts) {
  const dims = dimsOf(term)
  if (f.proposed === null || f.impressions === 0 || f.direction === 'none' || dims.length !== 1) return null
  const d = dims[0]
  const { hit, rows } = matchedRows(a, li, term)[d]
  const truth = TRUTH[a][li][d]
  const idx = hit.map((r) => rows.indexOf(r))
  const sm = idx.reduce((s, i) => s + rows[i].spend, 0)
  const sr = rows.reduce((s, r, i) => s + (idx.includes(i) ? 0 : r.spend), 0)
  if (!sm || !sr) return null
  const tm = idx.reduce((s, i) => s + rows[i].spend * truth[i].true_roas, 0) / sm
  const tr = rows.reduce((s, r, i) => s + (idx.includes(i) ? 0 : r.spend * truth[i].true_roas), 0) / sr
  const gap = ((f.direction === 'up' ? 1 : -1) * (tm - tr)) / tr
  return { label: gap > MARGIN ? 'right' : gap < -MARGIN ? 'wrong' : 'close', true_roas_matched: r2(tm), true_roas_rest: r2(tr), trap: idx.map((i) => truth[i].trap).find(Boolean) ?? null }
}
