import { config } from '@/lib/config'
import { ApiError, receiveMessage, startConversation, tmsFor } from '@/lib/conversations'
import { newId } from '@/lib/crypto'
import { handle, json, readJson, requireOps } from '@/lib/http'
import { REASONS } from '@/lib/tms/types'
import { saveNdr } from '@/lib/worker'
import samples from '@/data/demo_customers.json'

export const maxDuration = 300

/** Creates a fresh NDR in the sandbox and opens its chat. With `play`, a scripted customer answers. */
export const POST = (req: Request) => handle(async () => {
  await requireOps()
  if (!config.tmsApiKey) throw new ApiError(503, 'TMS_API_KEY is not set on this deployment')
  const b = await readJson(req)
  const script = b.play ? samples[Math.abs(Math.trunc(Number(b.index) || 0)) % samples.length] : null
  const reason = script?.reason_code ?? (REASONS.includes(b.reason_code) ? b.reason_code : 'CUSTOMER_NOT_REACHABLE')
  const language = script?.language ?? (['en', 'hi', 'hinglish', 'ta'].includes(b.language) ? b.language : 'en')
  const name = String(script?.name ?? b.customer_name ?? 'Test Customer').slice(0, 60)
  const tms = tmsFor(config.tmsApiKey)
  const ndr = await tms.createTestNdr({ reason_code: reason, language, customer_name: name }, `demo:${newId(8)}`)
  await saveNdr(ndr, true)
  const { conversation } = await startConversation({ ndr, shipment: await tms.shipment(ndr.awb), apiKey: config.tmsApiKey, source: 'demo' })
  for (const turn of script?.turns ?? []) await receiveMessage(conversation.id, turn)
  return json({ id: conversation.id, awb: ndr.awb }, 201)
})
