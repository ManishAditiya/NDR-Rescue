import { addEvent, ApiError, followUp, getConversation, getMessages, handBack, opsAction, opsReply, takeOver } from '@/lib/conversations'
import { kvSet, q } from '@/lib/db'
import { handle, json, readJson, requireOps } from '@/lib/http'
import { maskPhone } from '@/lib/pii'
import { fitToPolicy, SLOTS, type Slot } from '@/lib/time'

export const maxDuration = 300
type Ctx = { params: Promise<{ id: string }> }

export const GET = (_req: Request, { params }: Ctx) => handle(async () => {
  await requireOps()
  const c = await getConversation((await params).id)
  const [messages, timeline, writebacks] = await Promise.all([
    getMessages(c.id),
    q('SELECT id, type, detail, actor, at FROM timeline WHERE conversation_id = $1 ORDER BY id', [c.id]),
    q('SELECT action, payload, status, attempts, error, idempotency_key, updated_at FROM writebacks WHERE conversation_id = $1 ORDER BY created_at', [c.id]),
  ])
  const fixed = writebacks.findLast((w) => w.action === 'address' && w.status === 'done')?.payload
  const { tms_key_enc, customer_hash, ndr, state, ...rest } = c
  return json({
    ...rest, booked: state.booked ?? null, reminderSent: !!c.reminder_sent_at,
    customer: { name: ndr.customer.name, phone: maskPhone(ndr.customer.phone) }, address: fixed ?? ndr.address, addressChanged: !!fixed, items: ndr.items,
    cod_amount: ndr.cod_amount, attempt_no: ndr.attempt_no, courier_remark: ndr.courier_remark, messages, timeline, writebacks,
  })
})

export const POST = (req: Request, { params }: Ctx) => handle(async () => {
  await requireOps()
  const { id } = await params
  const b = await readJson(req)
  switch (b.action) {
    case 'takeover': await takeOver(id, String(b.who || 'Ops desk')); break
    case 'handback': await handBack(id); break
    case 'reply': await opsReply(id, String(b.text ?? '')); break
    case 'follow_up': return json({ result: await followUp(id, true) })
    case 'reattempt': {
      if (!/^\d{4}-\d\d-\d\d$/.test(b.date) || !SLOTS.includes(b.slot)) throw new ApiError(400, 'Choose a date and a slot')
      const fit = fitToPolicy(b.date, b.slot as Slot, new Date())
      if (fit.adjusted || fit.date !== b.date) throw new ApiError(422, 'Pick a day from today to 3 days ahead, not a Sunday, with the slot still open')
      return json(await opsAction(id, { slot: { date: b.date, slot: b.slot } }))
    }
    case 'rto': return json(await opsAction(id, { rto: { reason: 'Return confirmed by the ops desk' } }))
    case 'call': {
      const c = await getConversation(id)
      if (c.outcome === 'opt_out') throw new ApiError(409, 'This customer opted out')
      // The agent answers the call, so it needs the chat back first.
      if (c.status === 'human' || c.status === 'needs_ops') await handBack(id)
      await kvSet(`call:${id}`, { at: Date.now() })
      await addEvent(c, 'VOICE_CALL_PLACED', 'Ringing on the customer screen', 'ops')
      break
    }
    default: throw new ApiError(400, 'Unknown action')
  }
  return json({ ok: true })
})
