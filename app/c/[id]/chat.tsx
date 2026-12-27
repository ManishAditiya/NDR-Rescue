'use client'
import { Icon, Logo } from '../../marks'
import { useCallback, useEffect, useRef, useState } from 'react'

interface Msg { id: number; role: 'customer' | 'agent'; by: string; text: string; created_at: string }
const QUICK: Record<string, string[]> = {
  en: ['Tomorrow evening', 'Yes, correct', 'Pay online', 'Change address', 'Cancel order', 'STOP'], hi: ['कल शाम', 'हाँ, सही है', 'ऑनलाइन भुगतान', 'पता बदलना है', 'नहीं चाहिए', 'STOP'],
  hinglish: ['Kal shaam', 'Haan sahi hai', 'UPI se pay karunga', 'Address galat hai', 'Nahi chahiye', 'STOP'], ta: ['நாளை மாலை', 'ஆம், சரி', 'ஆன்லைனில் செலுத்துகிறேன்', 'முகவரி தவறு', 'வேண்டாம்', 'STOP'],
}
const VOICE: Record<string, string> = { en: 'en-IN', hi: 'hi-IN', hinglish: 'hi-IN', ta: 'ta-IN' }

export default function CustomerChat({ id }: { id: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [info, setInfo] = useState<any>(null)
  const [text, setText] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const [call, setCall] = useState<'none' | 'ringing' | 'live'>('none')
  const last = useRef(0)
  const box = useRef<HTMLDivElement>(null)
  const url = `/api/chat/${id}`

  const poll = useCallback(async () => {
    try {
      const res = await fetch(`${url}?after=${last.current}`)
      const body = await res.json()
      if (!res.ok) { setError(body.error); return }
      setInfo(body); setError('')
      if (body.messages.length) {
        last.current = Math.max(last.current, ...body.messages.map((m: Msg) => m.id))
        setMsgs((old) => { const seen = new Set(old.map((m) => m.id)); return [...old, ...body.messages.filter((m: Msg) => !seen.has(m.id))] })
      }
      setCall((c) => (c === 'live' ? c : body.call ? 'ringing' : 'none'))
    } catch { setError('You are offline. Trying again…') }
  }, [url])
  useEffect(() => { poll(); const i = setInterval(poll, 2000); return () => clearInterval(i) }, [poll])
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [msgs.length, waiting])

  const send = useCallback(async (value: string, channel = 'chat'): Promise<string[]> => {
    if (!value.trim()) return []
    setWaiting(true); setText('')
    try {
      const res = await fetch(url, { method: 'POST', body: JSON.stringify({ text: value, channel, client_id: crypto.randomUUID() }) })
      const body = await res.json()
      if (!res.ok) { setError(body.error); setText(value); return [] }
      await poll()
      return body.messages.map((m: Msg) => m.text)
    } catch { setError('Not sent. Check your connection and try again.'); setText(value); return [] } finally { setWaiting(false) }
  }, [url, poll])
  const signal = (type: string) => fetch(url, { method: 'POST', body: JSON.stringify({ type }) }).catch(() => {})

  return (
    <div className="room"><main className="phone">
      <header><div className="mark"><Logo size={40} /></div><div><strong>Dellivery</strong><p>{info ? `${info.brand} delivery · ${info.human ? 'support team' : 'assistant'}` : 'Loading…'}</p></div></header>
      <div className="bubbles" ref={box} aria-live="polite">
        {error && <p className="error" role="alert">{error}</p>}
        {msgs[0] && <p className="day">{new Date(msgs[0].created_at).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p>}
        {msgs.map((m) => <div key={m.id} className={`bubble ${m.role === 'customer' ? 'out' : 'in'}`}>{m.text}<span className="meta">{m.by === 'ops' && 'Support team · '}{new Date(m.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span></div>)}
        {waiting && <div className="bubble in typing" role="status" aria-label="Typing"><i /><i /><i /></div>}
        {info && !msgs.length && <p className="muted">There are no messages here.</p>}
      </div>
      <div className="quick">{!info?.optedOut && (QUICK[info?.language] ?? QUICK.en).map((q) => <button key={q} className={q === 'STOP' ? 'stop' : ''} disabled={waiting} onClick={() => send(q)}>{q}</button>)}</div>
      <form className="compose" onSubmit={(e) => { e.preventDefault(); if (!waiting) send(text) }}>
        <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder={info?.optedOut ? 'You opted out of messages' : 'Type a message'} aria-label="Message" maxLength={2000} />
        <button className="btn primary" aria-label="Send" disabled={waiting || !text.trim()}><Icon name="send" size={20} /></button>
      </form>
      {call !== 'none' && <Call state={call} lang={info?.language ?? 'en'} firstLine={msgs.findLast((m) => m.role === 'agent')?.text ?? ''}
        onAnswer={() => { signal('call_answered'); setCall('live') }} onEnd={() => { signal('call_ended'); setCall('none') }} say={(t) => send(t, 'voice')} />}
    </main></div>
  )
}

/** Voice over the browser's own speech engine, answered by the same agent and the same TMS write path. */
function Call({ state, lang, firstLine, onAnswer, onEnd, say }: { state: 'ringing' | 'live'; lang: string; firstLine: string; onAnswer: () => void; onEnd: () => void; say: (t: string) => Promise<string[]> }) {
  const [line, setLine] = useState('')
  const [phase, setPhase] = useState<'speaking' | 'listening' | 'thinking' | 'idle'>('idle')
  const [typed, setTyped] = useState('')
  const [note, setNote] = useState('')
  const alive = useRef(true)
  const rec = useRef<any>(null)
  const Recognition = typeof window === 'undefined' ? null : (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition
  useEffect(() => { alive.current = true; return () => { alive.current = false; rec.current?.abort?.(); speechSynthesis?.cancel() } }, [])

  const speak = (t: string) => new Promise<void>((done) => {
    // Links and list marks make no sense aloud.
    const words = t.replace(/https?:\S+/g, '').replace(/•/g, '').replace(/([.?!।:]?)\s*\n+\s*/g, (_, end) => `${end || '.'} `)
    setLine(words); setPhase('speaking')
    const u = new SpeechSynthesisUtterance(words)
    u.lang = VOICE[lang]
    const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === u.lang)
    if (voice) u.voice = voice
    const guard = setTimeout(done, 4000 + words.length * 110)
    u.onend = u.onerror = () => { clearTimeout(guard); done() }
    speechSynthesis.cancel(); speechSynthesis.speak(u)
  })
  const listen = () => {
    if (!alive.current) return
    if (!Recognition) { setNote('This browser cannot listen. Type your answer.'); setPhase('idle'); return }
    const r = new Recognition(); rec.current = r
    r.lang = VOICE[lang]; r.interimResults = false
    r.onresult = (e: any) => answer(e.results[0][0].transcript)
    r.onerror = (e: any) => { if (e.error !== 'aborted') setNote(e.error === 'not-allowed' ? 'Microphone is blocked. Type your answer.' : 'I did not hear you. Tap Speak, or type.'); setPhase('idle') }
    r.onend = () => setPhase((p) => (p === 'listening' ? 'idle' : p))
    setNote(''); setPhase('listening'); r.start()
  }
  const answer = async (t: string) => {
    setPhase('thinking'); setLine(`“${t}”`); setTyped('')
    const replies = await say(t)
    if (!alive.current) return
    if (!replies.length) return onEnd()
    await speak(replies.join(' '))
    if (alive.current) listen()
  }
  const start = async () => { onAnswer(); await speak(firstLine); if (alive.current) listen() }

  if (state === 'ringing') return (
    <div className="call" role="dialog" aria-label="Incoming call"><div className="who"><div className="mark"><Logo size={80} /></div><h2>Dellivery</h2><p>Incoming voice call about your delivery</p></div>
      <div className="row"><button className="no" onClick={onEnd}>Decline</button><button className="yes" onClick={start} autoFocus>Answer</button></div></div>)
  return (
    <div className="call" role="dialog" aria-label="Voice call"><div className="who"><div className="mark"><Logo size={80} /></div>
      <p role="status">{{ speaking: 'Speaking', listening: 'Listening…', thinking: 'One moment…', idle: 'Your turn' }[phase]}</p><p className="say">{line}</p>{note && <p>{note}</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { rec.current?.abort?.(); answer(typed) } }}><input className="field" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type your answer" aria-label="Type your answer" /></form></div>
      <div className="row">{phase === 'idle' && Recognition && <button className="yes" onClick={listen}>Speak</button>}<button className="no" onClick={onEnd}>End call</button></div></div>)
}
