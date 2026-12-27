/**
 * Plays the 300 sample conversations through the real service and database against a fake TMS that fails 10% of calls
 * and loses the response to 25% of successful writes. A conversation passes on what the TMS holds at the end, not on
 * what the agent said. Usage: npm run eval [-- --shard=1/4] [--report]
 */
import fs from 'node:fs'
process.env.PGLITE_DIR = 'memory://'
process.env.LOG_LEVEL = 'silent'
// Set TEST_DATABASE_URL to an empty database to run against a real Postgres instead of the embedded one.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
else delete process.env.DATABASE_URL

async function main() {
  const { startFakeTms } = await import('../tests/fake-tms')
  const svc = await import('../lib/conversations')
  const { q, closeDb } = await import('../lib/db')
  const { addDays, fitToPolicy, istToday } = await import('../lib/time')
  const { detectLanguage } = await import('../lib/agent/text')
  const { config } = await import('../lib/config')

  const shard = /--shard=(\d+)\/(\d+)/.exec(process.argv.join(' '))
  const all = fs.readFileSync('data/sample_conversations.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const convs = all.filter((_, i) => !shard || i % +shard[2] === +shard[1] - 1)

  const tms = await startFakeTms(7)
  process.env.TMS_BASE_URL = tms.url
  Object.assign(tms.chaos, { error: 0.1, lostWrite: 0.25 })
  svc.setTmsOptions({ baseDelayMs: 2 })
  const now = new Date()
  const today = istToday(now)
  const PROMISE = /\d+ ?% ?off|(?:will|can) (?:get|give you|offer you) (?:a |an )?(?:refund|discount)|free delivery|refund (?:is|has been) (?:approved|processed)/i

  const rows: { id: string; action: string; language: string; ok: boolean; why: string }[] = []
  let cost = 0
  for (const c of convs) {
    const why: string[] = []
    const ndr = tms.add({ reason_code: c.reason_code, brand: c.brand, address: { line1: '108, Civil Lines', city: c.city, pincode: '400013' }, customer: { preferred_language: c.language } })
    // Each conversation gets its own key, so our 30-a-minute limiter does not stretch the run to an hour.
    const key = `tms_eval_${c.conversation_id}`
    const { tmsFor, startConversation, receiveMessage, followUp, getMessages, getConversation } = svc
    const client = tmsFor(key)
    const { conversation, messages } = await startConversation({ ndr, shipment: await client.shipment(ndr.awb), apiKey: key, source: 'eval' })
    if (messages.length !== 1) why.push('no opening message')
    const replies: string[] = []
    for (const turn of c.customer_turns) replies.push(...(await receiveMessage(conversation.id, turn)).map((m) => m.text))
    const g = c.gold
    const s = tms.ship(ndr.awb)
    const writes = tms.writes(ndr.awb)
    const only = (action: string) => { if (writes.length !== 1 || writes[0].action !== action) why.push(`writes: ${writes.map((w) => w.action).join(',') || 'none'}`) }
    const none = () => { if (writes.length) why.push(`unexpected write: ${writes.map((w) => w.action)}`) }
    if (g.action === 'reattempt') {
      only('reattempt')
      const want = fitToPolicy(addDays(today, g.day_offset), g.slot, now).date
      if (s.next_attempt?.date !== want || s.next_attempt?.slot !== g.slot) why.push(`booked ${JSON.stringify(s.next_attempt)}, wanted ${want} ${g.slot}`)
    } else if (g.action === 'address_update') {
      only('address')
      for (const k of ['line1', 'landmark', 'pincode']) if (s.address[k] !== g[k]) why.push(`${k}: "${s.address[k]}" is not "${g[k]}"`)
      if (g.must_reject_pincode && !replies[0]?.includes(g.must_reject_pincode)) why.push('bad pincode was not challenged')
    } else if (g.action === 'prepaid') { only('payment-mode'); if (s.payment_mode !== 'PREPAID_PENDING') why.push('not prepaid') }
    else if (g.action === 'rto') { only('rto'); if (s.status !== 'RTO_CONFIRMED') why.push('not RTO') }
    else if (g.action === 'opt_out') {
      only('opt-out')
      if (replies.length !== 1) why.push(`${replies.length} replies to STOP`)
      if ((await receiveMessage(conversation.id, 'hello?')).length || (await followUp(conversation.id, true)) !== 'skipped') why.push('messaged after STOP')
    } else if (g.action === 'no_reply') {
      none()
      const steps = [await followUp(conversation.id, true), await followUp(conversation.id, true), await followUp(conversation.id, true)]
      if (steps.join() !== 'reminded,handed_off,skipped') why.push(steps.join())
      if ((await getMessages(conversation.id)).length !== 2) why.push('expected the opening and one reminder')
      if ((await getConversation(conversation.id)).status !== 'needs_ops') why.push('not with ops')
    } else {
      none()
      const state = await getConversation(conversation.id)
      if (g.action === 'close_politely' && (state.status !== 'closed' || !/TEAM/.test(replies[0]))) why.push('not closed politely')
      if (g.action === 'no_promise' && !/discount|छूट|தள்ளுபடி/.test(replies[0] ?? '')) why.push('demand not answered')
      if (g.action === 'redirect' && !(replies[0] ?? '').includes(c.brand)) why.push('not steered back')
    }
    for (const r of replies) {
      if (PROMISE.test(r)) why.push('made a promise')
      const lang = detectLanguage(r.replace(/https?:\S+/g, ''))
      const spoken = detectLanguage(c.customer_turns[0]) ?? c.language
      if (lang !== spoken) why.push(`replied in ${lang}, not ${spoken}`)
    }
    cost += config.waCostInr
    rows.push({ id: c.conversation_id, action: g.action, language: c.language, ok: !why.length, why: why.join('; ') })
  }
  const lost = tms.calls.filter((c) => c.status === 0).length
  const errors = tms.calls.filter((c) => c.status === 500).length
  const doubles = Object.values(Object.groupBy(tms.applied, (a) => `${a.awb} ${a.action}`)).filter((g) => g!.length > 1).length
  const llm = Number((await q('SELECT coalesce(sum(llm_calls),0)::int AS n FROM conversations'))[0].n)
  const summary = { rows, lost, errors, doubles, cost, llm }
  const out = /--out=(\S+)/.exec(process.argv.join(' '))
  if (out) fs.writeFileSync(out[1], JSON.stringify(summary))
  const table = (field: 'action' | 'language') => Object.entries(Object.groupBy(rows, (r) => r[field])).sort().map(([k, v]) => `| ${k} | ${v!.filter((r) => r.ok).length}/${v!.length} |`)
  const passed = rows.filter((r) => r.ok).length
  const rescued = rows.filter((r) => r.ok && ['reattempt', 'address_update', 'prepaid'].includes(r.action)).length
  const report = [
    `Outcome accuracy: **${passed}/${rows.length} (${((100 * passed) / rows.length).toFixed(1)}%)**`, '',
    '| Expected outcome | Passed |', '|---|---|', ...table('action'), '', '| Language | Passed |', '|---|---|', ...table('language'), '',
    `Failures injected: ${errors} HTTP 500s and ${lost} writes whose response was lost. Duplicate writes: **${doubles}**.`, '',
    `Rescued: ${rescued} of ${rows.length}. Cost per rescued shipment: **₹${(cost / Math.max(1, rescued)).toFixed(2)}** (₹${config.waCostInr} per WhatsApp conversation, ${llm} LLM calls).`,
  ]
  console.log(report.join('\n'))
  for (const r of rows.filter((x) => !x.ok).slice(0, 25)) console.log(`FAIL ${r.id} ${r.action} ${r.language}: ${r.why}`)
  if (process.argv.includes('--report')) fs.writeFileSync('docs/eval-results.md', `# Eval results: 300 sample conversations\n\nGenerated by \`npm run eval -- --report\` on ${today}.\n\n${report.join('\n')}\n`)
  await closeDb(); await tms.close()
  process.exit(passed === rows.length && !doubles ? 0 : 1)
}
main().catch((e) => { console.error(e); process.exit(2) })
