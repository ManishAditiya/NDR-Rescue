import fs from 'node:fs'
import path from 'node:path'
import { config } from './config'

type Row = Record<string, any>
interface Driver {
  query(sql: string, params?: unknown[]): Promise<Row[]>
  exec(sql: string): Promise<void>
  close(): Promise<void>
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS ndr_events (
  ndr_id text PRIMARY KEY, awb text NOT NULL, brand text NOT NULL, reason_code text NOT NULL,
  attempted_at timestamptz NOT NULL, data jsonb NOT NULL, demo boolean NOT NULL DEFAULT false,
  first_seen_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS ndr_events_attempted ON ndr_events (attempted_at DESC);
CREATE TABLE IF NOT EXISTS conversations (
  id text PRIMARY KEY, source text NOT NULL, tenant text NOT NULL, ndr_id text NOT NULL, awb text NOT NULL,
  brand text NOT NULL, reason_code text NOT NULL, city text NOT NULL, language text NOT NULL,
  status text NOT NULL, outcome text, handoff_reason text, assignee text,
  ndr jsonb NOT NULL, state jsonb NOT NULL, tms_key_enc text NOT NULL, customer_hash text NOT NULL,
  attempted_at timestamptz NOT NULL, contacted_at timestamptz, first_reply_at timestamptz, last_inbound_at timestamptz,
  reminder_sent_at timestamptz, next_action_at timestamptz, resolved_at timestamptz,
  llm_calls int NOT NULL DEFAULT 0, llm_cost_usd double precision NOT NULL DEFAULT 0,
  lock_token text, lock_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS one_live_conversation_per_ndr ON conversations (tenant, ndr_id) WHERE source <> 'eval';
CREATE INDEX IF NOT EXISTS conversations_due ON conversations (next_action_at) WHERE next_action_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS conversations_updated ON conversations (updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id bigserial PRIMARY KEY, conversation_id text NOT NULL REFERENCES conversations(id), role text NOT NULL,
  text text NOT NULL, client_id text, channel text NOT NULL DEFAULT 'chat', created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS messages_conversation ON messages (conversation_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS messages_client_id ON messages (conversation_id, client_id) WHERE client_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS timeline (
  id bigserial PRIMARY KEY, conversation_id text NOT NULL REFERENCES conversations(id), awb text NOT NULL,
  type text NOT NULL, detail text NOT NULL DEFAULT '', actor text NOT NULL DEFAULT 'agent', at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS timeline_conversation ON timeline (conversation_id, id);
CREATE TABLE IF NOT EXISTS writebacks (
  idempotency_key text PRIMARY KEY, conversation_id text NOT NULL REFERENCES conversations(id), awb text NOT NULL,
  seq int NOT NULL, action text NOT NULL, payload jsonb NOT NULL, status text NOT NULL DEFAULT 'pending',
  attempts int NOT NULL DEFAULT 0, error text, response jsonb, actor text NOT NULL DEFAULT 'agent',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, seq, action));
CREATE INDEX IF NOT EXISTS writebacks_pending ON writebacks (updated_at) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS opt_outs (customer_hash text PRIMARY KEY, awb text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS pincodes (pincode text PRIMARY KEY, serviceable boolean NOT NULL, checked_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS tms_rate (tenant text PRIMARY KEY, stamps bigint[] NOT NULL DEFAULT '{}', blocked_until bigint NOT NULL DEFAULT 0, granted text);
CREATE TABLE IF NOT EXISTS brand_configs (brand text PRIMARY KEY, config jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
`

async function connect(): Promise<Driver> {
  if (config.databaseUrl) {
    const { default: pg } = await import('pg')
    pg.types.setTypeParser(20, Number)
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5, idleTimeoutMillis: 10_000 })
    pool.on('error', () => {})
    const driver: Driver = {
      query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
      exec: async (sql) => { await pool.query(sql) },
      close: () => pool.end(),
    }
    // Serverless instances can cold-start together, so only one runs the DDL at a time.
    await driver.exec(`BEGIN; SELECT pg_advisory_xact_lock(726001); ${SCHEMA} COMMIT;`)
    return driver
  }
  const { PGlite } = await import('@electric-sql/pglite')
  // Without DATABASE_URL a serverless demo keeps its data in memory, so it is lost when the instance restarts.
  const dir = process.env.PGLITE_DIR || (config.isServerless ? 'memory://' : path.join(process.cwd(), '.data', 'pg'))
  if (dir !== 'memory://') fs.mkdirSync(dir, { recursive: true })
  const lite = await PGlite.create(dir)
  await lite.exec(SCHEMA)
  return {
    query: async (sql, params) => (await lite.query<Row>(sql, params as any[])).rows,
    exec: async (sql) => { await lite.exec(sql) },
    close: () => lite.close(),
  }
}

const g = globalThis as unknown as { __ndrDb?: Promise<Driver> }
function driver() {
  g.__ndrDb ??= connect().catch((e) => { g.__ndrDb = undefined; throw e })
  return g.__ndrDb
}

export async function q<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await (await driver()).query(sql, params)) as T[]
}
export const one = async <T = Row>(sql: string, params: unknown[] = []): Promise<T | undefined> => (await q<T>(sql, params))[0]
export async function closeDb() { if (g.__ndrDb) { await (await g.__ndrDb).close(); g.__ndrDb = undefined } }

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await one<{ value: T }>('SELECT value FROM kv WHERE key = $1', [key]))?.value
}
export async function kvSet(key: string, value: unknown) {
  await q(`INSERT INTO kv (key, value) VALUES ($1, $2::jsonb)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(value)])
}
