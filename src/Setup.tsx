import { useState } from 'react'
import { accounts, agencies, schema, int, usd } from './data'

const LEVER_NAMES: Record<string, string> = {
  audience: 'Audience', device_os: 'Device and OS', location: 'Location', domain_app: 'Domain or app', creative_size: 'Creative size', fold: 'Above or below the fold',
}

export function Setup() {
  const [ag, setAg] = useState<'A' | 'B'>('A')
  const acc = accounts[ag]
  const agency = agencies[ag]
  const [li, setLi] = useState(acc.line_items[0].id)
  const item = acc.line_items.find((x) => x.id === li) ?? acc.line_items[0]
  const levers = item.levers_reported
  const [lever, setLever] = useState('audience')
  const lv = levers.includes(lever) ? lever : levers[0]
  const rep = acc.reports[item.id][lv]
  const r = agency.rules

  const pickAgency = (a: 'A' | 'B') => { setAg(a); setLi(accounts[a].line_items[0].id) }

  return (
    <div className="setup">
      <div className="owns">
        <div><span className="mono small">Model</span><p>Reads the account, the rules and the memory through tools, and proposes bid adjustment terms with a rationale.</p></div>
        <div><span className="mono small">Code</span><p>Checks the shape against Amazon's schema, the agency's limits and memory, then scores risk and places each change on the dial.</p></div>
        <div><span className="mono small">Held-out window</span><p>Two simulated weeks the agent never saw. Scores whether each change would have moved spend toward better ROAS.</p></div>
        <div><span className="mono small">Person</span><p>Sees whatever the dial queues. Nothing in this demo is applied anywhere.</p></div>
      </div>

      <div className="seg big" role="group" aria-label="Agency">
        <button className={ag === 'A' ? 'on' : ''} onClick={() => pickAgency('A')}>Agency A · {accounts.A.advertiser.name}</button>
        <button className={ag === 'B' ? 'on' : ''} onClick={() => pickAgency('B')}>Agency B · {accounts.B.advertiser.name}</button>
      </div>
      <p className="prose">{acc.advertiser.name} (made up): {acc.advertiser.category.toLowerCase()}. 28 observed days, {acc.window.start} to {acc.window.end}. Simulated performance.</p>

      <table className="tbl items">
        <thead><tr><th>Line item</th><th>Channel</th><th>Spend, 28 days</th><th>ROAS</th><th>Live bid adjustment terms</th></tr></thead>
        <tbody>
          {acc.line_items.map((x) => (
            <tr key={x.id} className={x.id === item.id ? 'sel' : ''}>
              <td data-l="Line item"><span><button className="linkish mono" onClick={() => setLi(x.id)}>{x.id}</button> {x.name}{r.protected_line_items.includes(x.id) ? <span className="tag prot">protected</span> : null}</span></td>
              <td data-l="Channel">{x.channel}</td>
              <td data-l="Spend">{usd(x.spend_28d, 0)}</td>
              <td data-l="ROAS">{x.roas_28d.toFixed(2)}</td>
              <td data-l="Live terms" className="mono small">{x.live_rule.ruleExpression.terms.length ? x.live_rule.ruleExpression.terms.map((t) => JSON.stringify(t)).join(' ') : 'none'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="report">
        <div className="report-head">
          <span className="mono small">{item.id} by</span>
          <div className="seg" role="group" aria-label="Lever">
            {levers.map((l) => <button key={l} className={l === lv ? 'on' : ''} onClick={() => setLever(l)}>{LEVER_NAMES[l]}</button>)}
          </div>
        </div>
        {Object.entries(rep).map(([dim, rows]) => {
          const max = Math.max(...rows.map((x) => x.roas || 0))
          return (
            <table key={dim} className="tbl lever">
              <caption className="mono small">Amazon dimension: {dim}</caption>
              <thead><tr><th>Report label</th><th>Impressions</th><th>Conversions</th><th>ROAS</th></tr></thead>
              <tbody>{rows.map((x) => (
                <tr key={x.label} className={x.impressions < r.min_impressions ? 'thin' : ''}>
                  <td data-l="Label">{x.label}</td>
                  <td data-l="Impressions">{int(x.impressions)}</td>
                  <td data-l="Conversions">{x.conversions}</td>
                  <td data-l="ROAS"><span className="bar" style={{ width: `${(100 * (x.roas || 0)) / max}%` }} /><span className="num">{x.roas.toFixed(2)}</span></td>
                </tr>
              ))}</tbody>
            </table>
          )
        })}
        <p className="fine">Faded rows have fewer than {int(r.min_impressions)} impressions, the agency's minimum. The agent sees report labels like "Mobile phone" and has to write Amazon's value (<code>Phone</code>) itself.</p>
      </div>

      <div className="two">
        <div>
          <h3>{agency.name}'s written rules</h3>
          <dl className="rules">
            <dt>Bid adjustment range</dt><dd>{r.bid_adjustment_min} to {r.bid_adjustment_max}</dd>
            <dt>Largest move in a day</dt><dd>{r.max_change_per_day}</dd>
            <dt>Protected line item</dt><dd><span className="mono">{r.protected_line_items.join(', ')}</span>. {r.protected_note}</dd>
            <dt>Never touches</dt><dd>{r.never_touch_levers.join(', ')}. {r.never_touch_note}</dd>
            <dt>Minimum data</dt><dd>{int(r.min_impressions)} impressions in 28 days</dd>
            <dt>Proposals per task</dt><dd>at most {r.max_proposals_per_task}</dd>
          </dl>
        </div>
        <div>
          <h3>The buyer's memory</h3>
          <ul className="memory">
            {agency.memory.map((m) => (
              <li key={m.id} className={m.decision}>
                <span className="mono small">{m.id} · {m.date} · {m.decision} · {m.dimension} {m.value} {m.direction} on {m.line_item}</span>
                <span>"{m.buyer_note}"</span>
              </li>
            ))}
          </ul>
          <p className="fine">The memory check blocks a lever and direction the buyer rejected twice on the same kind of line item. One rejection is left to the agent's judgement.</p>
        </div>
      </div>

      <h3>Gigi's six levers in Amazon's terms</h3>
      <table className="tbl map">
        <thead><tr><th>Lever</th><th>Amazon bid adjustment dimensions</th></tr></thead>
        <tbody>{Object.entries(schema.gigi_levers_to_dimensions).map(([k, v]) => (
          <tr key={k}><td data-l="Lever">{k}</td><td data-l="Dimensions"><span><span className="mono">{v.dimensions.join(', ')}</span>{v.single ? '' : <span className="fine"> · no single dimension. {'note' in v ? v.note : ''}</span>}</span></td></tr>
        ))}</tbody>
      </table>
      <p className="fine">From Amazon's public bid adjustment docs, checked {schema.checked}. Strict values: {Object.entries(schema.strict_enumerations).map(([d, v]) => `${d} (${v.join(', ')})`).join('; ')}.</p>
    </div>
  )
}
