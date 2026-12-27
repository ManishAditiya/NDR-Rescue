import { config } from './config'
import { newId } from './crypto'
import { followUp, retryWritebacks, startConversation, tmsFor } from './conversations'
import { kvGet, kvSet, one, q } from './db'
import { log } from './log'
import { TmsUnavailable } from './tms/client'
import type { NdrEvent } from './tms/types'

const PER_PAGE = 50 // The TMS ignores larger values.
interface Cursor { sweepPage: number; lastPage: number; sweeps: number; lastSweepAt: string | null }

export async function saveNdr(ndr: NdrEvent, demo = false) {
  await q(`INSERT INTO ndr_events (ndr_id, awb, brand, reason_code, attempted_at, data, demo) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)
           ON CONFLICT (ndr_id) DO UPDATE SET data = EXCLUDED.data, attempted_at = EXCLUDED.attempted_at`,
    [ndr.ndr_id, ndr.awb, ndr.brand, ndr.reason_code, ndr.attempted_at, JSON.stringify(ndr), demo])
}

/**
 * New failures are appended to the last page of the feed, 40 pages in, so every run reads the tail first.
 * A slow sweep from page 1 fills in history and catches rows that moved to an earlier page when others closed.
 */
export async function syncNdrs(deadline: number, sweepPages = 3): Promise<{ seen: number }> {
  const tms = tmsFor(config.tmsApiKey, { lane: 'background', until: deadline })
  const cur: Cursor = (await kvGet<Cursor>('ndr_cursor')) ?? { sweepPage: 1, lastPage: 1, sweeps: 0, lastSweepAt: null }
  let seen = 0
  const read = async (page: number) => {
    const res = await tms.listNdr(page)
    for (const n of res.data) await saveNdr(n)
    seen += res.data.length
    cur.lastPage = Math.max(1, Math.ceil(res.total / PER_PAGE))
    return res
  }
  try {
    let tail = cur.lastPage
    await read(tail)
    while (cur.lastPage > tail && Date.now() < deadline) await read(++tail)
    if (cur.lastPage < tail) await read(cur.lastPage)
    const idle = cur.sweepPage === 1 && cur.lastSweepAt && Date.now() - Date.parse(cur.lastSweepAt) < 15 * 60_000
    for (let i = 0; !idle && i < sweepPages && Date.now() < deadline; i++) {
      const res = await read(cur.sweepPage)
      if (res.next_page) cur.sweepPage = res.next_page
      else { cur.sweepPage = 1; cur.sweeps++; cur.lastSweepAt = new Date().toISOString(); break }
    }
  } finally { await kvSet('ndr_cursor', cur) }
  return { seen }
}

/** Freshest failures first, because the promise is a message within 30 minutes of the failed attempt. */
export async function reachOut(deadline: number, limit = 40): Promise<number> {
  const tms = tmsFor(config.tmsApiKey, { lane: 'background', until: deadline })
  const old = Number((await one<{ n: number }>(`SELECT count(*)::int AS n FROM conversations WHERE source = 'live' AND attempted_at < created_at - interval '24 hours'`))?.n ?? 0)
  const due = await q<{ data: NdrEvent; stale: boolean }>(
    `SELECT e.data, e.attempted_at < now() - interval '24 hours' AS stale FROM ndr_events e
     WHERE NOT e.demo AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.ndr_id = e.ndr_id AND c.source <> 'eval')
     ORDER BY e.attempted_at DESC LIMIT $1`, [limit])
  let backlog = Math.max(0, config.backlogCap - old)
  let started = 0
  for (const { data, stale } of due) {
    if (Date.now() > deadline || (stale && backlog-- <= 0)) break
    await startConversation({ ndr: data, shipment: await tms.shipment(data.awb), apiKey: config.tmsApiKey, source: 'live' })
    started++
  }
  return started
}

/** One worker run. Safe to call from the cron, the webhook and the console together: only one holds the lease. */
export async function tick(budgetMs = 45_000): Promise<Record<string, unknown>> {
  if (!config.tmsApiKey) return { skipped: 'TMS_API_KEY is not set' }
  const lease = newId(6)
  const got = await one(
    `INSERT INTO kv (key, value) VALUES ('tick_lease', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
     WHERE (kv.value->>'until')::bigint < $2 RETURNING key`,
    [JSON.stringify({ lease, until: Date.now() + budgetMs + 60_000 }), Date.now()])
  if (!got) return { skipped: 'another run is active' }
  const deadline = Date.now() + budgetMs
  const out: Record<string, unknown> = {}
  const step = async (name: string, fn: () => Promise<unknown>) => {
    if (Date.now() > deadline) return
    try { out[name] = await fn() } catch (e) {
      const wait = e instanceof TmsUnavailable // Normal under load: the next run carries on from the saved cursor.
      out[name] = wait ? 'waiting for the TMS' : 'failed'
      log(wait ? 'warn' : 'error', `worker.${name}`, { reason: e })
    }
  }
  try {
    await step('writebacks', () => retryWritebacks())
    await step('followUps', async () => {
      const due = await q<{ id: string }>(`SELECT id FROM conversations WHERE status = 'open' AND next_action_at <= now() ORDER BY next_action_at LIMIT 50`)
      let n = 0
      for (const { id } of due) { if (Date.now() > deadline) break; if ((await followUp(id)) !== 'skipped') n++ }
      return n
    })
    await step('sync', () => syncNdrs(deadline))
    await step('contacted', () => reachOut(deadline))
  } finally {
    await q(`UPDATE kv SET value = '{"until":0}'::jsonb WHERE key = 'tick_lease' AND value->>'lease' = $1`, [lease])
    await kvSet('last_tick', { at: new Date().toISOString(), ...out })
  }
  return out
}

/** The webhook body is not trusted: it only tells us which shipment to fetch with our own key. */
export async function ingestByAwb(awb: string): Promise<string | null> {
  const tms = tmsFor(config.tmsApiKey, { budgetMs: 25_000 })
  const ndr = await tms.findNdr(awb)
  if (!ndr) return null
  await saveNdr(ndr)
  const { conversation } = await startConversation({ ndr, shipment: await tms.shipment(awb), apiKey: config.tmsApiKey, source: 'live' })
  return conversation.id
}
