import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { config } from './config'

const key = () => createHash('sha256').update(config.appSecret).digest()
export const sha = (s: string, len = 16) => createHash('sha256').update(s).digest('hex').slice(0, len)
export const newId = (bytes = 16) => randomBytes(bytes).toString('hex')

export function encrypt(plain: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64')
}

export function decrypt(sealed: string): string {
  const b = Buffer.from(sealed, 'base64')
  const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

/** Keyed hash, so a leaked opt-out table cannot be reversed by hashing every phone number. */
export const hashPii = (s: string) => createHmac('sha256', key()).update(s).digest('hex').slice(0, 32)
export const sign = (s: string) => createHmac('sha256', key()).update(s).digest('hex')

export function safeEqual(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}
