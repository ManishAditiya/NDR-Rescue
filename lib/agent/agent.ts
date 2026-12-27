import type { BrandConfig } from '../brand'
import { TmsRejected, TmsUnavailable } from '../tms/client'
import type { Address, NdrEvent, Shipment } from '../tms/types'
import { addDays, fitToPolicy, isSunday, istToday, type Adjustment, type Slot } from '../time'
import { cityForPincode, hasHouseNumber, mergeLine } from './address'
import { understand, type Stage, type Understanding } from './nlu'
import { dateLabel, say, slotLabel, type ReplyKey } from './replies'
import type { Lang } from './text'

export interface Proposal {
  address?: Address
  prepaid?: boolean
  slot?: { date: string; slot: Slot }
  rto?: { reason: string }
}
export interface Draft {
  address: boolean; line1?: string; landmark?: string; pincode?: string; city?: string
  prepaid?: boolean; date?: string; slot?: Slot; rto?: boolean; callFirst?: boolean
}
export interface AgentState {
  stage: Stage
  draft: Draft
  proposal: Proposal | null
  /** Goes up once per confirmed proposal. It is part of each idempotency key. */
  seq: number
  misses: number
  booked?: { date: string; slot: Slot }
  returned?: boolean
  addressFixed?: boolean
  prepaidDone?: boolean
  /** Last pincode the TMS refused. A customer who insists on it needs a person, not the same question again. */
  refusedPincode?: string
  /** Address questions in a row that brought no address. */
  addressAsks?: number
}
export const newState = (stage: Stage = 'open'): AgentState => ({ stage, draft: { address: false }, proposal: null, seq: 0, misses: 0 })

export type Status = 'open' | 'needs_ops' | 'resolved' | 'closed'
export type Outcome = 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out' | 'close_politely'

export interface ApplyResult { ok: boolean; paymentLink?: string | null }

/** Everything the agent may do to the outside world. The service supplies real ones, tests supply fakes. */
export interface Tools {
  isServiceable(pincode: string): Promise<boolean>
  /** Sends a confirmed proposal to the TMS. `ok: false` means it is saved and will be retried. */
  apply(proposal: Proposal, seq: number, callFirst: boolean): Promise<ApplyResult>
  optOut(): Promise<void>
  note(type: string, detail: string): Promise<void>
  /** Optional LLM reader for text the rules cannot place. Returns null when it has nothing to add. */
  interpret?(text: string): Promise<Partial<Understanding> | null>
}

export interface TurnInput { text: string; ndr: NdrEvent; state: AgentState; lang: Lang; brand: BrandConfig; now: Date; status: Status }
export interface TurnResult {
  replies: string[]; state: AgentState; lang: Lang; status: Status
  outcome?: Outcome; handoff?: string
}

const args = (ndr: NdrEvent) => ({
  brand: ndr.brand, item: ndr.items.map((i) => (i.qty > 1 ? `${i.name} ×${i.qty}` : i.name)).join(', ') || 'order',
  amount: String(ndr.cod_amount), name: ndr.customer.name.split(' ')[0], pincode: ndr.address.pincode, city: ndr.address.city,
})

export function openingStage(ndr: NdrEvent): Stage { return ndr.reason_code === 'ADDRESS_ISSUE' ? 'address' : 'open' }

export function opening(ndr: NdrEvent, lang: Lang, brand: BrandConfig): string {
  const a = args(ndr)
  const known = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'].includes(ndr.reason_code)
  let key = `open_${known ? ndr.reason_code : 'CUSTOMER_NOT_REACHABLE'}` as ReplyKey
  if (key === 'open_COD_NOT_READY' && !brand.allow.prepaid) key = 'open_COD_CASH_ONLY'
  return [say(brand.tone === 'formal' ? 'hello_formal' : 'hello_friendly', lang, a), say(key, lang, a), say('footer', lang)].join('\n\n')
}

export function reminder(ndr: NdrEvent, state: AgentState, lang: Lang, brand: BrandConfig, now: Date): string {
  const a = args(ndr)
  const ask = state.proposal ? renderProposal(state.proposal, ndr, lang, now)
    : state.stage === 'address' || state.stage === 'landmark' ? say('ask_address', lang)
    : state.stage === 'open' ? opening(ndr, lang, brand).split('\n\n')[1] : say('ask_when', lang)
  return `${say('reminder', lang, a)}\n${ask}`
}

function renderProposal(p: Proposal, ndr: NdrEvent, lang: Lang, now: Date): string {
  if (p.rto) return say('confirm_rto', lang, args(ndr))
  const parts: string[] = []
  if (p.address) {
    const { line1, landmark, city, pincode } = p.address
    parts.push(say('part_address', lang, { address: `${line1}, ${city} ${pincode}` }) + (landmark ? ` ${say('part_landmark', lang, { landmark })}` : ''))
  }
  if (p.prepaid) parts.push(say('part_prepaid', lang, args(ndr)))
  if (p.slot) parts.push(say('part_slot', lang, { date: dateLabel(p.slot.date, lang, now), slot: slotLabel(p.slot.slot, lang) }))
  return say('confirm', lang, { parts: parts.join('\n') })
}

export function renderDone(p: Proposal, ndr: NdrEvent, lang: Lang, now: Date, link?: string | null): string {
  const a = args(ndr)
  if (p.rto) return say('done_rto', lang, a)
  const out: string[] = []
  if (p.address) out.push(say('done_address', lang))
  if (p.prepaid) out.push(link ? say('done_prepaid', lang, { ...a, link }) : say('done_prepaid_nolink', lang, a))
  if (p.slot) out.push(say('done_slot', lang, { date: dateLabel(p.slot.date, lang, now), slot: slotLabel(p.slot.slot, lang) }))
  return out.join(' ')
}

export const outcomeOf = (p: Proposal): Outcome => (p.rto ? 'rto' : p.address ? 'address_update' : p.prepaid ? 'prepaid' : 'reattempt')

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export async function takeTurn(input: TurnInput, tools: Tools): Promise<TurnResult> {
  const { ndr, brand, now } = input
  const s: AgentState = structuredClone(input.state)
  const d = s.draft
  const a = args(ndr)
  let u = understand(input.text, { now, stage: s.proposal ? 'confirm' : s.stage, brand: ndr.brand })
  let lang = input.lang
  if (u.lang && u.lang !== 'unsupported') lang = brand.languages.includes(u.lang) ? u.lang : brand.fallbackLanguage
  const t = (key: ReplyKey, extra: Record<string, string> = {}) => say(key, lang, { ...a, ...extra })
  const result = (replies: string[], status: Status, extra: Partial<TurnResult> = {}): TurnResult => ({ replies: replies.filter(Boolean), state: s, lang, status, ...extra })
  const handoff = (reason: string, reply: string = t('handoff')) => { s.proposal = null; return result([reply], 'needs_ops', { handoff: reason }) }

  // 1. Opt-out comes before everything else.
  if (u.optOut) {
    await tools.optOut()
    s.proposal = null
    return result([t('opted_out')], 'closed', { outcome: 'opt_out' })
  }

  const hasAddress = !!(u.address.line1 || u.address.landmark || u.address.pincode)
  const hasWhen = u.dates.length > 0 || !!u.slot || u.anySlot || u.farFuture
  let actionable = hasAddress || hasWhen || u.rto || u.prepaid || u.keep || u.cash || u.addressIssue

  if (u.lang === 'unsupported' && !actionable) return handoff('language_not_supported', t('unsupported'))

  if (!u.understood && tools.interpret) {
    const extra = await tools.interpret(input.text)
    if (extra) {
      u = { ...u, ...extra, understood: true }
      actionable = u.dates.length > 0 || !!u.slot || u.rto || u.prepaid || u.keep || u.cash || u.addressIssue
    }
  }

  if (u.human) return handoff('customer_asked_for_person')
  if (u.received && !u.rto) return handoff('customer_says_already_received')
  if (u.paid && !u.prepaid) return handoff('customer_says_already_paid')

  // 2. The parcel is already going back. The TMS would accept a new booking, so the block has to be here.
  if (s.returned) {
    if (actionable && !u.rto) return handoff('changed_mind_after_return', t('already_rto'))
    return result([t('thanks')], 'resolved')
  }

  // 3. Abuse without a request ends the chat politely. Abuse with a request ("idiots, come tomorrow") is served.
  if (u.abuse && !actionable && !u.money && !(s.proposal && u.yes && !u.no)) {
    s.proposal = null
    if (s.booked || s.addressFixed || s.prepaidDone) return result([t('close_polite')], 'resolved')
    return result([t('close_polite')], 'closed', { outcome: 'close_politely' })
  }

  const prefix: string[] = []
  if (u.fakeAttempt) { await tools.note('ATTEMPT_DISPUTED', 'Customer says the courier did not come or call'); prefix.push(t('sorry_attempt')) }
  if (u.callFirst) { d.callFirst = true; prefix.push(t('call_first')) }

  // 4. Answer to an open question.
  const pending = s.proposal
  if (pending) {
    if (pending.rto) {
      if (u.keep || hasWhen || u.prepaid || hasAddress) { d.rto = false; s.proposal = null; if (!hasWhen) prefix.push(t('kept')) }
      else if (u.rto || (u.yes && !u.no)) return commit(pending)
      else if (u.no) { d.rto = false; s.proposal = null; s.stage = 'slot'; return result([`${t('kept')} ${t('ask_when')}`], 'open') }
    } else {
      const changes = absorb(true)
      if (u.rto) d.rto = true
      else if (changes) { if (u.money) prefix.push(t('no_promise_short')) }
      else {
        if (u.money) return result([t('no_promise_short'), renderProposal(pending, ndr, lang, now)], 'open')
        if (u.yes && !u.no) return commit(pending)
        if (u.noLandmark && pending.address) return commit(pending)
        if (u.no) {
          s.proposal = null
          if (pending.slot) { d.date = undefined; d.slot = undefined }
          if (pending.prepaid) d.prepaid = false
          if (pending.address) { Object.assign(d, { line1: undefined, landmark: undefined, pincode: undefined, city: undefined }); s.stage = 'address' }
          else s.stage = 'slot'
          return result([`${t('what_change')} ${pending.address ? t('ask_address') : t('ask_when')}`], 'open')
        }
        if (u.info || u.price) return result([t('info'), renderProposal(pending, ndr, lang, now)], 'open')
        if (!u.callFirst && !u.keep) return miss(renderProposal(pending, ndr, lang, now))
      }
      return advance()
    }
  }

  // 5. New information.
  if (u.money) prefix.push(t('no_promise_short'))
  const changed = absorb(false)
  if (u.rto && hasWhen && !pending) { d.rto = false; s.stage = 'slot'; return result([...prefix, t('clarify_rto')], 'open') }
  if (u.rto) { d.rto = true; return advance() }
  if (changed) return advance()
  if (u.money) {
    s.stage = 'slot'
    return result([t('no_promise')], input.status === 'resolved' ? 'resolved' : 'open')
  }
  if (u.addressIssue) { d.address = true; s.stage = 'address'; return result([...prefix, t('ask_address')], 'open') }
  if (u.cash) { s.stage = 'slot'; return result([...prefix, `${t('cash_ok')} ${s.booked ? bookedText() : t('ask_when')}`], s.booked ? 'resolved' : 'open') }
  if (u.info || u.price) return result([...prefix, `${t('info')} ${nextQuestion()}`], s.booked ? 'resolved' : 'open')
  if (u.eta) { const next = nextQuestion(); return result([...prefix, s.booked ? next : `${t('eta')} ${next}`], s.booked ? 'resolved' : 'open') }

  if (s.booked || (input.status === 'resolved' && !u.no)) {
    if (u.understood) return result([...prefix, u.thanks && !u.yes ? t('thanks') : s.booked ? bookedText() : t('ask_when')], 'resolved')
  }
  if (u.noLandmark && d.line1) return advance()
  if (u.addressOk && s.refusedPincode) return handoff('address_not_serviceable')
  if (u.addressOk) { d.address = false; s.stage = 'slot'; return result([...prefix, t('ask_when')], 'open') }

  const refused = ndr.reason_code === 'CUSTOMER_REFUSED' && s.stage === 'open'
  if (u.no && !u.yes && !u.keep && !u.fakeAttempt) {
    if (refused) { d.rto = true; return advance() }
    if (s.stage === 'open' || s.stage === 'slot') { s.stage = 'slot'; return result([...prefix, t('clarify_rto')], 'open') }
    return miss(t('ask_address'))
  }
  if (s.refusedPincode && s.stage === 'address' && u.yes && !u.no) return handoff('address_not_serviceable')
  if (u.keep || u.yes || u.fakeAttempt || u.callFirst) {
    if (s.stage === 'open' && ndr.reason_code === 'COD_NOT_READY' && brand.allow.prepaid && u.yes && !u.keep) {
      return result([...prefix, opening(ndr, lang, brand).split('\n\n')[1]], 'open')
    }
    if ((s.stage === 'address' || s.stage === 'landmark') && !s.addressFixed) return askAddress('ask_address')
    s.stage = 'slot'
    return result([...prefix, t('ask_when')], 'open')
  }
  if (u.thanks && u.understood) return result([t('thanks')], input.status === 'closed' ? 'closed' : 'open')
  return miss(`${t('redirect')} ${nextQuestion()}`)

  // ---------------------------------------------------------------------------------------------

  function bookedText() { return t('already_booked', { date: dateLabel(s.booked!.date, lang, now), slot: slotLabel(s.booked!.slot, lang) }) }
  function nextQuestion(): string {
    if (s.booked) return bookedText()
    if ((s.stage === 'address' || s.stage === 'landmark') && !s.addressFixed) return t('ask_address')
    return s.stage === 'open' ? opening(ndr, lang, brand).split('\n\n')[1] : t('ask_when')
  }

  /** Three messages in a row that nobody could place go to a person instead of looping. */
  function miss(reply: string): TurnResult {
    s.misses += 1
    return s.misses >= 3 ? handoff('agent_could_not_understand') : result([...prefix, reply], s.booked ? 'resolved' : 'open')
  }

  /** Asks for the missing part of the address. The third time without any address in the answer, a person takes over. */
  function askAddress(key: ReplyKey): TurnResult {
    s.stage = 'address'
    s.proposal = null
    s.addressAsks = hasAddress ? 0 : (s.addressAsks ?? 0) + 1
    return s.addressAsks >= 3 ? handoff('address_not_given') : result([...prefix, t(key)], 'open')
  }

  /** Copies new facts into the draft and reports whether anything really changed. */
  function absorb(confirming: boolean): boolean {
    const before = structuredClone(d)
    if (u.dates.length) d.date = u.dates[0]
    if (u.farFuture && !u.dates.length) d.date = addDays(istToday(now), 7)
    if (u.slot) d.slot = u.slot
    else if (u.anySlot) d.slot ??= 'morning'
    if (hasAddress) {
      d.address = true
      if (u.address.line1) {
        d.line1 = mergeLine(u.address.line1, ndr.address.line1)
        // Only the house number changed, so the area and its pincode still stand.
        if (d.line1 !== u.address.line1) d.pincode ??= ndr.address.pincode
      }
      if (u.address.landmark) d.landmark = u.address.landmark
      if (u.address.pincode) { d.pincode = u.address.pincode; d.city = u.address.city ?? cityForPincode(u.address.pincode) }
      if (u.address.city) d.city = u.address.city
    }
    if (u.prepaid && !s.prepaidDone) d.prepaid = true
    if (u.cash) d.prepaid = false
    const changed = !same({ ...before, callFirst: 0 }, { ...d, callFirst: 0 })
    if (!changed && !confirming && s.booked && hasWhen) {
      // Asking again for the slot that is already booked must not write a second time.
      return !(d.date === s.booked.date && d.slot === s.booked.slot)
    }
    return changed
  }

  /** Looks at the draft and does the next useful thing: ask for what is missing, or ask to confirm. */
  async function advance(): Promise<TurnResult> {
    s.misses = 0
    if (d.rto) {
      if (!brand.allow.rto) return handoff('return_needs_brand_approval')
      s.stage = 'confirm'
      s.proposal = { rto: { reason: ndr.reason_code === 'CUSTOMER_REFUSED' ? 'Customer refused the order on chat' : 'Customer asked to cancel on chat' } }
      return result([...prefix, renderProposal(s.proposal, ndr, lang, now)], 'open')
    }
    const proposal: Proposal = {}

    if (d.address && !s.addressFixed || (d.address && hasAddress)) {
      if (!brand.allow.address) return handoff('address_change_needs_brand_approval')
      const line1 = d.line1 ?? (d.pincode || d.landmark ? ndr.address.line1 : undefined)
      if (d.pincode && u.address.pincodeIsBad && u.address.pincode === d.pincode) {
        const bad = d.pincode
        d.pincode = undefined; d.city = undefined; s.stage = 'address'; s.proposal = null
        return result([...prefix, t('bad_pincode', { pincode: bad })], 'open')
      }
      // A new house address without a pincode is ambiguous; a landmark alone keeps the known pincode.
      const pincode = d.pincode ?? (d.line1 ? undefined : ndr.address.pincode)
      if (!line1 || !hasHouseNumber(line1)) return askAddress(line1 ? 'ask_house' : 'ask_address')
      if (!pincode) return askAddress('ask_pincode')
      let serviceable: boolean
      try { serviceable = await tools.isServiceable(pincode) } catch (e) {
        if (e instanceof TmsUnavailable) return handoff('pincode_check_unavailable')
        throw e
      }
      if (!serviceable) {
        await tools.note('PINCODE_REJECTED', `${pincode} is not serviceable`)
        if (s.refusedPincode === pincode) return handoff('address_not_serviceable')
        s.refusedPincode = pincode
        d.pincode = undefined; d.city = undefined; s.stage = 'address'; s.proposal = null
        return result([...prefix, t('unserviceable', { pincode })], 'open')
      }
      s.refusedPincode = undefined
      proposal.address = { line1, landmark: d.landmark ?? null, city: d.city ?? cityForPincode(pincode) ?? ndr.address.city, pincode }
    }

    if (d.prepaid && !s.prepaidDone) {
      if (!brand.allow.prepaid) { d.prepaid = false; prefix.push(t('prepaid_off')) } else proposal.prepaid = true
    }

    let adjusted: Adjustment = null
    if (d.date || d.slot) {
      if (!d.slot) {
        const probe = fitToPolicy(d.date!, 'evening', now)
        if (probe.adjusted) prefix.push(t(`adj_${probe.adjusted}`))
        d.date = probe.date
        s.stage = 'slot'; s.proposal = null
        return result([...prefix, t('ask_slot', { date: dateLabel(d.date, lang, now) })], 'open')
      }
      const fit = fitToPolicy(d.date ?? addDays(istToday(now), 1), d.slot, now)
      adjusted = d.date ? fit.adjusted : null
      d.date = fit.date
      if (!s.booked || s.booked.date !== fit.date || s.booked.slot !== d.slot) proposal.slot = { date: fit.date, slot: d.slot }
      else if (!proposal.address && !proposal.prepaid) return result([...prefix, bookedText()], 'resolved')
    }

    if (!proposal.address && !proposal.prepaid && !proposal.slot) {
      s.proposal = null
      s.stage = d.address && !s.addressFixed ? 'address' : 'slot'
      return result([...prefix, t(s.stage === 'address' ? 'ask_address' : 'ask_when')], 'open')
    }
    if (!brand.allow.reattempt && proposal.slot) return handoff('reattempt_needs_brand_approval')
    s.proposal = proposal
    s.stage = 'confirm'
    const lead = [...prefix, adjusted ? t(`adj_${adjusted}`) : ''].filter(Boolean).join(' ')
    const tail = proposal.address && !proposal.address.landmark ? ` ${t('add_landmark')}` : ''
    return result([[lead, renderProposal(proposal, ndr, lang, now) + tail].filter(Boolean).join('\n')], 'open')
  }

  /** Runs only after a clear yes. The customer is told it is done only when the TMS has accepted it. */
  async function commit(p: Proposal): Promise<TurnResult> {
    s.misses = 0
    if (p.slot) {
      // The chat may have sat overnight, so the date is checked again at the moment of booking.
      const fit = fitToPolicy(p.slot.date, p.slot.slot, now)
      if (fit.adjusted) { d.date = fit.date; return advance() }
    }
    s.seq += 1
    let applied: ApplyResult
    try {
      applied = await tools.apply(p, s.seq, !!d.callFirst)
    } catch (e) {
      if (!(e instanceof TmsRejected)) throw e
      s.proposal = null
      if (e.code === 'OPTED_OUT') return result([], 'closed', { outcome: 'opt_out' })
      if (e.code === 'NOT_SERVICEABLE') { const pincode = d.pincode ?? ''; d.pincode = undefined; s.stage = 'address'; return result([t('unserviceable', { pincode })], 'open') }
      if (e.code === 'SUNDAY' || e.code === 'BAD_DATE' || e.code === 'BAD_SLOT') { d.date = undefined; d.slot = undefined; s.stage = 'slot'; return result([t('ask_when')], 'open') }
      return handoff(`tms_rejected_${e.code.toLowerCase()}`)
    }
    s.proposal = null
    const settled = settle(s, p)
    if (!applied.ok) return result([t('saved_not_sent')], 'open')
    const done = renderDone(p, ndr, lang, now, applied.paymentLink)
    return result([settled ? done : `${done} ${t('ask_when')}`], settled ? 'resolved' : 'open', { outcome: outcomeOf(p) })
  }
}

/** Records what a proposal achieved. Returns false while the shipment still has no delivery slot. */
export function settle(s: AgentState, p: Proposal): boolean {
  if (p.rto) { s.returned = true; s.stage = 'done'; return true }
  if (p.address) { s.addressFixed = true; s.draft.address = false; s.draft.line1 = s.draft.landmark = s.draft.pincode = s.draft.city = undefined }
  if (p.prepaid) { s.prepaidDone = true; s.draft.prepaid = false }
  if (p.slot) s.booked = p.slot
  s.draft.date = s.draft.slot = undefined
  s.stage = s.booked ? 'done' : 'slot'
  return !!s.booked
}

/** Default language when the TMS has none, from what the NDR desk lead said about each region. */
export function openingLanguage(ndr: NdrEvent, brand: BrandConfig): Lang {
  const p = ndr.customer.preferred_language?.toLowerCase()
  const guess: Lang = p === 'hi' || p === 'ta' || p === 'en' || p === 'hinglish' ? p
    : /chennai|coimbatore/i.test(ndr.address.city) ? 'ta'
    : /lucknow|patna|delhi|jaipur/i.test(ndr.address.city) ? 'hinglish' : 'en'
  return brand.languages.includes(guess) ? guess : brand.fallbackLanguage
}
export type { Shipment }
export { isSunday }
