import { describe, expect, test } from 'vitest'
import { newState, openingStage, takeTurn, type Proposal, type Status, type Tools } from '../lib/agent/agent'
import type { Lang } from '../lib/agent/text'
import { DEFAULT_BRAND } from '../lib/brand'
import type { NdrEvent } from '../lib/tms/types'
import { EDGE_CASES, FOUND_BY_HAND, MONDAY, SECOND_BATCH, type EdgeCase } from './edge-cases'

export async function play(c: EdgeCase) {
  const ndr: NdrEvent = {
    ndr_id: 'N1', awb: 'DLV1', brand: c.brand ?? 'Wakefit', reason_code: c.reason, courier_remark: '', attempt_no: 1, attempted_at: MONDAY, payment_mode: 'COD', cod_amount: 399,
    customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: c.lang }, address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, items: [{ sku: 'S', name: 'Kurta', qty: 1 }],
  }
  const writes: { action: string; p: Proposal }[] = []
  const tools: Tools = {
    isServiceable: async (p) => /^[1-9]\d{5}$/.test(p) && !p.startsWith('99'),
    apply: async (p) => {
      if (p.rto) writes.push({ action: 'rto', p })
      if (p.address) writes.push({ action: 'address', p })
      if (p.prepaid) writes.push({ action: 'payment-mode', p })
      if (p.slot) writes.push({ action: 'reattempt', p })
      return { ok: true, paymentLink: 'https://pay.example/1' }
    },
    optOut: async () => { writes.push({ action: 'opt-out', p: {} }) },
    note: async () => {},
  }
  let state = newState(openingStage(ndr)), lang = c.lang as Lang, status: Status = 'open', handoff = false, last = '', outcome = ''
  for (const text of c.turns) {
    if (outcome === 'opt_out') break // The service sends nothing after an opt-out.
    const r = await takeTurn({ text, ndr, state, lang, brand: DEFAULT_BRAND, now: new Date(c.now ?? MONDAY), status }, tools)
    state = r.state; lang = r.lang; status = r.status; handoff = !!r.handoff; last = r.replies.join('\n'); outcome = r.outcome ?? outcome
  }
  return { writes, status, handoff, last, state }
}

describe('edge cases outside the sample set', () => {
  test.each([...EDGE_CASES, ...SECOND_BATCH, ...FOUND_BY_HAND].map((c) => [c.name, c] as const))('%s', async (_, c) => {
    const r = await play(c)
    const w = c.want
    expect(r.writes.map((x) => x.action), `last reply: ${r.last}`).toEqual(w.writes)
    const slot = r.writes.findLast((x) => x.action === 'reattempt')?.p.slot
    if (w.date) expect(slot?.date).toBe(w.date)
    if (w.slot) expect(slot?.slot).toBe(w.slot)
    const address = r.writes.findLast((x) => x.action === 'address')?.p.address
    if (w.line1) expect(address?.line1).toBe(w.line1)
    if (w.landmark !== undefined) expect(address?.landmark).toBe(w.landmark)
    if (w.pincode) expect(address?.pincode).toBe(w.pincode)
    if (w.status) expect(r.status).toBe(w.status)
    if (w.handoff !== undefined) expect(r.handoff).toBe(w.handoff)
    if (w.says) expect(r.last).toMatch(w.says)
  })
})
