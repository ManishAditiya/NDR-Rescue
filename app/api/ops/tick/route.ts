import { handle, json, requireOps } from '@/lib/http'
import { tick } from '@/lib/worker'

export const maxDuration = 300
/** An open console keeps the feed moving between cron runs. */
export const POST = () => handle(async () => { await requireOps(); return json(await tick(25_000)) })
