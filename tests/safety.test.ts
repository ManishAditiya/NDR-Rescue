import { describe, expect, test } from 'vitest'
import { ALL_COPY } from '../lib/agent/replies'
import { LANGS } from '../lib/agent/text'
import { scrub } from '../lib/log'
import { looksLikeAddress, maskPii } from '../lib/pii'
import { decrypt, encrypt } from '../lib/crypto'
import { fitToPolicy } from '../lib/time'

const ndr = { awb: 'DLV7540100000', customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: null }, address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' } }

describe('PII', () => {
  test('phone, pincode, name, address, email and AWB are masked', () => {
    const out = maskPii('Kavya here, 108, Civil Lines 400 013, call +91 91670 21521 or k@x.in about DLV7540100000', ndr)
    for (const leak of ['Kavya', 'Civil', '400', '91670', '21521', 'k@x', 'DLV754']) expect(out).not.toContain(leak)
  })
  test('Hindi digits are masked too', () => expect(maskPii('९१६७०२१५२१')).toBe('[PHONE]'))
  test('address-like text is held back from the LLM', () => {
    for (const t of ['Flat 302 near SBI', 'मकान 14', 'முகவரி மாறியது', 'pin 400021']) expect(looksLikeAddress(t)).toBe(true)
    expect(looksLikeAddress('kuch samajh nahi aa raha')).toBe(false)
  })
  test('logs are scrubbed by key and by value', () => {
    const s = JSON.stringify(scrub({ phone: '9167021521', note: 'call 9167021521, key tms_abc123', nested: { line1: '108, Civil Lines' }, err: new Error('failed for 400013') }))
    for (const leak of ['9167021521', 'tms_abc123', 'Civil', '400013']) expect(s).not.toContain(leak)
  })
})

describe('promises', () => {
  test('no reply in any language offers money, and every language is present', () => {
    for (const [key, copy] of Object.entries(ALL_COPY)) for (const l of LANGS) {
      expect(copy[l], `${key}.${l}`).toBeTruthy()
      if (key.startsWith('no_promise')) { expect(copy[l]).toMatch(/cannot|नहीं|nahi|முடியாது/); continue }
      expect(copy[l], `${key}.${l}`).not.toMatch(/refund|discount|cashback|free|% off|छूट|रिफंड|मुफ्त|मुफ़्त|தள்ளுபடி|இலவச/i)
    }
  })
  test('placeholders match across languages', () => {
    const holes = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join()
    for (const [key, copy] of Object.entries(ALL_COPY)) for (const l of LANGS) expect(holes(copy[l]), `${key}.${l}`).toBe(holes(copy.en))
  })
})

test('encryption round-trips and detects tampering', () => {
  const sealed = encrypt('tms_secret')
  expect(decrypt(sealed)).toBe('tms_secret')
  const bytes = Buffer.from(sealed, 'base64'); bytes[bytes.length - 1] ^= 1
  expect(() => decrypt(bytes.toString('base64'))).toThrow()
})

test('every request on every day of the week lands on a legal date', () => {
  for (let day = 0; day < 7; day++) for (let ahead = 0; ahead < 12; ahead++) for (const slot of ['morning', 'afternoon', 'evening'] as const) for (const hour of [1, 9, 13, 17, 23]) {
    const now = new Date(Date.UTC(2026, 11, 21 + day, hour))
    const today = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)
    const { date } = fitToPolicy(new Date(Date.parse(today) + ahead * 86_400_000).toISOString().slice(0, 10), slot, now)
    const diff = (Date.parse(date) - Date.parse(today)) / 86_400_000
    expect(diff >= 0 && diff <= 3 && new Date(date).getUTCDay() !== 0).toBe(true)
  }
})
