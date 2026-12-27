import { cookies } from 'next/headers'
import { config } from './config'
import { ApiError } from './conversations'
import { safeEqual, sign } from './crypto'
import { log } from './log'
import { TmsRejected, TmsUnavailable } from './tms/client'

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/** Maps errors to status codes. Internal details go to the scrubbed log, not to the caller. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try { return await fn() } catch (e) {
    if (e instanceof ApiError) return json({ error: e.message }, e.status)
    if (e instanceof TmsRejected) return json({ error: `TMS: ${e.message}` }, [401, 404].includes(e.status) ? e.status : 422)
    if (e instanceof TmsUnavailable) return json({ error: 'The TMS is unavailable, try again' }, 503)
    log('error', 'request.failed', { reason: e })
    return json({ error: 'Internal error' }, 500)
  }
}

export async function readJson(req: Request): Promise<Record<string, any>> {
  const raw = await req.text()
  if (raw.length > 20_000) throw new ApiError(413, 'Body too large')
  try {
    const v = JSON.parse(raw)
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch {}
  throw new ApiError(400, 'Body must be a JSON object')
}

const COOKIE = 'ndr_ops'
const SESSION_MS = 12 * 3600_000
/** Local development is open. A deployment without a password stays locked, unless it is marked as an open demo. */
const open = () => config.opsDemoOpen || (!config.opsPassword && !config.isProduction)

export async function isOps(): Promise<boolean> {
  if (open()) return true
  const [exp, sig] = ((await cookies()).get(COOKIE)?.value ?? '').split('.')
  return !!sig && Number(exp) > Date.now() && safeEqual(sig, sign(`ops:${exp}:${config.opsPassword}`))
}
export async function requireOps() { if (!(await isOps())) throw new ApiError(401, 'Sign in to the ops console') }
export async function startSession() {
  const exp = String(Date.now() + SESSION_MS)
  ;(await cookies()).set(COOKIE, `${exp}.${sign(`ops:${exp}:${config.opsPassword}`)}`, { httpOnly: true, sameSite: 'strict', secure: config.isProduction, path: '/', maxAge: SESSION_MS / 1000 })
}
