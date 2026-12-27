import { config } from '@/lib/config'
import { ApiError, startConversation, tmsFor } from '@/lib/conversations'
import { handle, json, readJson } from '@/lib/http'

export const maxDuration = 300

export const POST = (req: Request) => handle(async () => {
  if (!config.evalHooks) throw new ApiError(404, 'Not found')
  const { awb, tms_api_key } = await readJson(req)
  if (typeof awb !== 'string' || !awb || typeof tms_api_key !== 'string' || !tms_api_key) throw new ApiError(400, 'awb and tms_api_key are required')
  const tms = tmsFor(tms_api_key)
  const [ndr, shipment] = await Promise.all([tms.findNdr(awb), tms.shipment(awb)])
  if (!ndr) throw new ApiError(404, 'No NDR for this awb')
  const { conversation, messages } = await startConversation({ ndr, shipment, apiKey: tms_api_key, source: 'eval' })
  return json({ conversation_id: conversation.id, messages: messages.filter((m) => m.role === 'agent').map((m) => ({ text: m.text })) }, 201)
})
