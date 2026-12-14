// Reads a typed task into one Amazon bid adjustment term. Plain code, no model. It is strict on purpose: anything it
// can't read for sure (a negation, two amounts, a segment it can't find) comes back as a question, never a guess.
//
// "raise phones 10% on online video prospecting" splits at the last " on ": what comes before names the segments and
// the amount, what comes after names the line item. Every segment named becomes part of the term, so "Tablet and
// MacOS" is an intersection (which never runs alone), not Tablet with MacOS dropped.
import { AGENCIES, ACCOUNTS, TRUTH, currentValue, lineItem, type AgencyId, type Term } from './checks'

export type Parsed =
  | { ok: true; agency: AgencyId; li: string; label: string; term: Term; from: number; to: number; notes: string[] }
  | { ok: false; why: string }

type Entry = { li: string; dim: string; value: string; label: string; keys: string[]; spend: number }

const SYNONYMS: Record<string, string[]> = {
  Phone: ['phone', 'phones', 'mobile'], PC: ['desktop', 'desktops', 'laptop', 'laptops', 'pc'], Tablet: ['tablet', 'tablets', 'ipad'],
  TV: ['connected tv', 'ctv'], SetTopBox: ['streaming media player', 'set top box', 'set-top box'],
  ConnectedDevice: ['other connected device'], ABOVE: ['above the fold'], BELOW: ['below the fold'],
}
const LI_WORDS: [RegExp, string][] = [
  [/retarget/i, 'DSP-102'], [/third[- ]party apps|\bapps?\b/i, 'STV-302'], [/prime video|streaming tv|\bstv\b/i, 'STV-301'],
  [/gift/i, 'OLV-202'], [/video|\bolv\b/i, 'OLV-201'], [/display|prospecting/i, 'DSP-101'],
]
const UP = /\b(bid up|raise|increase|push|boost|bump|grow|lean into|up|higher|more)\b/i
const DOWN = /\b(bid down|cut|lower|reduce|decrease|trim|drop|pull back|down|less|soften)\b/i
const NEGATION = /\b(not|don'?t|never|no|except|exclude|excludes|excluding|besides|other than|without|unless|instead of)\b/i
const LI_ID = /\b([AB])-(DSP|OLV|STV)-\d{3}\b/i

const short = (label: string) => label.replace(/\s*\((audience|app) id [^)]*\)/, '')
const clean = (s: string) => short(s).toLowerCase().replace(/^(in-market|lifestyle|past purchasers): /, '').trim()
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const wordRe = (key: string) => new RegExp(`(^|[^a-z0-9])${esc(key)}(?=$|[^a-z0-9])`, 'i')

function lexicon(a: AgencyId): Entry[] {
  const out: Entry[] = []
  for (const [li, dims] of Object.entries(TRUTH[a])) {
    if (typeof dims !== 'object' || !LI_ID.test(li)) continue
    for (const [dim, rows] of Object.entries(dims)) {
      const report = Object.values(ACCOUNTS[a].reports[li] ?? {}).find((lever) => dim in lever)?.[dim] ?? []
      rows.forEach((r, i) => {
        if (r.value === null) return
        const keys = [clean(r.label), r.value.toLowerCase(), ...(SYNONYMS[r.value] ?? [])]
        if (dim === 'appId') keys.push(r.value.split('.').pop()!)
        out.push({ li, dim, value: r.value, label: short(r.label), keys: [...new Set(keys)].filter((k) => k.length > 1), spend: report[i]?.spend ?? 0 })
      })
    }
  }
  return out
}
const LEX = { A: lexicon('A'), B: lexicon('B') }

// Finds every segment named in the text, longest name first, each stretch of text used once.
function findSubjects(text: string, entries: Entry[]) {
  let rest = ` ${text.toLowerCase()} `
  const found: { key: string; hits: Entry[] }[] = []
  const keys = [...new Set(entries.flatMap((e) => e.keys))].sort((x, y) => y.length - x.length)
  for (const k of keys) {
    const re = wordRe(k)
    if (!re.test(rest)) continue
    rest = rest.replace(re, '$1 ')
    found.push({ key: k, hits: entries.filter((e) => e.keys.includes(k)) })
  }
  return found
}

// One amount: "20%", ".5%", "to 1.2" or "x1.2". Slot sizes, ids and line item numbers are not amounts. Any other number,
// or a minus sign, means the amount is unclear, and the parser asks instead of using a default.
function amount(text: string): { pct?: number; abs?: number; error?: string } {
  const t = text.replace(LI_ID, ' ').replace(/\b\d+x\d+\b/gi, ' ').replace(/\b\d{6,}\b/g, ' ')
  if (/(^|[^a-z0-9])-\s*\.?\d/i.test(t)) return { error: 'Give the amount without a minus sign, and say "cut" to lower a bid.' }
  const pcts = [...t.matchAll(/(^|[^\d.])((?:\d+(?:\.\d+)?|\.\d+))\s*%/g)].map((m) => ({ v: Number(m[2]), to: /\bto\s*$/i.test(t.slice(0, m.index! + m[1].length)) }))
  const abss = [...t.matchAll(/(?:\bto\s+|[x×]\s*)((?:\d+(?:\.\d+)?|\.\d+))(?![\d.]*\s*%)(?![\d.])/gi)].map((m) => Number(m[1]))
  if (pcts.some((p) => p.to)) return { error: 'Say "to 1.2" for a new bid value, or "20%" for a change.' }
  if (pcts.length + abss.length > 1) return { error: 'I found more than one amount. Give one: "20%" or "to 1.2".' }
  const numbers = [...t.matchAll(/\d+(?:\.\d+)?|\.\d+/g)].length
  if (numbers > pcts.length + abss.length) return { error: 'I couldn\'t read the amount. Give "20%" or "to 1.2".' }
  if (pcts.length) return { pct: pcts[0].v }
  if (abss.length) return { abs: abss[0] }
  return {}
}

export function parseTask(text: string, agency: AgencyId): Parsed {
  const t = text.trim().replace(/[\u2018\u2019\u02bc]/g, "'")
  if (t.length < 3) return { ok: false, why: 'Type a change, for example "bid up RetroFlix 20%".' }
  if (NEGATION.test(t)) return { ok: false, why: 'I can\'t read "not", "except" or "without" yet. Name the segments to change and one direction.' }
  const idm = t.match(LI_ID)
  const a: AgencyId = idm ? (idm[1].toUpperCase() as AgencyId) : agency
  const cut = t.toLowerCase().lastIndexOf(' on ')
  const subject = cut > 0 ? t.slice(0, cut) : t
  const locator = cut > 0 ? t.slice(cut + 4) : ''
  let li: string | null = idm ? idm[0].toUpperCase() : null
  if (li && !lineItem(a, li)) return { ok: false, why: `There is no line item ${li} in this account.` }
  if (!li) {
    const w = LI_WORDS.find(([re]) => re.test(locator || subject))
    if (w && lineItem(a, `${a}-${w[1]}`)) li = `${a}-${w[1]}`
  }
  const pool = LEX[a].filter((e) => !li || e.li === li)
  const subjects = findSubjects(subject, pool)
  // "Tablet and MacOS": every part joined by "and", "plus" or a comma has to name a segment, or nothing goes through.
  const parts = subject.split(/\s*(?:,|&|\band\b|\bplus\b)\s*/i).filter((x) => x.trim())
  const keys = [...new Set(pool.flatMap((e) => e.keys))]
  const missing = parts.filter((part) => !keys.some((k) => wordRe(k).test(part)))
  if (subjects.length && missing.length) return { ok: false, why: `I couldn't find "${missing[0].trim()}" in ${li ?? 'this account'}'s reports. Change one segment at a time, or name a line item that reports both.` }
  if (!subjects.length) {
    const rules = AGENCIES[a].rules
    if (li && rules.protected_line_items.includes(li)) return { ok: false, why: `${li} is protected: ${rules.protected_note} Name a segment on it to watch code block the change.` }
    const names = [...new Set(pool.map((e) => e.label))].slice(0, 6).join(', ')
    return { ok: false, why: `I couldn't find a segment from ${li ?? 'this account'}'s reports in that. Some it has: ${names}.` }
  }
  // The line item: the one named, else the one where every named segment exists, with the most spend on them.
  const notes: string[] = []
  if (!li) {
    const lis = [...new Set(pool.map((e) => e.li))].filter((x) => subjects.every((s) => s.hits.some((e) => e.li === x)))
    if (!lis.length) return { ok: false, why: 'Those segments are never on the same line item. Name one line item.' }
    const spendOn = (x: string) => subjects.reduce((s, sub) => s + (sub.hits.find((e) => e.li === x)?.spend ?? 0), 0)
    lis.sort((x, y) => spendOn(y) - spendOn(x))
    li = lis[0]
    if (lis.length > 1) notes.push(`That runs on ${lis.length} line items; I picked ${li}, where it has the most spend. Name a line item to choose.`)
  }
  const chosen = subjects.map((s) => s.hits.find((e) => e.li === li)!)
  const term: Term = {}
  for (const e of chosen) term[e.dim] = [...new Set([...((term[e.dim] as string[]) ?? []), e.value])]
  if (Object.keys(term).length > 1) notes.push('Two levers in one term. No report measures the pair, so it never runs alone.')

  const up = UP.test(subject), down = DOWN.test(subject)
  const label = chosen.map((e) => e.label).join(' and ')
  if (up === down) return { ok: false, why: `Say which way: "bid up ${label}" or "cut ${label}".` }
  const amt = amount(t)
  if (amt.error) return { ok: false, why: amt.error }
  term.bidAdjustment = 1
  const from = currentValue(a, li, term)
  let to: number
  if (amt.abs !== undefined) to = amt.abs
  else if (amt.pct !== undefined) to = from * (1 + (up ? 1 : -1) * amt.pct / 100)
  else return { ok: false, why: `How much? Add "20%" or "to 1.2" after ${label}.` }
  to = Math.round(to * 100) / 100
  if (to === from) return { ok: false, why: `That leaves ${label} at ${from}. Give a change.` }
  if ((to > from) !== up) return { ok: false, why: `${to} is ${to > from ? 'above' : 'below'} the live ${from}, but you said ${up ? 'up' : 'down'}.` }
  term.bidAdjustment = to
  return { ok: true, agency: a, li, label, term, from, to, notes }
}
