import { maskPii } from './pii'

const SECRET_KEYS = /(key|token|secret|password|authorization|phone|address|line1|landmark|pincode|name|text|body)/i

function scrub(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return maskPii(value.replace(/tms_[A-Za-z0-9_-]+/g, '[KEY]'))
  if (value instanceof Error) return scrub(value.message)
  if (Array.isArray(value)) return depth > 3 ? '[…]' : value.map((v) => scrub(v, depth + 1))
  if (value && typeof value === 'object') {
    if (depth > 3) return '[…]'
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '[REDACTED]' : scrub(v, depth + 1)]),
    )
  }
  return value
}

/** Structured JSON logs. Every field is scrubbed, so a careless call site cannot leak customer data. */
export function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown> = {}) {
  if (process.env.LOG_LEVEL === 'silent') return
  console[level](JSON.stringify({ at: new Date().toISOString(), level, event, ...(scrub(fields) as object) }))
}
export { scrub }
