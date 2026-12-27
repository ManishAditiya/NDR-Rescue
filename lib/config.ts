const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d)

export const config = {
  get tmsBaseUrl() { return (process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, '') },
  get tmsApiKey() { return process.env.TMS_API_KEY || '' },
  get databaseUrl() { return process.env.DATABASE_URL || process.env.POSTGRES_URL || '' },
  get isProduction() { return process.env.NODE_ENV === 'production' },
  /** Vercel keeps no disk between requests, so the embedded database lives in memory there. */
  get isServerless() { return !!process.env.VERCEL },
  get appSecret() {
    if (process.env.APP_SECRET) return process.env.APP_SECRET
    if (config.isProduction) throw new Error('APP_SECRET is not set')
    return 'local-development-only-secret'
  },
  get opsPassword() { return process.env.OPS_PASSWORD || '' },
  /** For a public demo on made-up customers. Never turn this on with real ones. */
  get opsDemoOpen() { return process.env.OPS_DEMO_OPEN === 'true' },
  get cronSecret() { return process.env.CRON_SECRET || '' },
  get webhookSecret() { return process.env.WEBHOOK_SECRET || '' },
  get evalHooks() { return process.env.EVAL_HOOKS_ENABLED === 'true' },
  get llmModel() { return process.env.LLM_MODEL || '' },
  get llmEnabled() { return !!process.env.ANTHROPIC_API_KEY && !!config.llmModel },
  /** USD per million tokens. Used only to report cost per rescued shipment. */
  get llmInputUsd() { return num(process.env.LLM_INPUT_USD_PER_MTOK, 4) },
  get llmOutputUsd() { return num(process.env.LLM_OUTPUT_USD_PER_MTOK, 20) },
  get reminderAfterMin() { return num(process.env.REMINDER_AFTER_MIN, 45) },
  get handoffAfterMin() { return num(process.env.HANDOFF_AFTER_MIN, 45) },
  get backlogCap() { return num(process.env.BACKLOG_OUTREACH_CAP, 40) },
  get waCostInr() { return num(process.env.WA_CONVERSATION_COST_INR, 0.15) },
  get usdInr() { return num(process.env.USD_INR, 90) },
  get rtoCostInr() { return num(process.env.RTO_COST_INR, 175) },
}

/** The TMS allows 30 requests a minute per key. Background work leaves headroom for live customers. */
export const TMS_LIMIT_PER_MIN = 30
export const TMS_BACKGROUND_LIMIT_PER_MIN = 20
