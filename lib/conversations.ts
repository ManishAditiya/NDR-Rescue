import { config } from './config'
import { newId, hashPii, decrypt, encrypt } from './crypto'
import { brandConfig } from './brand'
import { one, q } from './db'
import { log } from './log'
import {
  newState, opening, openingLanguage, openingStage, outcomeOf, reminder, renderDone, takeTurn,
  type AgentState, type ApplyResult, type Outcome, type Proposal, type Status, type Tools,
} from './agent/agent'
import { interpret } from './agent/llm'
import { say } from './agent/replies'
import type { Lang } from './agent/text'
import { TmsClient, TmsRejected, TmsUnavailable, type TmsOptions } from './tms/client'
import type { NdrEvent, Shipment, WriteAction } from './tms/types'

export type Source = 'live' | 'demo' | 'eval'
export type ConversationStatus = Status | 'human'
export interface Conversation {
  id: string; source: Source; tenant: string; ndr_id: string; awb: string; brand: string; reason_code: string; city: string
  language: Lang; status: ConversationStatus; outcome: Outcome | 'resolved_elsewhere' | null; handoff_reason: string | null; assignee: string | null
  ndr: NdrEvent; state: AgentState; tms_key_enc: string; customer_hash: string
  attempted_at: Date; contacted_at: Date | null; first_reply_at: Date | null; last_inbound_at: Date | null
  reminder_sent_at: Date | null; next_action_at: Date | null; resolved_at: Date | null
  llm_calls: number; llm_cost_usd: number; created_at: Date; updated_at: Date
}
export interface Message { id: number; role: 'agent' | 'customer' | 'ops'; text: string; channel: string; created_at: Date }

export class ApiError extends Error { constructor(public status: number, message: string) { super(message) } }

let tmsOptions: TmsOptions = {}
/** Lets tests shorten backoff. */
export const setTmsOptions = (o: TmsOptions) => { tmsOptions = o }
export const tmsFor = (apiKey: string, o: TmsOptions = {}) => new TmsClient(apiKey, { ...tmsOptions, ...o })
const clientOf = (c: Conversation) => tmsFor(decrypt(c.tms_key_enc))
const inMinutes = (n: number, now = new Date()) => new Date(now.getTime() + n * 60_000)

/** Opt-out covers the person, not one parcel. Sandbox test NDRs all share one phone number, so those stay per AWB. */
const customerHash = (ndr: NdrEvent, source: Source) => hashPii(source === 'live' ? `phone:${ndr.customer.phone}` : `awb:${ndr.awb}`)

export async function getConversation(id: string): Promise<Conversation> {
  const c = await one<Conversation>('SELECT * FROM conversations WHERE id = $1', [id])
  if (!c) throw new ApiError(404, 'Conversation not found')
  return c
}
export const getMessages = (id: string, after = 0) =>
  q<Message>('SELECT id, role, text, channel, created_at FROM messages WHERE conversation_id = $1 AND id > $2 ORDER BY id', [id, after])

export async function addMessage(c: Pick<Conversation, 'id'>, role: Message['role'], text: string, channel = 'chat', clientId: string | null = null): Promise<Message | undefined> {
  return one<Message>(
    `INSERT INTO messages (conversation_id, role, text, channel, client_id) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (conversation_id, client_id) WHERE client_id IS NOT NULL DO NOTHING RETURNING id, role, text, channel, created_at`,
    [c.id, role, text, channel, clientId])
}
export async function addEvent(c: Pick<Conversation, 'id' | 'awb'>, type: string, detail = '', actor = 'agent') {
  await q('INSERT INTO timeline (conversation_id, awb, type, detail, actor) VALUES ($1, $2, $3, $4, $5)', [c.id, c.awb, type, detail, actor])
}

/**
 * One turn at a time per conversation. Two quick taps on "Yes" would otherwise both see the same open
 * proposal and book twice. This is a lease rather than a held transaction, since a TMS call can take a minute.
 */
export async function withLock<T>(id: string, fn: (c: Conversation) => Promise<T>): Promise<T> {
  const token = newId(8)
  const give = Date.now() + 110_000
  for (;;) {
    const c = await one<Conversation>(
      `UPDATE conversations SET lock_token = $2, lock_until = now() + interval '150 seconds'
       WHERE id = $1 AND (lock_until IS NULL OR lock_until < now()) RETURNING *`, [id, token])
    if (c) {
      try { return await fn(c) } finally {
        await q('UPDATE conversations SET lock_token = NULL, lock_until = NULL WHERE id = $1 AND lock_token = $2', [id, token])
      }
    }
    await getConversation(id)
    if (Date.now() > give) throw new ApiError(409, 'Conversation is busy, try again')
    await new Promise((r) => setTimeout(r, 120))
  }
}

async function save(c: Conversation) {
  await q(
    `UPDATE conversations SET language=$2, status=$3, outcome=$4, handoff_reason=$5, assignee=$6, state=$7::jsonb, contacted_at=$8,
       first_reply_at=$9, last_inbound_at=$10, reminder_sent_at=$11, next_action_at=$12, resolved_at=$13, llm_calls=$14, llm_cost_usd=$15, updated_at=now()
     WHERE id=$1`,
    [c.id, c.language, c.status, c.outcome, c.handoff_reason, c.assignee, JSON.stringify(c.state), c.contacted_at, c.first_reply_at,
      c.last_inbound_at, c.reminder_sent_at, c.next_action_at, c.resolved_at, c.llm_calls, c.llm_cost_usd])
}

export async function startConversation(input: { ndr: NdrEvent; shipment: Shipment; apiKey: string; source: Source }): Promise<{ conversation: Conversation; messages: Message[] }> {
  const { ndr, shipment, apiKey, source } = input
  const tenant = tmsFor(apiKey).tenant
  const existing = await one<Conversation>(
    `SELECT * FROM conversations WHERE tenant = $1 AND ndr_id = $2 ${source === 'eval' ? "AND source = 'eval' AND first_reply_at IS NULL" : "AND source <> 'eval'"} ORDER BY created_at DESC LIMIT 1`,
    [tenant, ndr.ndr_id])
  // Starting twice (a retried request, a webhook racing the poller) returns the first chat, not a second message.
  if (existing) return { conversation: existing, messages: await getMessages(existing.id) }

  const brand = await brandConfig(ndr.brand)
  const language = openingLanguage(ndr, brand)
  const hash = customerHash(ndr, source)
  const now = new Date()
  const optedOut = shipment.opted_out || !!(await one('SELECT 1 FROM opt_outs WHERE customer_hash = $1', [hash]))
  const handled = source !== 'eval' && shipment.status !== 'NDR'
  // The shipment is newer than the NDR event, for example after the desk has corrected the address.
  const fresh: NdrEvent = { ...ndr, address: shipment.address ?? ndr.address }
  const state = newState(openingStage(fresh))
  if (shipment.next_attempt) state.booked = shipment.next_attempt
  if (shipment.status === 'RTO_CONFIRMED') state.returned = true
  if (shipment.payment_mode !== 'COD') state.prepaidDone = true

  const silent = optedOut || handled
  const c = await one<Conversation>(
    `INSERT INTO conversations (id, source, tenant, ndr_id, awb, brand, reason_code, city, language, status, outcome, ndr, state, tms_key_enc,
       customer_hash, attempted_at, contacted_at, next_action_at, resolved_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15,$16,$17,$18,$19) ON CONFLICT DO NOTHING RETURNING *`,
    [newId(), source, tenant, ndr.ndr_id, ndr.awb, ndr.brand, ndr.reason_code, fresh.address.city, language,
      optedOut ? 'closed' : handled ? 'resolved' : 'open', optedOut ? 'opt_out' : handled ? 'resolved_elsewhere' : null,
      JSON.stringify(fresh), JSON.stringify(state), encrypt(apiKey), hash, ndr.attempted_at,
      silent ? null : now, silent || source === 'eval' ? null : inMinutes(config.reminderAfterMin, now), silent ? now : null])
  if (!c) return startConversation(input)

  await addEvent(c, 'NDR_RECEIVED', `${ndr.reason_code}: ${ndr.courier_remark}`, 'tms')
  if (silent) {
    await addEvent(c, optedOut ? 'NOT_CONTACTED_OPTED_OUT' : 'NOT_CONTACTED_ALREADY_HANDLED', shipment.status)
    return { conversation: c, messages: [] }
  }
  await addMessage(c, 'agent', opening(fresh, language, brand))
  await addEvent(c, 'CUSTOMER_CONTACTED', `First message sent in ${({ en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil' })[language]}`)
  return { conversation: c, messages: await getMessages(c.id) }
}

// ---- Write-back ----------------------------------------------------------------------------------

interface Step { action: WriteAction; payload: Record<string, unknown>; event: string; detail: string }
function stepsFor(p: Proposal, callFirst: boolean): Step[] {
  if (p.rto) return [{ action: 'rto', payload: { reason: p.rto.reason }, event: 'RTO_CONFIRMED', detail: p.rto.reason }]
  const steps: Step[] = []
  // Address first: the courier must never see a new slot against the old address.
  if (p.address) steps.push({ action: 'address', payload: { ...p.address }, event: 'ADDRESS_UPDATED', detail: `New address, pincode ${p.address.pincode}` })
  if (p.prepaid) steps.push({ action: 'payment-mode', payload: { mode: 'prepaid' }, event: 'SWITCHED_TO_PREPAID', detail: 'Payment link issued by the TMS' })
  if (p.slot) steps.push({ action: 'reattempt', payload: { ...p.slot, note: callFirst ? 'Confirmed on chat. Call the customer before arriving.' : 'Confirmed on chat' }, event: 'REATTEMPT_SCHEDULED', detail: `${p.slot.date} ${p.slot.slot}` })
  return steps
}

interface Writeback { idempotency_key: string; conversation_id: string; awb: string; seq: number; action: WriteAction; payload: Record<string, unknown>; status: string; response: Shipment | null }

/**
 * Sends one write and never sends it twice.
 *  - The intent and its key are stored before the call, so a crash or a lost response is retried with the same key.
 *  - The key is unique per confirmed decision. The TMS replays the old answer for a reused key even when the
 *    body differs, so a key built from the AWB, or from the payload, would silently drop a real change of mind.
 */
async function send(c: Conversation, seq: number, step: Step, actor: string): Promise<{ ok: boolean; shipment?: Shipment }> {
  const key = `ndr-rescue:${c.id}:${seq}:${step.action}`
  await q(`INSERT INTO writebacks (idempotency_key, conversation_id, awb, seq, action, payload, actor)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) ON CONFLICT DO NOTHING`, [key, c.id, c.awb, seq, step.action, JSON.stringify(step.payload), actor])
  const row = (await one<Writeback>('SELECT * FROM writebacks WHERE idempotency_key = $1', [key]))!
  if (row.status === 'done') return { ok: true, shipment: row.response ?? undefined }
  try {
    const shipment = await clientOf(c).write(c.awb, step.action, row.payload, key)
    await q(`UPDATE writebacks SET status='done', attempts=attempts+1, error=NULL, response=$2::jsonb, updated_at=now() WHERE idempotency_key=$1`, [key, JSON.stringify(shipment)])
    await addEvent(c, step.event, step.detail, actor)
    return { ok: true, shipment }
  } catch (e) {
    const rejected = e instanceof TmsRejected
    await q(`UPDATE writebacks SET status=$2, attempts=attempts+1, error=$3, updated_at=now() WHERE idempotency_key=$1`,
      [key, rejected ? 'rejected' : 'pending', rejected ? e.code : (e as Error).message])
    if (rejected) { await addEvent(c, 'TMS_REJECTED', `${step.action}: ${e.code}`, 'tms'); throw e }
    if (!(e instanceof TmsUnavailable)) throw e
    await addEvent(c, 'WRITEBACK_PENDING', `${step.action}: TMS unavailable, will retry with the same key`)
    return { ok: false }
  }
}

async function applyProposal(c: Conversation, p: Proposal, seq: number, callFirst: boolean, actor = 'agent'): Promise<ApplyResult> {
  let paymentLink: string | null | undefined
  let ok = true
  for (const step of stepsFor(p, callFirst)) {
    if (!ok) {
      // An earlier step is still pending. Queue this one too, so the order is kept when the retry runs.
      await q(`INSERT INTO writebacks (idempotency_key, conversation_id, awb, seq, action, payload, actor) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) ON CONFLICT DO NOTHING`,
        [`ndr-rescue:${c.id}:${seq}:${step.action}`, c.id, c.awb, seq, step.action, JSON.stringify(step.payload), actor])
      continue
    }
    const r = await send(c, seq, step, actor)
    ok = r.ok
    if (step.action === 'payment-mode') paymentLink = r.shipment?.payment_link
  }
  return { ok, paymentLink }
}

async function recordOptOut(c: Conversation) {
  // Saved locally first: we stop messaging at once, even when the TMS is down.
  await q('INSERT INTO opt_outs (customer_hash, awb) VALUES ($1, $2) ON CONFLICT DO NOTHING', [c.customer_hash, c.awb])
  // Silence the same customer's other open chats too.
  await q(`UPDATE conversations SET status='closed', outcome='opt_out', next_action_at=NULL, updated_at=now()
           WHERE customer_hash=$1 AND id<>$2 AND status IN ('open','needs_ops','human')`, [c.customer_hash, c.id])
  c.state.seq += 1
  try {
    await send(c, c.state.seq, { action: 'opt-out', payload: {}, event: 'OPTED_OUT', detail: 'Customer sent STOP' }, 'customer')
  } catch (e) {
    // The customer stays opted out on our side whatever the TMS answers; the rejection is on the timeline.
    if (!(e instanceof TmsRejected)) throw e
  }
}

// ---- Turns ---------------------------------------------------------------------------------------

export async function receiveMessage(id: string, text: string, opts: { channel?: string; clientId?: string } = {}): Promise<Message[]> {
  const body = text.trim().slice(0, 2000)
  if (!body) throw new ApiError(400, 'text is required')
  return withLock(id, async (c) => {
    const inbound = await addMessage(c, 'customer', body, opts.channel, opts.clientId ?? null)
    if (!inbound) return []
    const now = new Date()
    c.last_inbound_at = now
    c.first_reply_at ??= now
    if (c.outcome === 'opt_out') { await save(c); return [] }

    const usage = { calls: 0, costUsd: 0 }
    const tools: Tools = {
      isServiceable: (pin) => clientOf(c).isServiceable(pin),
      apply: (p, seq, callFirst) => applyProposal(c, p, seq, callFirst),
      optOut: () => recordOptOut(c),
      note: (type, detail) => addEvent(c, type, detail),
      interpret: config.llmEnabled ? async (t) => {
        const r = await interpret(t, c.ndr, now)
        usage.calls += r.usage.calls; usage.costUsd += r.usage.costUsd
        return r.reading
      } : undefined,
    }
    const brand = await brandConfig(c.brand)
    const taken = c.status === 'human'
    const turn = await takeTurn(
      { text: body, ndr: c.ndr, state: c.state, lang: c.language, brand, now, status: c.status === 'human' ? 'needs_ops' : c.status },
      // While a person has the chat the agent only listens for STOP.
      taken ? { ...tools, apply: async () => ({ ok: false }), interpret: undefined, isServiceable: async () => true, note: async () => {} } : tools)

    if (taken && turn.outcome !== 'opt_out') { await save(c); return [] }

    const seq = c.state.seq
    c.state = { ...turn.state, seq: Math.max(seq, turn.state.seq) }
    c.language = turn.lang
    c.llm_calls += usage.calls
    c.llm_cost_usd += usage.costUsd
    c.status = turn.status
    if (turn.outcome) {
      // A later change keeps the original rescue unless the parcel is now going back or the customer opted out.
      if (!c.outcome || turn.outcome === 'rto' || turn.outcome === 'opt_out' || c.outcome === 'close_politely') c.outcome = turn.outcome
      c.resolved_at = turn.outcome === 'opt_out' || turn.outcome === 'close_politely' ? c.resolved_at ?? now : now
      if (turn.outcome === 'close_politely') await addEvent(c, 'CLOSED_POLITELY', 'Abusive message, chat closed without a write-back')
    }
    if (turn.handoff) { c.handoff_reason = turn.handoff; await addEvent(c, 'HANDED_TO_OPS', turn.handoff) }
    else if (turn.status !== 'needs_ops') c.handoff_reason = null
    if (turn.lang && turn.state.stage === 'done') c.handoff_reason = null
    // Silence in the middle of a chat gets the same treatment as no reply: one reminder, then the desk.
    c.next_action_at = turn.status === 'open' && c.source !== 'eval'
      ? inMinutes(c.reminder_sent_at ? config.handoffAfterMin : config.reminderAfterMin, now) : null
    await save(c)
    const out: Message[] = []
    for (const r of turn.replies) { const m = await addMessage(c, 'agent', r, opts.channel); if (m) out.push(m) }
    return out
  })
}

/** One reminder, then the desk. Called by the worker when next_action_at is due, or by the demo button. */
export async function followUp(id: string, force = false): Promise<'reminded' | 'handed_off' | 'skipped'> {
  return withLock(id, async (c) => {
    if (c.status !== 'open') return 'skipped'
    if (!force && (!c.next_action_at || c.next_action_at.getTime() > Date.now())) return 'skipped'
    const now = new Date()
    if (!c.reminder_sent_at) {
      c.reminder_sent_at = now
      c.next_action_at = inMinutes(config.handoffAfterMin, now)
      // The state is saved before the message goes out, so a crash can lose a reminder but never send two.
      await save(c)
      await addMessage(c, 'agent', reminder(c.ndr, c.state, c.language, await brandConfig(c.brand), now))
      await addEvent(c, 'REMINDER_SENT', 'The only reminder for this shipment')
      return 'reminded'
    }
    c.status = 'needs_ops'
    c.next_action_at = null
    c.handoff_reason = c.outcome ? 'fixed_but_no_slot_chosen' : c.first_reply_at ? 'customer_went_silent' : 'no_reply_after_reminder'
    await save(c)
    await addEvent(c, 'HANDED_TO_OPS', c.handoff_reason)
    return 'handed_off'
  })
}

/** Retries writes that were pending when the TMS was down, oldest step first, with their original keys. */
export async function retryWritebacks(limit = 5): Promise<number> {
  const due = await q<{ conversation_id: string }>(
    `SELECT conversation_id FROM writebacks WHERE status = 'pending' AND updated_at < now() - interval '20 seconds'
     GROUP BY conversation_id ORDER BY min(created_at) LIMIT $1`, [limit])
  let done = 0
  for (const { conversation_id } of due) {
    await withLock(conversation_id, async (c) => {
      const rows = await q<Writeback>(`SELECT * FROM writebacks WHERE conversation_id = $1 AND status = 'pending' ORDER BY seq, created_at, idempotency_key`, [c.id])
      let link: string | null | undefined
      for (const w of rows) {
        const p: Proposal = w.action === 'rto' ? { rto: w.payload as any } : w.action === 'address' ? { address: w.payload as any }
          : w.action === 'payment-mode' ? { prepaid: true } : w.action === 'reattempt' ? { slot: { date: w.payload.date as string, slot: w.payload.slot as any } } : {}
        const step = w.action === 'opt-out' ? { action: w.action, payload: {}, event: 'OPTED_OUT', detail: 'Customer sent STOP' } : { ...stepsFor(p, false)[0], payload: w.payload }
        try {
          const r = await send(c, w.seq, step, 'agent')
          if (!r.ok) return
          link = r.shipment?.payment_link ?? link
          done++
          if (w.action === 'opt-out' || c.outcome === 'opt_out') continue
          c.outcome ??= outcomeOf(p)
          if (p.rto) c.outcome = 'rto'
          c.resolved_at = new Date()
          if (c.status === 'open' || c.status === 'needs_ops') c.status = c.state.booked || c.state.returned ? 'resolved' : 'open'
          if (c.status === 'resolved') { c.next_action_at = null; c.handoff_reason = null }
          await save(c)
          await addMessage(c, 'agent', `${say('delayed_done', c.language)} ${renderDone(p, c.ndr, c.language, new Date(), link)}`)
        } catch (e) {
          if (!(e instanceof TmsRejected)) throw e
          if (p.slot) c.state.booked = undefined
          if (p.rto) c.state.returned = false
          if (c.outcome !== 'opt_out') { c.status = 'needs_ops'; c.handoff_reason = `tms_rejected_${e.code.toLowerCase()}`; await save(c) }
        }
      }
    }).catch((e) => log('error', 'writeback.retry_failed', { reason: e }))
  }
  return done
}

// ---- Ops desk ------------------------------------------------------------------------------------

export async function takeOver(id: string, who: string) {
  return withLock(id, async (c) => {
    if (c.outcome === 'opt_out') throw new ApiError(409, 'This customer opted out')
    c.status = 'human'; c.assignee = who.slice(0, 60) || 'Ops'; c.next_action_at = null; c.state.proposal = null
    await save(c)
    await addEvent(c, 'HUMAN_TOOK_OVER', c.assignee, 'ops')
  })
}
export async function handBack(id: string) {
  return withLock(id, async (c) => {
    if (c.status !== 'human' && c.status !== 'needs_ops') throw new ApiError(409, 'The agent already has this chat')
    const finished = !!c.state.booked || !!c.state.returned
    c.status = finished ? 'resolved' : 'open'
    c.assignee = null; c.handoff_reason = null; c.state.misses = 0
    c.next_action_at = finished ? null : inMinutes(config.handoffAfterMin)
    await save(c)
    await addEvent(c, 'RETURNED_TO_AGENT', '', 'ops')
  })
}
export async function opsReply(id: string, text: string) {
  const body = text.trim().slice(0, 2000)
  if (!body) throw new ApiError(400, 'text is required')
  return withLock(id, async (c) => {
    if (c.outcome === 'opt_out') throw new ApiError(409, 'This customer opted out')
    if (c.status !== 'human') throw new ApiError(409, 'Take over the chat first')
    await addMessage(c, 'ops', body)
    await save(c)
  })
}
/** The desk books or returns through the same write path, so its actions are idempotent and on the timeline too. */
export async function opsAction(id: string, p: Proposal) {
  return withLock(id, async (c) => {
    if (c.outcome === 'opt_out') throw new ApiError(409, 'This customer opted out')
    if (p.slot && c.state.booked?.date === p.slot.date && c.state.booked.slot === p.slot.slot) throw new ApiError(409, 'This slot is already booked')
    c.state.seq += 1
    await save(c)
    let r: ApplyResult
    try { r = await applyProposal(c, p, c.state.seq, false, 'ops') } catch (e) {
      if (e instanceof TmsRejected) throw new ApiError(422, e.message)
      throw e
    }
    if (p.slot) { c.state.booked = p.slot; c.state.returned = false }
    if (p.rto) c.state.returned = true
    c.state.stage = 'done'; c.state.proposal = null
    if (r.ok) {
      c.outcome = p.rto ? 'rto' : c.outcome && c.outcome !== 'rto' && c.outcome !== 'close_politely' ? c.outcome : outcomeOf(p)
      c.resolved_at = new Date(); c.handoff_reason = null
      if (c.status !== 'human') { c.status = 'resolved'; c.next_action_at = null }
      await addMessage(c, 'agent', renderDone(p, c.ndr, c.language, new Date(), r.paymentLink))
    }
    await save(c)
    return r
  })
}
