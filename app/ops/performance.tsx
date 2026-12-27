'use client'
import { duration } from './console'

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const SOURCES = [['', 'All'], ['live', 'Live'], ['demo', 'Test chats'], ['eval', 'Grader']]

export default function Performance({ stats, source, onSource, reasons, outcomes }: { stats: any; source: string; onSource: (v: string) => void; reasons: Record<string, string>; outcomes: Record<string, [string, string]> }) {
  if (!stats) return <div className="nothing"><p>Loading…</p></div>
  const max = Math.max(1, ...stats.byOutcome.map((o: any) => o.n))
  const steps: [string, number][] = [['Contacted', stats.contacted], ['Replied', stats.replied], ['Resolved', stats.resolved], ['Rescued', stats.rescued]]
  const share = (n: number) => (stats.contacted ? (100 * n) / stats.contacted : 0)
  return (
    <main className="panel"><div className="inner">
      <div className="title">
        <div><h1>{stats.contacted ? `${stats.rescued} of ${stats.contacted} failed deliveries rescued` : 'No customers contacted yet'}</h1>
          <p className="muted">Rescued means a fix is in the TMS: a new slot, a new address or online payment. The sandbox does not report the final delivery.</p></div>
        <div className="seg" role="group" aria-label="Traffic">{SOURCES.map(([k, l]) => <button key={k} aria-pressed={source === k} onClick={() => onSource(k)}>{l}</button>)}</div>
      </div>

      <section className="funnel" aria-label="From contacted to rescued">
        {steps.map(([l, n]) => <div className="col" key={l} title={`${n} ${l.toLowerCase()}`}><div className="tube"><i style={{ height: `${share(n)}%` }} /></div><div><b>{n}</b><span>{l}{l !== 'Contacted' && `, ${share(n).toFixed(0)}%`}</span></div></div>)}
      </section>

      <section className="targets" aria-label="Targets">
        <div><b>{stats.within_30} of {stats.fresh}</b><span className="muted">fresh failures reached within 30 minutes</span></div>
        <div><b>{duration(stats.median_resolve_s)}</b><span className="muted">median time to resolve, target under 2 hours. Test chats settle in seconds, so judge this on live traffic</span></div>
        <div><b>{stats.costPerRescueInr == null ? '–' : inr(stats.costPerRescueInr)}</b><span className="muted">per rescue, target under ₹10</span></div>
      </section>

      <div className="halves">
        <section><h2>Rescue rate by failure reason</h2>
          {!stats.byReason.length ? <p className="muted">No chats yet.</p> : <div className="bars">
            {stats.byReason.map((r: any) => { const p = r.contacted ? (100 * r.rescued) / r.contacted : 0; return (
              <div key={r.reason_code} title={`${r.rescued} of ${r.contacted} rescued`}><div className="line"><span>{reasons[r.reason_code] ?? r.reason_code}</span><span className="num"><strong>{p.toFixed(0)}%</strong> <span className="muted">{r.rescued} of {r.contacted}</span></span></div>
                <div className="track"><div className="fill" style={{ width: `${p}%` }} /></div></div>) })}
          </div>}
        </section>
        <section><h2>How chats ended</h2>
          {!stats.byOutcome.length ? <p className="muted">No outcomes yet.</p> : <div className="bars">
            {stats.byOutcome.map((o: any) => <div key={o.outcome} title={`${o.n} chats`}><div className="line"><span>{outcomes[o.outcome]?.[0] ?? o.outcome}</span><strong className="num">{o.n}</strong></div><div className="track" style={{ background: 'none' }}><div className="fill" style={{ width: `${(100 * o.n) / max}%` }} /></div></div>)}
          </div>}
        </section>
      </div>

      <section><h2>What a rescue costs</h2>
        <table className="money"><tbody>
          <tr><td>Messaging</td><td className="muted">{stats.contacted} chats at {inr(stats.assumptions.waCostInr)}</td><td>{inr(stats.contacted * stats.assumptions.waCostInr)}</td></tr>
          <tr><td>AI model</td><td className="muted">{stats.llm ? `${stats.llm_calls} calls to ${stats.llm}` : 'Off, the rules handle every message'}</td><td>{inr(stats.llm_usd * stats.assumptions.usdInr)}</td></tr>
          <tr className="sum"><td>Per rescued shipment</td><td className="muted">{stats.rescued} rescued</td><td>{stats.costPerRescueInr == null ? '–' : inr(stats.costPerRescueInr)}</td></tr>
          <tr><td>Return freight at stake</td><td className="muted">{stats.rescued} at {inr(stats.assumptions.rtoCostInr)}, if every rescue is delivered</td><td>{inr(stats.freightSavedInr)}</td></tr>
        </tbody></table>
        <p className="small muted" style={{ marginTop: 10 }}>Unit prices are assumptions set in the environment. Desk time and hosting are not included.</p>
      </section>
    </div></main>
  )
}
