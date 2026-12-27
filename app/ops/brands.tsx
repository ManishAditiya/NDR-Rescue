'use client'
import { useEffect, useState } from 'react'
import { api } from './console'

const ACTIONS: [string, string][] = [['reattempt', 'Re-attempts'], ['address', 'Address changes'], ['prepaid', 'Online payment'], ['rto', 'Returns']]

export default function Brands({ languages }: { languages: Record<string, string> }) {
  const [rows, setRows] = useState<any[] | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => { api('/api/ops/brands').then(setRows).catch((e) => setNote(e.message)) }, [])
  async function save(brand: string, config: any) {
    setRows((r) => r!.map((x) => (x.brand === brand ? { brand, config } : x)))
    try { const saved = await api('/api/ops/brands', { method: 'PUT', body: JSON.stringify({ brand, config }) }); setRows((r) => r!.map((x) => (x.brand === brand ? saved : x))); setNote(`Saved ${brand}`) } catch (e) { setNote((e as Error).message) }
  }
  return (
    <main className="panel"><div className="inner"><section>
      <div className="title" style={{ marginBottom: 24 }}><div><h1>What the agent may do for each brand</h1>
      <p className="muted">Changes apply to the next message. When an action is off, the agent does not offer it and passes the request to the desk. </p></div><span className="muted" role="status">{note}</span></div>
      {!rows ? <p>Loading…</p> : !rows.length ? <p className="muted">Brands appear here once the feed has synced.</p> : (
        <div className="scroll"><table className="brands">
          <thead><tr><th>Brand</th><th>Tone</th><th>Languages</th><th>Agent may handle</th></tr></thead>
          <tbody>{rows.map(({ brand, config: c }) => (
            <tr key={brand}>
              <td>{brand}</td>
              <td><div className="seg" role="group" aria-label={`Tone for ${brand}`}>{['friendly', 'formal'].map((t) => <button key={t} aria-pressed={c.tone === t} onClick={() => c.tone !== t && save(brand, { ...c, tone: t })}>{t === 'formal' ? 'Formal' : 'Friendly'}</button>)}</div></td>
              <td><div className="checks">{Object.entries(languages).map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={c.languages.includes(k)} disabled={c.languages.length === 1 && c.languages[0] === k} onChange={(e) => save(brand, { ...c, languages: e.target.checked ? [...c.languages, k] : c.languages.filter((x: string) => x !== k) })} /> {l}</label>)}</div></td>
              <td><div className="checks">{ACTIONS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={c.allow[k]} onChange={(e) => save(brand, { ...c, allow: { ...c.allow, [k]: e.target.checked } })} /> {l}</label>)}</div></td>
            </tr>))}</tbody>
        </table></div>)}
    </section></div></main>
  )
}
