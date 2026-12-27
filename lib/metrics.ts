import { config } from './config'
import { kvGet, one, q } from './db'

const RESCUED = `('reattempt','address_update','prepaid')`

/** `source` limits the numbers to real traffic, simulated chats or grader runs. */
export async function metrics(source: string | null) {
  const where = source ? 'source = $1' : '$1::text IS NULL'
  const p = [source]
  const row = (await one<Record<'contacted' | 'replied' | 'resolved' | 'rescued' | 'rto' | 'opted_out' | 'with_ops' | 'waiting_for_ops' | 'within_30' | 'fresh' | 'llm_usd' | 'llm_calls', number> & { median_resolve_s: number | null }>(`
    SELECT count(*) FILTER (WHERE contacted_at IS NOT NULL)::int AS contacted,
      count(*) FILTER (WHERE first_reply_at IS NOT NULL)::int AS replied,
      count(*) FILTER (WHERE resolved_at IS NOT NULL AND contacted_at IS NOT NULL)::int AS resolved,
      count(*) FILTER (WHERE outcome IN ${RESCUED})::int AS rescued,
      count(*) FILTER (WHERE outcome = 'rto')::int AS rto,
      count(*) FILTER (WHERE outcome = 'opt_out')::int AS opted_out,
      count(*) FILTER (WHERE status IN ('needs_ops','human'))::int AS with_ops,
      count(*) FILTER (WHERE status = 'needs_ops')::int AS waiting_for_ops,
      count(*) FILTER (WHERE contacted_at - attempted_at <= interval '30 minutes')::int AS within_30,
      count(*) FILTER (WHERE created_at - attempted_at <= interval '24 hours' AND contacted_at IS NOT NULL)::int AS fresh,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - contacted_at)) FILTER (WHERE resolved_at IS NOT NULL AND contacted_at IS NOT NULL) AS median_resolve_s,
      coalesce(sum(llm_cost_usd),0)::float AS llm_usd, coalesce(sum(llm_calls),0)::int AS llm_calls
    FROM conversations WHERE ${where}`, p))!
  const byReason = await q<{ reason_code: string; contacted: number; rescued: number }>(`
    SELECT reason_code, count(*) FILTER (WHERE contacted_at IS NOT NULL)::int AS contacted, count(*) FILTER (WHERE outcome IN ${RESCUED})::int AS rescued
    FROM conversations WHERE ${where} GROUP BY reason_code ORDER BY 2 DESC, 1`, p)
  const byOutcome = await q<{ outcome: string; n: number }>(`SELECT outcome, count(*)::int AS n FROM conversations WHERE ${where} AND outcome IS NOT NULL GROUP BY outcome ORDER BY 2 DESC, 1`, p)
  const pending = (await one<{ n: number }>(`SELECT count(*)::int AS n FROM writebacks WHERE status = 'pending'`))!.n
  const known = (await one<{ n: number }>('SELECT count(*)::int AS n FROM ndr_events'))!.n
  const cost = row.contacted * config.waCostInr + row.llm_usd * config.usdInr
  return {
    ...row, byReason, byOutcome, pendingWritebacks: pending, ndrsKnown: known,
    rescuedPct: row.contacted ? (100 * row.rescued) / row.contacted : null,
    costInr: cost, costPerRescueInr: row.rescued ? cost / row.rescued : null,
    freightSavedInr: row.rescued * config.rtoCostInr,
    assumptions: { waCostInr: config.waCostInr, usdInr: config.usdInr, rtoCostInr: config.rtoCostInr },
    llm: config.llmEnabled ? config.llmModel : null,
    lastTick: (await kvGet<{ at: string }>('last_tick')) ?? null,
  }
}
