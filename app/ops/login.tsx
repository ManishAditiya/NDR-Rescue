'use client'
import { useState } from 'react'
import { Barcode, Logo } from '../marks'

export default function Login({ configured }: { configured: boolean }) {
  const [error, setError] = useState(configured ? '' : 'The console is locked. Set OPS_PASSWORD on this deployment.')
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true); setError('')
    const password = new FormData(e.currentTarget).get('password')
    const res = await fetch('/api/ops/login', { method: 'POST', body: JSON.stringify({ password }) }).catch(() => null)
    if (res?.ok) location.reload()
    else { setError((await res?.json().catch(() => null))?.error ?? 'Could not reach the server'); setBusy(false) }
  }
  return (
    <main className="front">
      <section className="say"><form onSubmit={submit}>
        <span className="mark"><Logo /> NDR Rescue</span>
        <h1>Ops console</h1>
        <label htmlFor="password">Password</label>
        <input className="field" id="password" name="password" type="password" autoComplete="current-password" required autoFocus />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy || !configured}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form></section>
      <section className="show" aria-hidden><div className="label"><div className="code"><Barcode value="OPS-DESK" /></div><div><small>For</small><b>Dellivery support desk</b></div><div className="done"><small>Handle with care</small><b>Customer details inside</b></div></div></section>
    </main>
  )
}
