import { TMS_BACKGROUND_LIMIT_PER_MIN, TMS_LIMIT_PER_MIN } from '../config'
import { newId } from '../crypto'
import { one, q } from '../db'

export type Lane = 'interactive' | 'background'
const WINDOW = 60_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Sliding-window limiter shared through Postgres, because serverless instances share no memory
 * and the TMS counts requests per key, not per instance. One UPDATE both checks and takes a slot.
 *
 * Everything is computed from the row being updated (r). When two callers collide, Postgres makes the second wait and
 * then recomputes these expressions on the new row. A subquery over the table would be read from the old snapshot instead.
 */
const recent = `(SELECT coalesce(array_agg(x ORDER BY x), '{}') FROM unnest(r.stamps) x WHERE x > $3)`
const free = `((SELECT count(*) FROM unnest(r.stamps) x WHERE x > $3) < $4 AND r.blocked_until <= $2)`

export async function acquire(tenant: string, lane: Lane, deadline: number): Promise<boolean> {
  const limit = lane === 'interactive' ? TMS_LIMIT_PER_MIN : TMS_BACKGROUND_LIMIT_PER_MIN
  const token = newId(8)
  await q('INSERT INTO tms_rate (tenant) VALUES ($1) ON CONFLICT DO NOTHING', [tenant])
  for (;;) {
    const now = Date.now()
    const row = await one<{ granted: string | null; oldest: number | null; blocked_until: number }>(
      `UPDATE tms_rate r SET
         stamps = CASE WHEN ${free} THEN ${recent} || $2::bigint ELSE ${recent} END,
         granted = CASE WHEN ${free} THEN $5 ELSE r.granted END
       WHERE r.tenant = $1
       RETURNING r.granted, r.stamps[1] AS oldest, r.blocked_until`,
      [tenant, now, now - WINDOW, limit, token],
    )
    if (row?.granted === token) return true
    const wait = Math.max(Number(row?.blocked_until ?? 0) - now, Number(row?.oldest ?? now) + WINDOW - now, 100)
    if (now + wait > deadline) return false
    await sleep(Math.min(wait, 2_000) + Math.random() * 100)
  }
}

/** After a 429 every instance holds off until Retry-After, not only the one that was refused. */
export async function block(tenant: string, ms: number) {
  await q('UPDATE tms_rate SET blocked_until = greatest(blocked_until, $2) WHERE tenant = $1', [tenant, Date.now() + ms])
}
