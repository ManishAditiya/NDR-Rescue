import type { NdrEvent } from './tms/types'

export const maskPhone = (p: string) => (p.length >= 4 ? '•'.repeat(Math.max(0, p.length - 4)) + p.slice(-4) : '••••')

const ADDRESS_WORDS =
  /(flat|house|h\.?\s?no|plot|door|block|sector|street|road|lane|gali|nagar|colony|apartment|tower|floor|society|cross|phase|layout|vihar|enclave|landmark|near|opposite|behind|ke paas|pin\s?code|address|मकान|फ्लैट|गली|नगर|पता|के पास|पिनकोड|முகவரி|தெரு|நகர்|அருகில்|பின்கோடு)/i

/** True when a message may contain a home address. Such text never goes to an LLM, masked or not. */
export const looksLikeAddress = (text: string) => ADDRESS_WORDS.test(text) || /\d{4,}/.test(text)

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Removes phone numbers, pincodes, emails, AWBs, links, and the known name and address of this customer. */
export function maskPii(text: string, ndr?: Pick<NdrEvent, 'customer' | 'address' | 'awb'>): string {
  let out = text.normalize('NFKC')
  if (ndr) {
    const known: [string, string][] = [
      [ndr.address.line1, '[ADDRESS]'],
      [ndr.customer.name, '[NAME]'],
      ...ndr.customer.name.split(/\s+/).filter((w) => w.length > 2).map((w): [string, string] => [w, '[NAME]']),
      [ndr.awb, '[AWB]'],
    ]
    for (const [value, tag] of known) if (value) out = out.replace(new RegExp(escape(value), 'gi'), tag)
  }
  return out
    .replace(/https?:\/\/\S+/gi, '[LINK]')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)*/g, '[EMAIL]')
    .replace(/\bDLV\w+\b/g, '[AWB]')
    .replace(/(?:\+?\p{Nd}[\s-]?){10,13}/gu, '[PHONE] ')
    .replace(/\p{Nd}{3}[\s-]?\p{Nd}{3}(?!\p{Nd})/gu, '[PINCODE]')
    .replace(/\p{Nd}{4,}/gu, '[NUMBER]')
    .trim()
}
