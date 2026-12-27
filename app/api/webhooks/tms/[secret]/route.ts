import { config } from '@/lib/config'
import { ApiError } from '@/lib/conversations'
import { safeEqual } from '@/lib/crypto'
import { handle, json, readJson } from '@/lib/http'
import { ingestByAwb } from '@/lib/worker'

export const maxDuration = 60

/** The payload shape is undocumented, so look for the AWB wherever it is. */
const findAwb = (v: any, depth = 0): string | null => {
  if (!v || typeof v !== 'object' || depth > 4) return null
  if (typeof v.awb === 'string' && /^[A-Za-z0-9]{6,40}$/.test(v.awb)) return v.awb
  for (const x of Object.values(v)) { const hit = findAwb(x, depth + 1); if (hit) return hit }
  return null
}

export const POST = (req: Request, { params }: { params: Promise<{ secret: string }> }) => handle(async () => {
  if (!config.webhookSecret || !safeEqual((await params).secret, config.webhookSecret)) throw new ApiError(404, 'Not found')
  const awb = findAwb(await readJson(req))
  if (!awb) throw new ApiError(400, 'No awb in the event')
  return json({ received: true, conversation: !!(await ingestByAwb(awb)) })
})
