import { config } from '../config'
import { sha } from '../crypto'
import { one, q } from '../db'
import { log } from '../log'
import { acquire, block, type Lane } from './limiter'
import type { NdrEvent, NdrPage, Shipment, WriteAction } from './types'

/** The TMS understood the request and said no. Retrying the same thing will not help. */
export class TmsRejected extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}
/** The TMS could not be reached in time. For a write, the outcome is unknown. */
export class TmsUnavailable extends Error {}

export interface TmsOptions { lane?: Lane; budgetMs?: number; /** Absolute time after which no request may still be running. */ until?: number; timeoutMs?: number; baseDelayMs?: number; fetchImpl?: typeof fetch }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class TmsClient {
  readonly tenant: string
  constructor(private apiKey: string, private opts: TmsOptions = {}) { this.tenant = sha(`${config.tmsBaseUrl}|${apiKey}`) }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    const { lane = 'interactive', budgetMs = 100_000, until = Infinity, timeoutMs = 12_000, baseDelayMs = 250, fetchImpl = fetch } = this.opts
    const deadline = Math.min(Date.now() + budgetMs, until)
    let last = 'no attempt made'
    for (let attempt = 1; Date.now() < deadline; attempt++) {
      if (!(await acquire(this.tenant, lane, deadline))) { last = 'rate limit budget exhausted'; break }
      try {
        const res = await fetchImpl(config.tmsBaseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json',
            ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(Math.min(timeoutMs, Math.max(1, deadline - Date.now()))),
        })
        const raw = await res.text()
        if (res.status === 429) {
          const wait = (Number(res.headers.get('retry-after')) || 2) * 1000
          await block(this.tenant, wait)
          last = 'HTTP 429'
          continue
        }
        if (res.status >= 500 || res.status === 408) throw new Error(`HTTP ${res.status}`)
        const json = JSON.parse(raw)
        if (res.ok) return json as T
        throw new TmsRejected(res.status, json?.error?.code ?? `HTTP_${res.status}`, json?.error?.message ?? 'Rejected')
      } catch (e) {
        if (e instanceof TmsRejected) throw e
        // 5xx, dropped connection, timeout or a cut-off body. A write may have gone through, which is
        // why every write carries an Idempotency-Key and why the retry below reuses the same one.
        last = e instanceof Error ? e.message : String(e)
        log('warn', 'tms.retry', { method, route: path.replace(/DLV\w+/, ':awb'), attempt, reason: last })
        await sleep(Math.min(baseDelayMs * 2 ** (attempt - 1), 5_000) * (0.5 + Math.random()))
      }
    }
    throw new TmsUnavailable(last)
  }

  listNdr(page: number, status = 'open') { return this.request<NdrPage>('GET', `/v1/ndr?status=${status}&page=${page}&per_page=50`) }
  async findNdr(awb: string): Promise<NdrEvent | undefined> {
    return (await this.request<NdrPage>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`)).data[0]
  }
  shipment(awb: string) { return this.request<Shipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`) }
  write(awb: string, action: WriteAction, payload: unknown, idempotencyKey: string) {
    if (!idempotencyKey) throw new Error('TMS writes need an idempotency key')
    return this.request<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/${action}`, payload, idempotencyKey)
  }
  registerWebhook(url: string) { return this.request<{ url: string }>('POST', '/v1/webhooks', { url }) }
  createTestNdr(input: { reason_code: string; language: string; customer_name: string }, idempotencyKey: string) {
    return this.request<NdrEvent>('POST', '/v1/sandbox/ndr', input, idempotencyKey)
  }

  /** Serviceability changes rarely, so a day's cache saves the scarce request budget. */
  async isServiceable(pincode: string): Promise<boolean> {
    if (!/^[1-9]\d{5}$/.test(pincode)) return false
    const hit = await one<{ serviceable: boolean }>(
      `SELECT serviceable FROM pincodes WHERE pincode = $1 AND checked_at > now() - interval '1 day'`, [pincode])
    if (hit) return hit.serviceable
    const res = await this.request<{ valid: boolean; serviceable: boolean }>('GET', `/v1/pincodes/${pincode}`)
    const ok = res.valid && res.serviceable
    await q(`INSERT INTO pincodes (pincode, serviceable) VALUES ($1, $2)
             ON CONFLICT (pincode) DO UPDATE SET serviceable = EXCLUDED.serviceable, checked_at = now()`, [pincode, ok])
    return ok
  }
}
