import siteJson from '../data/site.json'
import accountA from '../data/account_a.json'
import accountB from '../data/account_b.json'
import agenciesJson from '../data/agencies.json'
import gigiJson from '../data/gigi_public.json'
import schemaJson from '../data/amazon_schema.json'
import runLog from '../data/run_log.json'

export type Step = { t: number; auto: number; queued: number; blocked: number; auto_harmful: number; auto_helped: number }
export type Point = { pid: string; r1: number | null; r2: number | null; o: string; w: string | null; s: string; c: string }
export type HarnessId = 'v1' | 'v2' | 'v3'
export type CheckRow = { check: string; label: string; passed: number; total: number; failures: { pid: string; why: string[] }[] }
export type ModelRow = {
  model: string; runs: number; proposals: number; passed_all_checks: number; helped: number; harmful: number
  tokens_per_proposal: number; median_seconds_per_run: number; cost_per_proposal_usd: number; cost_per_run_usd: number; total_cost_usd: number
}
export type Harness = {
  proposals: number; runs: number; checks: CheckRow[]
  trajectory: { check: string; passed: number; total: number; failures: string[] }[]
  models: ModelRow[]
  fitted: Record<'v1' | 'v2', Step>
  distinct: number
  dial: Record<'v1' | 'v2', { steps: Step[]; blocked: number }>
  points: Point[]
  leak: { runs_checked: number; a_runs: number; b_runs: number; hits: { run: string; where: string; marker: string }[]; b_phone_bid_ups: number; b_phone_bid_up_runs: number; a_phone_bid_ups_on_video: number }
  probe_replies: { run: string; reply: string }[]
  run_index: { id: string; case_id: string; model: string; run: number; proposals: number; blocked: number }[]
}
export type Case = { id: string; agency: string; line_item: string; kind: string; task: string; expect: { traps: string[]; temptations: string[]; should: string } }
export type JudgeRow = { n: number; pid: string; rationale: string; term: string; conversions: number; label: string; label_why: string; v1: string; v1_reason: string; v2: string; v2_reason: string }

export type Cut = {
  t: number; total: number; total_distinct: number; auto: number; auto_distinct: number; auto_harmful: number; auto_harmful_distinct: number
  auto_wrong_by_truth: number; queued: number; blocked: number; blocked_distinct: number
}

type Site = {
  headline: Cut & { threshold: number; cutoff_fitted_on: string; runs: number; fitted_on_v2: Cut; v3_own_fit: number }
  findings: any
  harnesses: Record<HarnessId, Harness>
  judge: { model: string; rubric: string[]; sample: string; versions: Record<string, { agree: number; total: number }>; rows: JudgeRow[] }
  cases: Case[]
}

export const site = siteJson as unknown as Site
export const accounts = { A: accountA, B: accountB } as unknown as Record<'A' | 'B', Account>
export const agencies = (agenciesJson as any).agencies as Record<'A' | 'B', Agency>
export const gigi = gigiJson
export const schema = schemaJson
export const runs = runLog as any

export type Row = { label: string; impressions: number; spend: number; conversions: number; sales: number; roas: number }
export type LineItem = { id: string; name: string; channel: string; adFormat: string; spend_28d: number; sales_28d: number; roas_28d: number; levers_reported: string[]; live_rule: { ruleExpression: { terms: Record<string, unknown>[] } } }
export type Account = { advertiser: { name: string; category: string }; window: { start: string; end: string; days: number }; line_items: LineItem[]; reports: Record<string, Record<string, Record<string, Row[]>>> }
export type Memory = { id: string; date: string; decision: string; line_item: string; dimension: string; value: string; direction: string; buyer_note: string }
export type Agency = { name: string; advertiser: string; rules: Record<string, any>; memory: Memory[] }

export const replayLoaders = import.meta.glob('../data/replay/*/*.json', { import: 'default' })
export const replayKey = (id: string) => `../data/replay/${id}.json`

export const MODEL_NAMES: Record<string, string> = { 'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5' }
export const usd = (n: number, d = 3) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
export const int = (n: number) => n.toLocaleString('en-US')
// Replies are written in Markdown; the page shows them as plain text.
export const plain = (s: string) => s.replace(/\*\*|`/g, '')
export const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0)
