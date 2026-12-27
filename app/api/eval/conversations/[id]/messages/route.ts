import { config } from '@/lib/config'
import { ApiError, getConversation, receiveMessage } from '@/lib/conversations'
import { handle, json, readJson } from '@/lib/http'

export const maxDuration = 300

export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => handle(async () => {
  if (!config.evalHooks) throw new ApiError(404, 'Not found')
  const { id } = await params
  const { text } = await readJson(req)
  if (typeof text !== 'string') throw new ApiError(400, 'text is required')
  if ((await getConversation(id)).source !== 'eval') throw new ApiError(404, 'Conversation not found')
  return json({ messages: (await receiveMessage(id, text)).map((m) => ({ text: m.text })) })
})
