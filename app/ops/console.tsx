'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Barcode, Icon, Logo } from '../marks'
import Brands from './brands'
import Performance from './performance'

const REASON: Record<string, string> = { CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address issue', FUTURE_DELIVERY_REQUESTED: 'Asked for later', CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready' }
const LANG: Record<string, string> = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil' }
const SOURCE: Record<string, string> = { live: 'Live', demo: 'Test chat', eval: 'Grader' }
const OUTCOME: Record<string, [string, string]> = {
  reattempt: ['Re-attempt booked', 'good'], address_update: ['Address fixed', 'good'], prepaid: ['Paying online', 'good'], rto: ['Return confirmed', 'bad'],
  opt_out: ['Opted out', ''], close_politely: ['Closed politely', ''], resolved_elsewhere: ['Handled elsewhere', ''],
}
const STATUS: Record<string, [string, string]> = { open: ['Waiting for customer', 'info'], needs_ops: ['Needs a person', 'warn'], human: ['With you', 'warn'], resolved: ['Resolved', 'good'], closed: ['Closed', ''] }
const words = (s: string) => { const t = s.replaceAll('_', ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1) }
const EVENT: Record<string, string> = { NDR_RECEIVED: 'Delivery failed', HANDED_TO_OPS: 'Handed to the desk', RTO_CONFIRMED: 'Return confirmed', REATTEMPT_SCHEDULED: 'Re-attempt booked', WRITEBACK_PENDING: 'TMS write pending', TMS_REJECTED: 'TMS rejected the write', SWITCHED_TO_PREPAID: 'Switched to online payment', PINCODE_REJECTED: 'Pincode not served' }

const QUEUES: [string, string, string[]][] = [['', 'All', []], ['desk', 'Needs you', ['needs_ops', 'human']], ['open', 'Waiting', ['open']], ['done', 'Done', ['resolved', 'closed']]]
const TONE: Record<string, string> = { REATTEMPT_SCHEDULED: 'good', ADDRESS_UPDATED: 'good', SWITCHED_TO_PREPAID: 'good', RTO_CONFIRMED: 'bad', TMS_REJECTED: 'bad', NDR_RECEIVED: 'bad', HANDED_TO_OPS: 'warn', WRITEBACK_PENDING: 'warn' }
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()
const detailText = (t: string) => (/^[a-z_]+$/.test(t) ? words(t) : t.replace(/^[A-Z_]+(?=: )/, (m) => REASON[m] ?? m).replace(/^(\d{4}-\d\d-\d\d)(?= )/, (x) => day(x)))
const day = (x: string) => new Date(x).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

const time = (d: string) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const when = (d: string) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
const ago = (d: string) => { const m = (Date.now() - +new Date(d)) / 60_000; return m < 1 ? 'now' : m < 60 ? `${Math.floor(m)} min` : m < 720 ? `${Math.floor(m / 60)} h` : when(d) }
export const duration = (s: number | null) => (s == null ? '–' : s < 60 ? 'under 1 min' : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`)
const Pill = ({ of, box }: { of?: [string, string]; box?: boolean }) => (of ? <span className={`pill ${of[1]} ${box ? 'box' : ''}`}>{of[0]}</span> : null)
const state = (r: { status: string; outcome: string | null }) => ((r.status === 'resolved' || r.status === 'closed') && r.outcome ? OUTCOME[r.outcome] : STATUS[r.status])

export async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, init)
  if (res.status === 401) { location.reload(); throw new Error('Signed out') }
  const body = await res.json().catch(() => ({ error: 'The server did not answer properly' }))
  if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`)
  return body
}
const post = (path: string, body: unknown = {}) => api(path, { method: 'POST', body: JSON.stringify(body) })

type Filters = Record<string, string>

export default function Console() {
  const [tab, setTab] = useState<'chats' | 'performance' | 'brands'>('chats')
  const [filters, setFilters] = useState<Filters>({})
  const [page, setPage] = useState(1)
  const [list, setList] = useState<any>(null)
  const [stats, setStats] = useState<any>(null)
  const [brands, setBrands] = useState<string[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<any>(null)
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState('')
  const [more, setMore] = useState(false)
  const chosen = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const current = useRef<string | null>(null)
  current.current = selected

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), page: String(page) })
      const [l, m] = await Promise.all([api(`/api/ops/conversations?${qs}`), api(`/api/ops/metrics?source=${filters.source ?? ''}`)])
      setList(l); setStats(m); setError('')
    } catch (e) { setError((e as Error).message) }
  }, [filters, page])
  const loadDetail = useCallback(async (id: string) => {
    try { const d = await api(`/api/ops/conversations/${id}`); if (current.current === id) setDetail(d) } catch (e) { setError((e as Error).message) }
  }, [])

  useEffect(() => { const t = setTimeout(load, 200); const i = setInterval(load, 4000); return () => { clearTimeout(t); clearInterval(i) } }, [load])
  useEffect(() => {
    setDetail(null)
    if (!selected) return
    loadDetail(selected)
    const i = setInterval(() => loadDetail(selected), 2500)
    return () => clearInterval(i)
  }, [selected, loadDetail])
  // On a wide screen, open with the first chat in view.
  useEffect(() => {
    if (chosen.current || !list?.rows.length) return
    chosen.current = true
    if (matchMedia('(min-width: 761px)').matches) setSelected(list.rows[0].id)
  }, [list])
  // An open console also drives the feed, so nothing waits for the next cron run.
  useEffect(() => {
    const run = () => { fetch('/api/ops/tick', { method: 'POST' }).catch(() => {}) }
    run(); const i = setInterval(run, 45_000); return () => clearInterval(i)
  }, [])
  useEffect(() => { api('/api/ops/brands').then((b) => setBrands(b.map((x: any) => x.brand))).catch(() => {}) }, [tab])

  const set = (k: string, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1) }
  async function act(body: any) {
    if (!selected) return
    try { await post(`/api/ops/conversations/${selected}`, body); setError('') } catch (e) { setError((e as Error).message) }
    await Promise.all([loadDetail(selected), load()])
  }
  async function newChat(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = Object.fromEntries(new FormData(e.currentTarget))
    dialog.current?.close(); setPlaying('Creating a test chat…')
    try { const r = await post('/api/ops/demo', form); setTab('chats'); setSelected(r.id); await load() } catch (e) { setError((e as Error).message) }
    setPlaying('')
  }
  async function play() {
    for (let i = 0; i < 10; i++) {
      setPlaying(`Simulating customer ${i + 1} of 10, within the TMS limit of 30 calls a minute…`)
      try { await post('/api/ops/demo', { play: true, index: i }) } catch (e) { setError((e as Error).message); break }
      load()
    }
    setPlaying('')
  }

  const select = (key: string, label: string, options: [string, string][]) => (
    <select className="field" aria-label={label} value={filters[key] ?? ''} onChange={(e) => set(key, e.target.value)}>
      <option value="">{filters[key] ? `Any ${label.toLowerCase()}` : label}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
  const pct = (v: number | null) => (v == null ? '–' : `${v.toFixed(0)}%`)

  const extra = ['reason', 'outcome', 'brand', 'language', 'source'].filter((k) => filters[k]).length
  const count = (of: string[]) => (list ? (of.length ? of.reduce((n, k) => n + (list.counts[k] ?? 0), 0) : Object.values(list.counts as Record<string, number>).reduce((n, x) => n + x, 0)) : '')

  return (
    <div className="ops">
      <header className="tape">
        <a className="brand" href="/" aria-label="NDR Rescue home"><Logo size={30} /><span className="t">NDR Rescue</span></a>
        <nav className="strung" role="tablist" aria-label="Console">
          {(['chats', 'performance', 'brands'] as const).map((t) => (
            <button key={t} className="tag" aria-selected={tab === t} aria-label={words(t)} role="tab" onClick={() => setTab(t)}><span>{words(t)}</span>
              {t === 'chats' && stats?.waiting_for_ops > 0 && <b title="Waiting for a person">{stats.waiting_for_ops}</b>}</button>))}
        </nav>
        <p className={`sync ${stats?.pendingWritebacks ? 'busy' : ''}`}>{stats?.pendingWritebacks > 0 ? `${stats.pendingWritebacks} TMS writes pending` : stats?.lastTick ? `TMS synced at ${time(stats.lastTick.at)}` : 'Connecting to the TMS'}</p>
        <div className="acts">
          <button className="btn" onClick={play} disabled={!!playing}>Simulate 10</button>
          <button className="btn primary" onClick={() => dialog.current?.showModal()} disabled={!!playing}><Icon name="plus" size={16} />New test chat</button>
        </div>
      </header>

      <div className={`stage ${tab}`}>
        {tab === 'chats' && <section className="strip" aria-label="Metrics">
            <Stat label="contacted" value={stats?.contacted} />
            <Stat label="reached in 30 min" value={stats && `${stats.within_30} of ${stats.fresh}`} title="Of failures under a day old when they arrived. Target: every one" />
            <Stat label="replied" value={stats && pct(stats.contacted ? (100 * stats.replied) / stats.contacted : null)} />
            <Stat label="rescued" value={stats && pct(stats.rescuedPct)} title={stats ? `${stats.rescued} shipments` : ''} />
            <Stat label="to resolve" value={stats && duration(stats.median_resolve_s)} title="Median. Target: under 2 hours" />
            <Stat label="per rescue" value={stats && (stats.costPerRescueInr == null ? '–' : `₹${stats.costPerRescueInr.toFixed(2)}`)} title="Target: under ₹10" />
            <Stat label="with the desk" value={stats?.with_ops} alert={stats?.waiting_for_ops > 0} />
          </section>}

        {tab === 'performance' ? <Performance stats={stats} source={filters.source ?? ''} onSource={(v) => set('source', v)} reasons={REASON} outcomes={OUTCOME} />
          : tab === 'brands' ? <Brands languages={LANG} /> : (
          <main className={`work ${selected ? '' : 'empty'}`}>
            <div className="list">
              <div className="find">
                <div className="search">
                  <label><Icon name="search" size={16} /><input className="field" type="search" placeholder="Customer or AWB" aria-label="Search customer or AWB" value={filters.q ?? ''} onChange={(e) => set('q', e.target.value)} /></label>
                  <button className="btn" aria-expanded={more} onClick={() => setMore(!more)}><Icon name="filter" size={16} />{extra ? `Filters (${extra})` : 'Filters'}</button>
                </div>
                {more && <div className="more">
                  {select('reason', 'Reason', Object.entries(REASON))}
                  {select('outcome', 'Outcome', Object.entries(OUTCOME).map(([k, v]) => [k, v[0]]))}
                  {select('brand', 'Brand', brands.map((b) => [b, b]))}
                  {select('language', 'Language', Object.entries(LANG))}
                  {select('source', 'Source', Object.entries(SOURCE))}
                  {extra > 0 && <button className="btn ghost" onClick={() => { setFilters((f) => ({ q: f.q ?? '', status: f.status ?? '' })); setPage(1) }}>Clear filters</button>}
                </div>}
              </div>
              <div className="queues">{QUEUES.map(([k, l, of]) => <button key={l} aria-pressed={(filters.status ?? '') === k} onClick={() => set('status', k)}>{l}<span>{count(of)}</span></button>)}</div>
              <div className="rows">
                {list?.rows.length === 0 && <div className="nothing"><strong>{filters.status === 'desk' ? 'Nobody is waiting for you' : 'No chats match'}</strong><p>{filters.status === 'desk' ? 'Chats the agent cannot settle appear here.' : 'Clear a filter, or start a test chat.'}</p></div>}
                {list?.rows.map((r: any) => (
                  <button key={r.id} className="item" aria-current={r.id === selected} onClick={() => setSelected(r.id)}>
                    <span className="avatar">{initials(r.customer)}</span>
                    <span>
                      <span className="top"><strong>{r.customer}</strong><span className="small muted">{ago(r.updated_at)}</span></span>
                      <span className="last">{(r.last_message ?? 'Not contacted').replace(/\s+/g, ' ')}</span>
                      <span className="tags"><Pill of={state(r)} /><span>{r.status === 'needs_ops' && r.handoff_reason ? words(r.handoff_reason) : `${r.brand}${r.source !== 'live' ? `, ${SOURCE[r.source].toLowerCase()}` : ''}`}</span></span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="pager small">
                <span className="muted">{list ? `${list.total} ${list.total === 1 ? 'chat' : 'chats'}` : 'Loading…'}</span>
                {list?.pages > 1 && <span className="row"><button className="btn icon" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><Icon name="back" size={16} /></button><span className="num">{page} of {list.pages}</span><button className="btn icon" aria-label="Next page" style={{ transform: 'scaleX(-1)' }} disabled={page >= list.pages} onClick={() => setPage(page + 1)}><Icon name="back" size={16} /></button></span>}
              </div>
            </div>
            {!selected ? <div className="nothing"><strong>Pick a chat</strong><p>You can read it, follow the shipment, or take over.</p></div>
              : !detail ? <div className="nothing"><p>Loading…</p></div> : <Chat key={detail.id} d={detail} act={act} onBack={() => setSelected(null)} />}
          </main>
        )}
      </div>

      {(playing || error) && <div className="toast" role={error ? 'alert' : 'status'}>{error || playing}{error && <button onClick={() => setError('')}>Dismiss</button>}</div>}

      <dialog ref={dialog} aria-labelledby="new-chat">
        <form onSubmit={newChat}>
          <div><h2 id="new-chat">New test chat</h2>
          <p className="muted">Creates a fresh failed delivery in the TMS sandbox and messages the customer.</p></div>
          <label>What went wrong<select className="field" name="reason_code">{Object.entries(REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Customer language<select className="field" name="language">{Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Customer name<input className="field" name="customer_name" defaultValue="Priya Nair" required maxLength={60} /></label>
          <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={() => dialog.current?.close()}>Cancel</button><button className="btn primary">Create chat</button></div>
        </form>
      </dialog>
    </div>
  )
}

function Stat({ label, value, title, alert }: { label: string; value: React.ReactNode; title?: string; alert?: boolean }) {
  return <div className={`stat ${alert ? 'alert' : ''}`} title={title}><b>{value ?? '–'}</b><span>{label}</span></div>
}

function Chat({ d, act, onBack }: { d: any; act: (b: any) => Promise<void>; onBack: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [date, setDate] = useState('')
  const [slot, setSlot] = useState('evening')
  const [info, setInfo] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollTo({ top: end.current.scrollHeight }) }, [d.messages.length, d.timeline.length])
  const run = async (b: any) => { setBusy(true); await act(b); setBusy(false) }
  const mine = d.status === 'human'
  const out = d.outcome === 'opt_out'
  const days = [0, 1, 2, 3].map((n) => new Date(Date.now() + 5.5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10)).filter((x) => new Date(x).getUTCDay() !== 0)
  const picked = date || days[0]
  // What happened to the shipment sits between the messages that caused it.
  const thread = [...d.messages.map((m: any) => ({ at: +new Date(m.created_at), m })), ...d.timeline.filter((e: any) => e.type !== 'CUSTOMER_CONTACTED').map((e: any) => ({ at: e.type === 'NDR_RECEIVED' ? 0 : +new Date(e.at), e }))].sort((a, b) => a.at - b.at)
  return (
    <>
      <section className="talk" aria-label="Chat">
        <div className="head">
          <div className="who">
            <button className="btn ghost icon back" aria-label="Back to all chats" onClick={onBack}><Icon name="back" /></button>
            <span className="avatar">{initials(d.customer.name)}</span>
            <div><h2>{d.customer.name}</h2><Pill of={state(d)} /></div>
          </div>
          <div className="row">
            <a className="btn view" href={`/c/${d.id}`} target="_blank" rel="noreferrer">Customer view<Icon name="open" size={15} /></a>
            <button className="btn more-info" aria-expanded={info} onClick={() => setInfo(!info)}><Icon name="info" size={16} />Shipment</button>
          </div>
        </div>
        <div className="thread" ref={end}>
          {thread.map(({ m, e }: any) => m ? (
            <div key={`m${m.id}`} className={`msg ${m.role === 'customer' ? 'in' : 'out'} ${m.role === 'ops' ? 'desk' : ''}`}><p>{m.text}</p><span>{m.role === 'customer' ? d.customer.name.split(' ')[0] : m.role === 'ops' ? 'Desk' : 'Agent'}{m.channel === 'voice' && ', by voice'}, {time(m.created_at)}</span></div>
          ) : <div key={`e${e.id}`} className={`note ${TONE[e.type] ?? ''}`}><span><strong>{EVENT[e.type] ?? words(e.type)}</strong>{e.detail && ` ${detailText(e.detail)}`}</span></div>)}
        </div>
        <div className="foot">
          {out ? <p className="muted">{d.customer.name.split(' ')[0]} opted out. Nobody can message them again.</p>
            : mine ? <><form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { run({ action: 'reply', text }); setText('') } }}><input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder={`Reply to ${d.customer.name.split(' ')[0]}`} aria-label="Reply as the desk" maxLength={2000} autoFocus /><button className="btn primary" disabled={busy || !text.trim()}>Send</button></form>
              <button className="btn" disabled={busy} onClick={() => run({ action: 'handback' })}>Return to agent</button></>
            : <><p className="muted">{d.status === 'needs_ops' ? `${d.customer.name.split(' ')[0]} is waiting for a person.` : d.status === 'open' ? 'The agent is handling this chat.' : 'Settled. Take over if you need to follow up.'}</p><button className="btn primary" disabled={busy} onClick={() => run({ action: 'takeover', who: 'Ops desk' })}>Take over</button></>}
        </div>
      </section>
      <aside className={`side ${info ? 'open' : ''}`} aria-label="Shipment">
        <div className="label">
          <div className="code"><Barcode value={d.awb} /><button title="Copy the AWB" onClick={() => navigator.clipboard?.writeText(d.awb)}>{d.awb}</button></div>
          <div><small>{d.addressChanged ? 'Deliver to (new address)' : 'Deliver to'}</small><b>{d.customer.name}</b><br />{d.address.line1}, {d.address.city} {d.address.pincode}{d.address.landmark && ` (near ${d.address.landmark})`}<br /><span className="muted num">{d.customer.phone}</span></div>
          <div className="two"><div><small>{d.brand}</small><b>{d.items.map((i: any) => i.name).join(', ')}</b></div><div><small>Collect in cash</small><b className="num">₹{d.cod_amount}</b></div></div>
          <div><small>Attempt {d.attempt_no} failed, {when(d.attempted_at)}</small><b>{REASON[d.reason_code] ?? words(d.reason_code)}</b><br />{d.courier_remark}</div>
          {d.booked && <div className="done"><small>Next attempt</small><b>{day(d.booked.date)}, {d.booked.slot}</b></div>}
        </div>
        {!out && <section>
          <h3>{d.booked ? 'Change the re-attempt' : 'Book a re-attempt'}</h3>
          <div className="picks" role="group" aria-label="Day">{days.map((x) => <button key={x} aria-pressed={picked === x} onClick={() => setDate(x)}>{day(x)}</button>)}</div>
          <div className="picks" role="group" aria-label="Slot">{['morning', 'afternoon', 'evening'].map((s) => <button key={s} aria-pressed={slot === s} onClick={() => setSlot(s)}>{words(s)}</button>)}</div>
          <div className="stack">
            <button className="btn primary" disabled={busy} onClick={() => run({ action: 'reattempt', date: picked, slot })}>Book {day(picked)}, {slot}</button>
            <div className="pair"><button className="btn" disabled={busy} onClick={() => run({ action: 'call' })}><Icon name="phone" size={15} />Voice call</button>
              <button className="btn danger" disabled={busy || d.outcome === 'rto'} onClick={() => { if (confirm('Mark this shipment for return to the brand?')) run({ action: 'rto' }) }}>Confirm return</button></div>
            {d.status === 'open' && <button className="btn ghost" disabled={busy} title="Skips the waiting time, for demos" onClick={() => run({ action: 'follow_up' })}>{d.reminderSent ? 'Skip the wait: hand to desk' : 'Skip the wait: send reminder'}</button>}
          </div>
        </section>}
        <section><h3>Timeline</h3>
          <ol className="steps">{d.timeline.map((e: any) => <li key={e.id} className={`by-${e.actor}`}><div className="top"><strong>{EVENT[e.type] ?? words(e.type)}</strong><span>{when(e.at)}</span></div>{e.detail && <div className="muted">{detailText(e.detail)}</div>}</li>)}</ol></section>
        {d.writebacks.length > 0 && <section><h3>Sent to the TMS</h3>
          <ul className="writes">{d.writebacks.map((w: any) => <li key={w.idempotency_key}><span>{words(w.action)}</span><Pill of={w.status === 'done' ? ['Accepted', 'good'] : w.status === 'pending' ? ['Pending', 'warn'] : ['Rejected', 'bad']} />{w.error && <div className="muted">{w.error}</div>}</li>)}</ul></section>}
        <button className="btn more-info" onClick={() => setInfo(false)}><Icon name="close" size={15} />Close</button>
      </aside>
    </>
  )
}
