import { config } from '@/lib/config'
import { ApiError } from '@/lib/conversations'
import { safeEqual } from '@/lib/crypto'
import { handle, json } from '@/lib/http'
import { tick } from '@/lib/worker'

export const maxDuration = 300
export const GET = (req: Request) => handle(async () => {
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '')
  if (!config.cronSecret || !safeEqual(given, config.cronSecret)) throw new ApiError(401, 'Unauthorized')
  return json(await tick(100_000))
})
