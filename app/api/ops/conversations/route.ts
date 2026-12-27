import { q } from '@/lib/db'
import { handle, json, requireOps } from '@/lib/http'

const COLUMNS: Record<string, string> = { reason: 'reason_code', brand: 'brand', language: 'language', source: 'source', outcome: 'outcome' }
/** The console's queues; any other value is one exact status. */
const QUEUE: Record<string, string[]> = { desk: ['needs_ops', 'human'], done: ['resolved', 'closed'] }
const PAGE = 50

export const GET = (req: Request) => handle(async () => {
  await requireOps()
  const sp = new URL(req.url).searchParams
  const where: string[] = []
  const params: unknown[] = []
  for (const [key, column] of Object.entries(COLUMNS)) {
    const v = sp.get(key)
    if (v) { params.push(v); where.push(`${column} = $${params.length}`) }
  }
  const search = sp.get('q')?.trim()
  if (search) { params.push(`%${search}%`); where.push(`(awb ILIKE $${params.length} OR ndr->'customer'->>'name' ILIKE $${params.length})`) }
  const every = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const everyParams = [...params]
  const status = sp.get('status')
  if (status) { params.push(QUEUE[status] ?? [status]); where.push(`status = ANY($${params.length}::text[])`) }
  const filter = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const page = Math.max(1, Number(sp.get('page')) || 1)
  const [rows, total, counts] = await Promise.all([
    q(`SELECT id, awb, brand, reason_code, city, language, status, outcome, handoff_reason, source, attempted_at, contacted_at, updated_at,
         ndr->'customer'->>'name' AS customer,
         (SELECT text FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message
       FROM conversations c ${filter}
       ORDER BY (status = 'needs_ops') DESC, (status = 'human') DESC, updated_at DESC LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, params),
    q<{ n: number }>(`SELECT count(*)::int AS n FROM conversations ${filter}`, params),
    q<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM conversations ${every} GROUP BY status`, everyParams),
  ])
  return json({ counts: Object.fromEntries(counts.map((c) => [c.status, c.n])), rows, total: total[0].n, page, pages: Math.max(1, Math.ceil(total[0].n / PAGE)) })
})
