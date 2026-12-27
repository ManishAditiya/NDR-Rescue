import { getConversation, getMessages, receiveMessage } from '@/lib/conversations'
import { kvGet, q } from '@/lib/db'
import { handle, json, readJson } from '@/lib/http'

export const maxDuration = 300
type Ctx = { params: Promise<{ id: string }> }

/** The 128-bit conversation id is the customer's access token, as in a delivery-tracking link. */
export const GET = (req: Request, { params }: Ctx) => handle(async () => {
  const c = await getConversation((await params).id)
  const after = Number(new URL(req.url).searchParams.get('after')) || 0
  const call = await kvGet<{ at: number }>(`call:${c.id}`)
  return json({
    brand: c.brand, language: c.language, optedOut: c.outcome === 'opt_out', human: c.status === 'human',
    call: !!call && Date.now() - call.at < 90_000 && c.outcome !== 'opt_out',
    messages: (await getMessages(c.id, after)).map((m) => ({ ...m, role: m.role === 'customer' ? 'customer' : 'agent', by: m.role })),
  })
})

export const POST = (req: Request, { params }: Ctx) => handle(async () => {
  const { id } = await params
  const body = await readJson(req)
  if (body.type === 'call_ended' || body.type === 'call_answered') {
    const c = await getConversation(id)
    if (body.type === 'call_answered' && c.outcome !== 'opt_out') {
      await q(`INSERT INTO timeline (conversation_id, awb, type, actor) VALUES ($1, $2, 'VOICE_CALL_ANSWERED', 'customer')`, [c.id, c.awb])
    }
    await q('DELETE FROM kv WHERE key = $1', [`call:${c.id}`])
    return json({ ok: true })
  }
  const messages = await receiveMessage(id, String(body.text ?? ''), {
    channel: body.channel === 'voice' ? 'voice' : 'chat', clientId: typeof body.client_id === 'string' ? body.client_id.slice(0, 64) : undefined,
  })
  return json({ messages })
})
