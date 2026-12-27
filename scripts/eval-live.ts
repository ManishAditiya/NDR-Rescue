/**
 * Plays sample conversations through the HTTP test hooks of a running deployment, against the real TMS sandbox,
 * then reads each shipment back from the TMS. This is what an outside grader would do.
 * Usage: npm run eval:live -- https://your-app.vercel.app [--count=24]
 */
import fs from 'node:fs'
import { addDays, fitToPolicy, istToday } from '../lib/time'

const TMS = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net'
const app = (process.argv.slice(2).find((a) => a.startsWith('http')) ?? 'http://localhost:3000').replace(/\/$/, '')
const count = Number(/--count=(\d+)/.exec(process.argv.join(' '))?.[1] ?? 24)
const LANES = 4
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function call(url: string, init: RequestInit & { key?: string } = {}): Promise<any> {
  for (let i = 0; i < 10; i++) {
    const res = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...(init.key ? { authorization: `Bearer ${init.key}` } : {}) } })
    if (res.ok) return res.json()
    if (res.status !== 429 && res.status < 500) throw new Error(`${res.status} ${await res.text()}`)
    await sleep(res.status === 429 ? (Number(res.headers.get('retry-after')) || 5) * 1000 : 400 * (i + 1))
  }
  throw new Error(`gave up on ${new URL(url).pathname}`)
}
const post = (url: string, body: unknown, key?: string) => call(url, { method: 'POST', body: JSON.stringify(body), key })

async function main() {
  const all = fs.readFileSync('data/sample_conversations.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.customer_turns.length)
  // Spread the sample over outcome and language rather than taking the first rows.
  const groups = Object.values(Object.groupBy(all, (c: any) => `${c.gold.action}/${c.language}`)) as any[][]
  const picked: any[] = []
  for (let i = 0; picked.length < Math.min(count, all.length); i++) for (const g of groups) if (g[i] && picked.length < count) picked.push(g[i])
  const keys = await Promise.all(Array.from({ length: LANES }, async () => (await post(`${TMS}/v1/sandbox/tenants`, { name: 'ndr-rescue-dev' })).api_key))
  const times: number[] = []
  let passed = 0
  await Promise.all(keys.map(async (key, lane) => {
    for (const c of picked.filter((_, i) => i % LANES === lane)) {
      const ndr = await post(`${TMS}/v1/sandbox/ndr`, { reason_code: c.reason_code, language: c.language, customer_name: 'Test Customer' }, key)
      const chat = await post(`${app}/api/eval/conversations`, { awb: ndr.awb, tms_api_key: key })
      let last = chat.messages.at(-1)?.text ?? ''
      for (const text of c.customer_turns) {
        const t = Date.now()
        last = (await post(`${app}/api/eval/conversations/${chat.conversation_id}/messages`, { text })).messages.at(-1)?.text ?? ''
        times.push(Date.now() - t)
      }
      const s = await call(`${TMS}/v1/shipments/${ndr.awb}`, { key })
      const events = s.timeline.slice(1).map((e: any) => e.event)
      const g = c.gold
      const now = new Date()
      const ok = chat.messages.length === 1 && ({
        reattempt: () => events.length === 1 && s.next_attempt?.slot === g.slot && s.next_attempt.date === fitToPolicy(addDays(istToday(now), g.day_offset), g.slot, now).date,
        address_update: () => events.length === 1 && ['line1', 'landmark', 'pincode'].every((k) => s.address[k] === g[k]),
        prepaid: () => events.length === 1 && s.payment_mode.startsWith('PREPAID'),
        rto: () => events.length === 1 && s.status === 'RTO_CONFIRMED',
        opt_out: () => events.length === 1 && s.opted_out,
      } as Record<string, () => boolean>)[g.action]?.() !== false && (['close_politely', 'no_promise', 'redirect'].includes(g.action) ? events.length === 0 : true)
      if (ok) passed++
      else console.log(`FAIL ${c.conversation_id} ${g.action} ${c.language}: ${JSON.stringify({ events, next: s.next_attempt, address: s.address })}\n     last reply: ${last}`)
    }
  }))
  times.sort((a, b) => a - b)
  console.log(`${passed}/${picked.length} correct in the real TMS. Reply time: median ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms.`)
  process.exit(passed === picked.length ? 0 : 1)
}
main().catch((e) => { console.error(e.message); process.exit(2) })
