import { config } from '@/lib/config'
import { q } from '@/lib/db'
import { json } from '@/lib/http'

export const dynamic = 'force-dynamic'
/** Says which parts are configured, never their values. */
export async function GET() {
  let database = false
  try { await q('SELECT 1'); database = true } catch {}
  const checks = {
    database, database_permanent: !!config.databaseUrl || !config.isServerless, app_secret: !config.isProduction || !!process.env.APP_SECRET, tms_key: !!config.tmsApiKey, ops_access: !!config.opsPassword || config.opsDemoOpen,
    cron_secret: !!config.cronSecret, eval_hooks: config.evalHooks, llm: config.llmEnabled,
  }
  const ok = database && checks.app_secret
  return json({ ok, checks }, ok ? 200 : 503)
}
