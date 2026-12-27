import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
process.env.PGLITE_DIR = 'memory://'
// Set TEST_DATABASE_URL to an empty database to run against a real Postgres instead of the embedded one.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
else delete process.env.DATABASE_URL
delete process.env.ANTHROPIC_API_KEY
import * as svc from '../lib/conversations'
import { closeDb, one, q } from '../lib/db'
import { TmsClient } from '../lib/tms/client'
import { addDays, fitToPolicy, isSunday, istToday } from '../lib/time'
import { reachOut, syncNdrs, tick } from '../lib/worker'
import { saveBrandConfig } from '../lib/brand'
import { metrics } from '../lib/metrics'
import { startFakeTms, type FakeTms } from './fake-tms'

let tms: FakeTms
let n = 0
beforeAll(async () => { tms = await startFakeTms(3); process.env.TMS_BASE_URL = tms.url; process.env.TMS_API_KEY = 'tms_live' })
beforeEach(() => { Object.assign(tms.chaos, { error: 0, lostWrite: 0, perMinute: undefined }); tms.resetRate(); svc.setTmsOptions({ baseDelayMs: 1 }) })
afterAll(async () => { await closeDb(); await tms.close() })

const slotDate = fitToPolicy(addDays(istToday(new Date()), 1), 'evening', new Date()).date
async function chat(over: any = {}, source: svc.Source = 'eval') {
  const ndr = tms.add(over)
  const apiKey = `tms_t${++n}`
  const { conversation, messages } = await svc.startConversation({ ndr, shipment: structuredClone(tms.ship(ndr.awb)), apiKey, source })
  return { id: conversation.id, awb: ndr.awb, ndr, apiKey, messages, say: async (t: string) => (await svc.receiveMessage(conversation.id, t)).map((m) => m.text) }
}
const actions = (awb: string) => tms.writes(awb).map((w) => w.action)

describe('write-backs under failure', () => {
  test('every lost response is retried with the same key and applied once', async () => {
    tms.chaos.lostWrite = 1
    const c = await chat()
    await c.say('tomorrow evening')
    let reply = ''
    // The connection drops after each new write; the replay with the same key then answers.
    reply = (await c.say('yes')).join()
    expect(reply).toMatch(/booked/)
    expect(actions(c.awb)).toEqual(['reattempt'])
    const posts = tms.calls.filter((x) => x.method === 'POST' && x.path.includes(c.awb))
    expect(posts.length).toBeGreaterThan(1)
    expect(new Set(posts.map((x) => x.key)).size).toBe(1)
  })

  test('two "yes" messages at the same moment book once', async () => {
    const c = await chat()
    await c.say('tomorrow evening')
    const replies = await Promise.all([c.say('yes'), c.say('yes'), c.say('haan')])
    expect(actions(c.awb)).toEqual(['reattempt'])
    expect(replies.flat().filter((r) => /Done\./.test(r))).toHaveLength(1)
  })

  test('A, then B, then A again ends on A (a payload-based key would be replayed as stale)', async () => {
    const c = await chat()
    for (const t of ['tomorrow morning', 'yes', 'change it to tomorrow evening', 'yes', 'no sorry, tomorrow morning', 'yes']) await c.say(t)
    expect(actions(c.awb)).toHaveLength(3)
    expect(tms.ship(c.awb).next_attempt.slot).toBe('morning')
  })

  test('when the TMS is down the customer is not told it is done, and the retry finishes the job', async () => {
    svc.setTmsOptions({ baseDelayMs: 1, budgetMs: 60 })
    const c = await chat()
    await c.say('tomorrow evening')
    tms.chaos.error = 1
    const [r] = await c.say('yes')
    expect(r).toMatch(/not confirmed yet/)
    expect(actions(c.awb)).toEqual([])
    tms.chaos.error = 0
    await q(`UPDATE writebacks SET updated_at = now() - interval '1 minute'`)
    expect(await svc.retryWritebacks()).toBe(1)
    expect(tms.ship(c.awb).next_attempt).toEqual({ date: slotDate, slot: 'evening' })
    expect((await svc.getMessages(c.id)).at(-1)!.text).toMatch(/now confirmed/)
    expect((await svc.getConversation(c.id)).status).toBe('resolved')
    expect(await svc.retryWritebacks()).toBe(0)
  })

  test('address and slot are written in that order', async () => {
    const c = await chat({ reason_code: 'ADDRESS_ISSUE' })
    await c.say('House 7, Lake Road, near SBI ATM, 400021, please come tomorrow evening')
    await c.say('yes')
    expect(actions(c.awb)).toEqual(['address', 'reattempt'])
  })
})

describe('TMS client', () => {
  test('waits out a 429 and then succeeds', async () => {
    tms.chaos.perMinute = 2
    const { awb } = tms.add()
    const client = new TmsClient('tms_rate', { baseDelayMs: 1 })
    await client.shipment(awb); await client.shipment(awb)
    setTimeout(() => { tms.chaos.perMinute = undefined }, 500)
    expect((await client.shipment(awb)).awb).toBe(awb)
    expect(tms.calls.some((c) => c.status === 429)).toBe(true)
  })
  test('never goes over 30 requests a minute, across concurrent callers', async () => {
    const { awb } = tms.add()
    const results = await Promise.allSettled(Array.from({ length: 40 }, () => new TmsClient('tms_burst', { budgetMs: 700 }).shipment(awb)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(30)
  })
  test('background work leaves room for customers', async () => {
    const { awb } = tms.add()
    const results = await Promise.allSettled(Array.from({ length: 25 }, () => new TmsClient('tms_lane', { budgetMs: 500, lane: 'background' }).shipment(awb)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(20)
    await expect(new TmsClient('tms_lane', { budgetMs: 500 }).shipment(awb)).resolves.toBeTruthy()
  })
  test('does not retry a rejection', async () => {
    const { awb } = tms.add()
    const before = tms.calls.length
    await expect(new TmsClient('tms_rej').write(awb, 'reattempt', { date: '2020-01-01', slot: 'morning' }, 'k')).rejects.toMatchObject({ code: 'BAD_DATE' })
    expect(tms.calls.length - before).toBe(1)
  })
})

describe('opt-out', () => {
  test('confirms once, then stays silent for messages, reminders and the desk', async () => {
    const c = await chat()
    expect(await c.say('STOP')).toHaveLength(1)
    expect(tms.ship(c.awb).opted_out).toBe(true)
    expect(await c.say('tomorrow evening')).toEqual([])
    expect(await svc.followUp(c.id, true)).toBe('skipped')
    await expect(svc.takeOver(c.id, 'Asha')).rejects.toMatchObject({ status: 409 })
    expect((await svc.getMessages(c.id)).filter((m) => m.role !== 'customer')).toHaveLength(2)
  })
  test('covers the next parcel to the same phone', async () => {
    const first = await chat({ customer: { phone: '9811111111' } }, 'live')
    await first.say('STOP')
    const second = await chat({ customer: { phone: '9811111111' } }, 'live')
    expect(second.messages).toEqual([])
    expect((await svc.getConversation(second.id)).status).toBe('closed')
  })
  test('works while a person has the chat', async () => {
    const c = await chat()
    await svc.takeOver(c.id, 'Asha')
    expect(await c.say('STOP')).toHaveLength(1)
    await expect(svc.opsReply(c.id, 'but wait')).rejects.toMatchObject({ status: 409 })
  })
  test('an opt-out recorded in the TMS means no first message', async () => {
    const ndr = tms.add(); tms.ship(ndr.awb).opted_out = true
    const r = await svc.startConversation({ ndr, shipment: tms.ship(ndr.awb), apiKey: 'tms_x', source: 'eval' })
    expect(r.messages).toEqual([])
  })
  test('is honoured even when the TMS is down', async () => {
    svc.setTmsOptions({ baseDelayMs: 1, budgetMs: 40 })
    const c = await chat()
    tms.chaos.error = 1
    expect(await c.say('STOP')).toHaveLength(1)
    expect(await c.say('hello')).toEqual([])
    tms.chaos.error = 0
    await q(`UPDATE writebacks SET updated_at = now() - interval '1 minute'`)
    await svc.retryWritebacks()
    expect(tms.ship(c.awb).opted_out).toBe(true)
  })
})

describe('conversation lifecycle', () => {
  test('one reminder, then the desk', async () => {
    const c = await chat({}, 'live')
    expect(await svc.followUp(c.id)).toBe('skipped')
    await q(`UPDATE conversations SET next_action_at = now() - interval '1 minute' WHERE id = $1`, [c.id])
    expect(await svc.followUp(c.id)).toBe('reminded')
    expect(await svc.followUp(c.id)).toBe('skipped')
    await q(`UPDATE conversations SET next_action_at = now() - interval '1 minute' WHERE id = $1`, [c.id])
    expect(await svc.followUp(c.id)).toBe('handed_off')
    expect((await svc.getConversation(c.id)).status).toBe('needs_ops')
    expect(await svc.getMessages(c.id)).toHaveLength(2)
  })
  test('starting twice sends one opening message', async () => {
    const ndr = tms.add()
    const start = () => svc.startConversation({ ndr, shipment: tms.ship(ndr.awb), apiKey: 'tms_same', source: 'live' })
    const [a, b] = await Promise.all([start(), start()])
    expect(a.conversation.id).toBe(b.conversation.id)
    expect(await svc.getMessages(a.conversation.id)).toHaveLength(1)
  })
  test('the agent is silent during a takeover and resumes after it', async () => {
    const c = await chat()
    await svc.takeOver(c.id, 'Asha')
    expect(await c.say('tomorrow evening')).toEqual([])
    await svc.opsReply(c.id, 'Hello, Asha here')
    await svc.handBack(c.id)
    expect((await c.say('tomorrow evening')).join()).toMatch(/Let me confirm/)
  })
  test('desk actions use the same write path', async () => {
    const c = await chat()
    await svc.opsAction(c.id, { slot: { date: slotDate, slot: 'evening' } })
    await expect(svc.opsAction(c.id, { slot: { date: slotDate, slot: 'evening' } })).rejects.toMatchObject({ status: 409 })
    expect(actions(c.awb)).toEqual(['reattempt'])
  })
  test('the timeline tells the whole story', async () => {
    const c = await chat()
    await c.say('tomorrow evening'); await c.say('yes')
    const events = (await q<{ type: string }>('SELECT type FROM timeline WHERE conversation_id = $1 ORDER BY id', [c.id])).map((e) => e.type)
    expect(events).toEqual(['NDR_RECEIVED', 'CUSTOMER_CONTACTED', 'REATTEMPT_SCHEDULED'])
  })
  test('stored TMS keys are encrypted', async () => {
    const c = await chat()
    const row = await one('SELECT tms_key_enc FROM conversations WHERE id = $1', [c.id])
    expect(row!.tms_key_enc).not.toContain(c.apiKey)
  })
})

describe('brand settings', () => {
  test('a blocked action is not offered or taken', async () => {
    await saveBrandConfig('CashOnly', { tone: 'formal', languages: ['en'], allow: { prepaid: false, rto: false } })
    const c = await chat({ brand: 'CashOnly', reason_code: 'COD_NOT_READY', customer: { preferred_language: 'ta' } })
    expect(c.messages[0].text).toMatch(/^Dear Kavya/)
    expect(c.messages[0].text).not.toMatch(/online/i)
    expect((await c.say('send me a UPI link')).join()).toMatch(/not available/)
    await c.say('cancel the order')
    expect((await svc.getConversation(c.id)).handoff_reason).toBe('return_needs_brand_approval')
    expect(actions(c.awb)).toEqual([])
  })
})

describe('feed', () => {
  test('a new failure on the last page is contacted first, and a full sweep finds every row', async () => {
    const old = new Date(Date.now() - 72 * 3600_000).toISOString()
    for (let i = 0; i < 230; i++) tms.add({ attempted_at: old })
    process.env.BACKLOG_OUTREACH_CAP = '3'
    await syncNdrs(Date.now() + 20_000, 1)
    const fresh = tms.add({ customer: { name: 'Fresh Customer' } })
    await syncNdrs(Date.now() + 20_000, 1)
    await reachOut(Date.now() + 20_000, 4)
    const first = await one(`SELECT awb FROM conversations WHERE awb = $1`, [fresh.awb])
    expect(first).toBeTruthy()
    await q(`DELETE FROM tms_rate`)
    await syncNdrs(Date.now() + 20_000, 10)
    const open = tms.ndrs.filter((x) => tms.ship(x.awb).status === 'NDR')
    const have = new Set((await q<{ awb: string }>('SELECT awb FROM ndr_events')).map((r) => r.awb))
    expect(open.filter((x) => !have.has(x.awb))).toEqual([])
    await q(`DELETE FROM tms_rate`)
    await reachOut(Date.now() + 20_000, 12)
    const backlog = await one<{ n: number }>(`SELECT count(*)::int AS n FROM conversations WHERE source='live' AND attempted_at < created_at - interval '24 hours'`)
    expect(backlog!.n).toBe(3)
  })
  test('only one worker runs at a time', async () => {
    await q(`DELETE FROM tms_rate`)
    const runs = await Promise.all([tick(3_000), tick(3_000)])
    expect(runs.filter((r) => r.skipped)).toHaveLength(1)
  })
  test('metrics add up', async () => {
    const m = await metrics(null)
    expect(m.rescued).toBeGreaterThan(0)
    expect(m.rescuedPct).toBeCloseTo((100 * m.rescued) / m.contacted)
  })
})
test('test dates are bookable', () => expect(isSunday(slotDate)).toBe(false))
