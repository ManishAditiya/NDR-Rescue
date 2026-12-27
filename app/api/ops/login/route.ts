import { config } from '@/lib/config'
import { ApiError } from '@/lib/conversations'
import { safeEqual } from '@/lib/crypto'
import { one, q } from '@/lib/db'
import { handle, json, readJson, startSession } from '@/lib/http'

export const POST = (req: Request) => handle(async () => {
  if (!config.opsPassword) throw new ApiError(503, 'OPS_PASSWORD is not set on this deployment')
  const ip = (req.headers.get('x-forwarded-for') ?? 'local').split(',')[0]
  const key = `login:${ip}:${Math.floor(Date.now() / 60_000)}`
  const row = await one<{ n: number }>(
    `INSERT INTO kv (key, value) VALUES ($1, '1'::jsonb) ON CONFLICT (key) DO UPDATE SET value = to_jsonb((kv.value)::text::int + 1) RETURNING (value)::text::int AS n`, [key])
  if ((row?.n ?? 0) > 10) throw new ApiError(429, 'Too many attempts, wait a minute')
  const { password } = await readJson(req)
  if (typeof password !== 'string' || !safeEqual(password, config.opsPassword)) throw new ApiError(401, 'Wrong password')
  await q(`DELETE FROM kv WHERE key LIKE 'login:%' AND updated_at < now() - interval '1 hour'`)
  await startSession()
  return json({ ok: true })
})
