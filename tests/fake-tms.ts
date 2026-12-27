import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { addDays, dayDiff, isSunday, istToday } from '../lib/time'

export interface Chaos { error?: number; lostWrite?: number; perMinute?: number }

/**
 * An in-process copy of the sandbox, built from its observed behaviour: 50 rows a page whatever is asked, new NDRs
 * on the last page, a reused Idempotency-Key replays the first answer even when the body changed, and an RTO can be
 * overwritten by a re-attempt. `lostWrite` applies the write and then drops the connection.
 */
export async function startFakeTms(seed = 0) {
  const chaos: Chaos = {}
  const ndrs: any[] = []
  const ships = new Map<string, any>()
  const replays = new Map<string, any>()
  const calls: { method: string; path: string; key?: string; status: number }[] = []
  const applied: { awb: string; action: string; body: any; key?: string }[] = []
  let rng = seed + 1
  const random = () => ((rng = (rng * 16807) % 2147483647) / 2147483647)
  let stamps: number[] = []

  const add = (o: any = {}) => {
    const n = ndrs.length + 1
    const awb = o.awb ?? `DLVTEST${String(100000 + n)}`
    const ndr = {
      ndr_id: `NDRT${n}`, awb, brand: 'Wakefit', reason_code: 'CUSTOMER_NOT_REACHABLE', courier_remark: 'Phone switched off, no answer at door',
      attempt_no: 1, attempted_at: new Date().toISOString(), payment_mode: 'COD', cod_amount: 399,
      customer: { name: 'Kavya Sharma', phone: '9' + String(100000000 + n), preferred_language: 'en', ...o.customer },
      address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, items: [{ sku: 'S1', name: 'Kurta', qty: 1 }], ...o, 
    }
    ndr.customer = { name: 'Kavya Sharma', phone: '9' + String(100000000 + n), preferred_language: 'en', ...o.customer }
    ndrs.push(ndr)
    ships.set(awb, { awb, brand: ndr.brand, status: 'NDR', payment_mode: 'COD', cod_amount: 399, address: { ...ndr.address }, next_attempt: null, opted_out: false, timeline: [{ at: ndr.attempted_at, event: 'DELIVERY_FAILED', detail: ndr.reason_code }] })
    return ndr
  }
  const isOpen = (n: any) => { const s = ships.get(n.awb); return s.status === 'NDR' }
  const err = (status: number, code: string) => ({ status, body: { error: { code, message: code } } })

  function route(method: string, url: URL, body: any, key?: string): { status: number; body: any; wrote?: boolean } {
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[1] === 'ndr') {
      const awb = url.searchParams.get('awb')
      if (awb) { const d = ndrs.filter((n) => n.awb === awb); return { status: 200, body: { data: d, page: 1, per_page: 1, total: d.length, next_page: null } } }
      const page = Number(url.searchParams.get('page') ?? 1)
      const open = ndrs.filter(isOpen)
      return { status: 200, body: { data: open.slice((page - 1) * 50, page * 50), page, per_page: 50, total: open.length, next_page: page * 50 < open.length ? page + 1 : null } }
    }
    if (parts[1] === 'pincodes') { const p = parts[2]; const valid = /^[1-9]\d{5}$/.test(p); return { status: 200, body: { pincode: p, valid, serviceable: valid && !p.startsWith('99') } } }
    const s = ships.get(parts[2])
    if (!s) return err(404, 'NOT_FOUND')
    if (method === 'GET') return { status: 200, body: structuredClone(s) }
    if (key && replays.has(key)) return { status: 200, body: replays.get(key) }
    const action = parts[3]
    const event = (e: string, detail: string) => s.timeline.push({ at: new Date().toISOString(), event: e, detail })
    if (action !== 'opt-out' && s.opted_out) return err(409, 'OPTED_OUT')
    if (action === 'reattempt') {
      const today = istToday(new Date())
      const diff = dayDiff(today, body.date)
      if (!(diff >= 0 && diff <= 3)) return err(422, 'BAD_DATE')
      if (isSunday(body.date)) return err(422, 'SUNDAY')
      if (!['morning', 'afternoon', 'evening'].includes(body.slot)) return err(422, 'BAD_SLOT')
      s.status = 'REATTEMPT_SCHEDULED'; s.next_attempt = { date: body.date, slot: body.slot }; event('REATTEMPT_SCHEDULED', `${body.date} ${body.slot}`)
    } else if (action === 'address') {
      if (!/^[1-9]\d{5}$/.test(body.pincode)) return err(422, 'BAD_PINCODE')
      if (body.pincode.startsWith('99')) return err(422, 'NOT_SERVICEABLE')
      s.address = { line1: body.line1, landmark: body.landmark ?? null, city: body.city ?? s.address.city, pincode: body.pincode }; event('ADDRESS_UPDATED', body.pincode)
    } else if (action === 'payment-mode') { s.payment_mode = 'PREPAID_PENDING'; s.payment_link = `https://pay.dellivery.example/${s.awb}`; event('PAYMENT_LINK_SENT', '') }
    else if (action === 'rto') { s.status = 'RTO_CONFIRMED'; s.next_attempt = null; event('RTO_CONFIRMED', body.reason) }
    else if (action === 'opt-out') { s.opted_out = true; event('CUSTOMER_OPTED_OUT', '') }
    applied.push({ awb: s.awb, action, body, key })
    const { timeline, ...view } = structuredClone(s)
    if (key) replays.set(key, view)
    return { status: 200, body: view, wrote: true }
  }

  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c)).on('end', () => {
      const url = new URL(req.url!, 'http://x')
      const key = req.headers['idempotency-key'] as string | undefined
      const reply = (status: number, body: any, headers = {}) => {
        calls.push({ method: req.method!, path: url.pathname, key, status })
        res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
      }
      if (!req.headers.authorization?.startsWith('Bearer tms_')) return reply(401, { error: { code: 'UNAUTHORIZED', message: 'Missing or invalid API key' } })
      const now = Date.now()
      stamps = stamps.filter((x) => x > now - 60_000)
      if (chaos.perMinute && stamps.length >= chaos.perMinute) return reply(429, { error: { code: 'RATE_LIMITED', message: 'slow down' } }, { 'retry-after': '1' })
      stamps.push(now)
      if (random() < (chaos.error ?? 0)) return reply(500, { error: { code: 'INTERNAL', message: 'Upstream timeout' } })
      const out = route(req.method!, url, raw ? JSON.parse(raw) : {}, key)
      if (out.wrote && random() < (chaos.lostWrite ?? 0)) { calls.push({ method: req.method!, path: url.pathname, key, status: 0 }); return void res.destroy() }
      reply(out.status, out.body)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, chaos, calls, applied, add, ndrs,
    ship: (awb: string) => ships.get(awb), writes: (awb: string) => applied.filter((a) => a.awb === awb),
    resetRate: () => { stamps = [] }, close: () => new Promise((r) => server.close(r)),
  }
}
export type FakeTms = Awaited<ReturnType<typeof startFakeTms>>
export { addDays }
