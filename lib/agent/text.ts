export type Lang = 'en' | 'hi' | 'hinglish' | 'ta'
export const LANGS: Lang[] = ['en', 'hi', 'hinglish', 'ta']

const DIGIT_ZERO = [0x0966, 0x0be6, 0x0660] // Devanagari, Tamil, Arabic-Indic
export function asciiDigits(s: string): string {
  return s.replace(/\p{Nd}/gu, (c) => {
    const cp = c.codePointAt(0)!
    const zero = DIGIT_ZERO.find((z) => cp >= z && cp <= z + 9)
    return zero ? String(cp - zero) : c
  })
}

/** Keeps case and punctuation. Drops the Hindi nukta so फ़ोन and फोन are one word. */
export const clean = (s: string) =>
  asciiDigits(s.normalize('NFKD').replace(/\u093c/g, '').normalize('NFC')).replace(/[‘’`]/g, "'").replace(/[“”]/g, '"')
    .replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[ \t]+/g, ' ').trim()

export const fold = (s: string) => clean(s).toLowerCase()

const L = '(?<![\\p{L}\\p{M}\\p{N}])'
const R = '(?![\\p{L}\\p{M}\\p{N}])'
/** Whole words. JavaScript's \b only understands ASCII, which breaks on Hindi and Tamil. */
export const word = (alts: string, flags = 'u') => new RegExp(`${L}(?:${alts})${R}`, flags)
/** Word starts. Tamil joins case endings to the word, so மாலையில் has to match மாலை. */
export const stem = (alts: string, flags = 'u') => new RegExp(`${L}(?:${alts})`, flags)
/** Patterns are written without the nukta because clean() removes it from the input. */
export const any = (t: string, ...res: RegExp[]) => res.some((r) => r.test(t))

const HINGLISH = word(
  'hai|hain|haan|haa|nahi|nahin|nhi|kal|parso|parson|aaj|subah|shaam|dopahar|mujhe|mera|meri|mere|main|mai|kya|kyun|kyu|karo|kardo|kar do|kijiye|bhej|bhejo|bhejna|do toh|toh|chahiye|galat|ghar|paas|sahi|theek|thik|bhaiya|bhai|aap|tum|tha|thi|hoon|hu|ka|ki|ke|ko|se|pe|par|mein|wapas|abhi|baad|kitna|kitne|kaun|konsa|aana|aao|jao|lunga|lungi|accha|batao|sakta|sakti|matlab|yaar|raha|rahe|rahi|dena|dedo|de do|karna|hua|gaya|mat|aur|lekin|bas|koi', 'gu')
const TANGLISH = word(
  'naalai|nalai|naalaiku|nalaiku|naalaikku|vaanga|vanga|venum|vendum|vendam|venam|venaam|illai|illa|aama|aamam|sari|seri|kaalai|kaalaila|maalai|maalaila|madhiyam|innaiku|inniku|enaku|enakku|unga|ungal|neenga|panna|pannunga|pannu|anuppunga|kudunga|irukku|iruken|pakkathula|kitta|epdi|eppo|yaaru|romba|marunaal', 'gu')

/** Words that show a real English sentence. "House 42, near Shiv Mandir, Lake Road" has none: people write addresses that way in every language. */
const ENGLISH = word("the|is|are|was|my|me|please|pls|it|its|it's|to|at|on|for|deliver|send|this|that|should|actually|use|come|we|i|i'm|am|and|can|not|don't|want|tomorrow|today|morning|afternoon|evening|after|day|days|next|will|would|you|your")

export type Detected = Lang | 'unsupported' | null
/** Null means the message carries no language signal ("ok", "560038") and the chat keeps its language. */
export function detectLanguage(raw: string): Detected {
  const t = fold(raw)
  const count = (r: RegExp) => (t.match(r) ?? []).length
  if (count(/\p{Script=Tamil}/gu) >= 2) return 'ta'
  if (count(/\p{Script=Devanagari}/gu) >= 2) return 'hi'
  const letters = count(/\p{L}/gu)
  const latin = count(/\p{Script=Latin}/gu)
  if (letters - latin >= 3 && letters - latin > latin) return 'unsupported'
  const ta = count(TANGLISH)
  const hi = count(HINGLISH)
  if (ta > 0 && ta >= hi) return 'ta'
  if (hi >= 2 || (hi === 1 && t.split(/\s+/).length <= 4)) return 'hinglish'
  if (word('ok|okay|stop|k|yes|no|upi|gpay|otp|hi|hello|cancel|done|thanks|team').test(t) && t.split(/\s+/).length <= 2) return null
  if (hi === 0 && /\d/.test(t) && !ENGLISH.test(t)) return null
  const words = t.match(/[a-z']{2,}/g) ?? []
  return words.length >= 2 || hi > 0 ? (hi > 0 && words.length < 6 ? 'hinglish' : 'en') : null
}
