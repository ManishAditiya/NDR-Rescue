import { addDays, dayDiff, istToday, weekday, type Slot } from '../time'
import { any, stem, word } from './text'

const NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, do: 2, teen: 3, char: 4, paanch: 5,
  एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, पांच: 5, ஒரு: 1, இரண்டு: 2, ரெண்டு: 2, மூன்று: 3, மூணு: 3, நான்கு: 4, ஐந்து: 5,
}
const N = `\\d{1,2}|${Object.keys(NUM).join('|')}`

const RELATIVE: [RegExp, number][] = [
  [word("day after tom+or+ow|day after tmrw|day after tmr|day after tomo|overmorrow|day after|parso|parson|parsoon|parsu|परसों|परसो|naalai marunaal|nalai marunal|naalai marunal|naalannaiku|naalanaiku", 'gu'), 2],
  [stem('நாளை\\s*மறு\\s*நாள்|நாளை\\s*மறு\\s*தினம்|நாளை\\s*மறுநா|நாளை\\s*மறுதின|நாளன்னை|நாளன்று|மறுநாள்', 'gu'), 2],
  [word('tom+or+ow|tomorow|tommorow|tomm?orr?ow|tmrw|tmr|tomo|2moro|2morrow|next day|kal|कल|naalai|nalai|naalaiku|nalaiku|naalaikku|nalaikku', 'gu'), 1],
  [stem('நாளை|நாளைக்கு', 'gu'), 1],
  [word('today|tonight|aaj|आज|innaiku|inniku|innaikku|indru', 'gu'), 0],
  [stem('இன்று|இன்னைக்கு|இன்றைக்கு', 'gu'), 0],
]
const WEEKDAYS: [RegExp, number][] = [
  [word('sunday|sun|raviwar|ravivar|itwar|itvaar|etwaar|रविवार|इतवार', 'gu'), 0], [stem('ஞாயி', 'gu'), 0],
  [word('monday|mon|somwar|somvar|somvaar|सोमवार', 'gu'), 1], [stem('திங்க', 'gu'), 1],
  [word('tuesday|tues|tue|mangalwar|mangalvar|mangalvaar|मंगलवार|मंगल', 'gu'), 2], [stem('செவ்வா', 'gu'), 2],
  [word('wednesday|wed|budhwar|budhvar|budhvaar|बुधवार', 'gu'), 3], [stem('புதன்', 'gu'), 3],
  [word('thursday|thurs|thur|thu|guruwar|guruvar|guruvaar|veerwar|गुरुवार|गुरूवार|बृहस्पतिवार', 'gu'), 4], [stem('வியாழ', 'gu'), 4],
  [word('friday|fri|shukrawar|shukravar|shukrvaar|शुक्रवार', 'gu'), 5], [stem('வெள்ளி', 'gu'), 5],
  [word('saturday|sat|shaniwar|shanivar|shanivaar|शनिवार', 'gu'), 6], [stem('சனி', 'gu'), 6],
]
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|जनवरी|दिसंबर|नवंबर|ஜனவரி|டிசம்பர்|நவம்பர்)'
const NATIVE_MONTH: Record<string, number> = { जनवरी: 0, दिसंबर: 11, नवंबर: 10, ஜனவரி: 0, டிசம்பர்: 11, நவம்பர்: 10 }

const NOT_AFTER = /^[\s,]*(?:ko |mein |के |को |में )?(?:nahi|nahin|nhi|mat|not|won'?t|isn'?t|is not|i can'?t|can'?t|cannot|no\b|नहीं|मत|வேணாம்|வேண்டாம்|முடியாது|இல்லை|vendam|illai)/u
const NOT_BEFORE = /(?:^|[\s,])(?:not|except|other than|don'?t come|do not come|can'?t|cannot|won'?t be (?:home|available|there)|not (?:available|home|free|there))(?: \w+){0,2}\s*$/u
const PAST = word("tha|thi|the hum|था|थी|थे|was|were|wasn'?t|missed|came yesterday|gaya|gayi|गया|गई|aaya|aaye|आया|இருந்தேன்|இருந்தது|வரவில்லை|எடுக்கவில்லை|didn'?t|did not")

export interface When { dates: string[]; slot: Slot | null; anySlot: boolean; farFuture: boolean; rest: string }

interface Mention { start: number; end: number; date: string }

function mentions(t: string, today: string): Mention[] {
  const out: Mention[] = []
  const add = (start: number, end: number, date: string) => {
    if (!out.some((m) => start < m.end && end > m.start)) out.push({ start, end, date })
  }
  const scan = (re: RegExp, f: (m: RegExpExecArray) => string | null) => {
    for (const m of t.matchAll(re)) { const d = f(m as RegExpExecArray); if (d) add(m.index!, m.index! + m[0].length, d) }
  }
  scan(/(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)/gu, (m) => (isNaN(Date.parse(m[0])) ? null : m[0]))
  const calendar = (day: number, month: number) => {
    if (day < 1 || day > 31 || month < 0 || month > 11) return null
    const year = Number(today.slice(0, 4))
    const d = (y: number) => `${y}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    if (isNaN(Date.parse(d(year)))) return null
    return dayDiff(today, d(year)) < -180 ? d(year + 1) : d(year)
  }
  const monthOf = (s: string) => NATIVE_MONTH[s] ?? MONTHS.indexOf(s.slice(0, 3))
  scan(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH_RE}(?![\\p{L}\\p{M}])`, 'gu'), (m) => calendar(+m[1], monthOf(m[2])))
  scan(new RegExp(`(?<![\\p{L}\\p{M}])${MONTH_RE} (\\d{1,2})(?:st|nd|rd|th)?(?!\\d)`, 'gu'), (m) => calendar(+m[2], monthOf(m[1])))
  scan(/(?<![\d/-])(\d{1,2})[/-](\d{1,2})(?:[/-](?:20)?\d\d)?(?![\d/-])/gu, (m) => calendar(+m[1], +m[2] - 1))
  const dayOfMonth = (day: number) => {
    for (let i = 0; i < 31; i++) { const d = addDays(today, i); if (+d.slice(8) === day) return d }
    return null
  }
  scan(/(?<![\p{L}\d])(\d{1,2}) ?(?:tarikh|tareekh|तारीख|தேதி|ஆம் தேதி)/gu, (m) => dayOfMonth(+m[1]))
  scan(/(?:^|\bon |\bby )(?:the )?(\d{1,2})(?:st|nd|rd|th)(?![\p{L}\d])(?! (?:cross|main|floor|street|lane|phase|block|stage))/gu, (m) => dayOfMonth(+m[1]))
  scan(word(`(?:in|after|within) (${N}) days?|(${N}) days? (?:later|after|from now)|(${N}) din (?:baad|ke baad|mein|me)|(${N}) दिन (?:बाद|के बाद|में)`, 'gu'),
    (m) => addDays(today, NUM[m[1] ?? m[2] ?? m[3] ?? m[4]] ?? +(m[1] ?? m[2] ?? m[3] ?? m[4])))
  scan(stem(`(${N}) (?:நாள்|நாட்கள்|நாளில்|நாட்களில்|naal) ?(?:கழித்து|பிறகு|பின்|kazhichu)?`, 'gu'), (m) => addDays(today, NUM[m[1]] ?? +m[1]))
  for (const [re, n] of RELATIVE) scan(re, () => addDays(today, n))
  for (const [re, wd] of WEEKDAYS) scan(re, () => addDays(today, (wd - weekday(today) + 7) % 7))
  return out.sort((a, b) => a.start - b.start)
}

/** "kal" and "कल" mean both tomorrow and yesterday, so a day tied to a past-tense verb is dropped. */
function isPast(t: string, m: Mention, next?: Mention): boolean {
  const clauseEnd = t.slice(m.end).search(/[.,;।!?\n]|(?<![\p{L}])(?:but|lekin|par|to|so|isliye|लेकिन|तो|இப்போ)(?![\p{L}\p{M}])/u)
  const end = Math.min(clauseEnd < 0 ? t.length : m.end + clauseEnd, next?.start ?? t.length)
  const before = t.slice(0, m.start).split(/[.,;।!?\n]/).pop() ?? ''
  return PAST.test(t.slice(m.end, end)) || (/(?:was|were|missed|didn'?t)(?: \w+){0,4} $/u.test(before) && !next)
}

const SLOT_WORDS: [Slot, RegExp][] = [
  ['morning', word('mornings?|mornin|moring|mrng|morn|subah|subeh|subha|savere|sawere|before noon|forenoon|first half|सुबह|सवेरे|kaalai|kaalaila|kalaila', 'gu')],
  ['morning', stem('காலை', 'gu')],
  ['afternoon', word('after ?noons?|afternon|aftrnoon|aftrnun|noon|midday|lunch ?time|lunch|dopahar|dopaher|dopeher|dupahar|dupehar|dopehar|दोपहर|दोपहर|madhiyam|mathiyam|mathiyanam', 'gu')],
  ['afternoon', stem('மதிய|பிற்பகல்|மத்தியான', 'gu')],
  ['evening', word('evenings?|evning|evenin|evenning|eveing|evng|eve|shaam|sham|shyam|night|tonight|raat|after office|after work|second half|शाम|रात|maalai|maalaila|malaila|saayangalam|sayangalam', 'gu')],
  ['evening', stem('மாலை|சாயங்கால|சாயந்தர|இரவு', 'gu')],
]

function clockSlot(t: string): Slot | null {
  const m = /(?<![\d:/-])(\d{1,2})(?:[:.](\d\d))? ?(am|a\.m\.?|pm|p\.m\.?|baje|bje|बजे|மணி|mani|o'?clock)/u.exec(t)
    ?? /(?:after|before|around|by|between|at|post) (\d{1,2})(?:[:.](\d\d))?()(?![\d\p{L}]| (?:days?|din|weeks?|months?|minutes?|mins?|hours?|hrs?))/u.exec(t)
  if (!m) return null
  let h = +m[1]
  if (h < 1 || h > 23) return null
  const mer = m[3]
  if (/^p/.test(mer) && h < 12) h += 12
  else if (!/^a/.test(mer) && h < 7) h += 12
  if (/before \d|se pehle|से पहले|க்குள்/u.test(t)) h -= 1
  return h < 12 ? 'morning' : h < 16 ? 'afternoon' : 'evening'
}

export function parseWhen(text: string, now: Date): When {
  const today = istToday(now)
  // Greetings are not delivery slots.
  const t = text.replace(/(?:good|gud|gd|happy|shubh|शुभ) ?(?:morning|mrng|afternoon|evening|night|day)|शुभ (?:संध्या|रात्रि)|(?:காலை|மாலை|இரவு) வணக்கம்/gu, ' ')
  const all = mentions(t, today)
  const live = all.filter((m, i) => {
    if (isPast(t, m, all[i + 1])) return false
    return !(NOT_AFTER.test(t.slice(m.end)) || NOT_BEFORE.test(t.slice(0, m.start)))
  })
  const dates = [...new Set(live.map((m) => m.date))].filter((d) => d >= today)

  const found: { slot: Slot; at: number }[] = []
  for (const [slot, re] of SLOT_WORDS) for (const m of t.matchAll(re)) {
    const after = t.slice(m.index! + m[0].length)
    if (NOT_AFTER.test(after) || NOT_BEFORE.test(t.slice(0, m.index!))) continue
    found.push({ slot, at: m.index! })
  }
  found.sort((a, b) => a.at - b.at)
  const slot = found[0]?.slot ?? clockSlot(t)
  const anySlot = !slot && any(t, word("any ?time|whenever|any slot|whole day|all day|full day|kabhi bhi|kisi bhi time|pura din|कभी भी|किसी भी समय|पूरे दिन|eppo venalum"), stem('எப்போது வேண்டுமானாலும்|எந்த நேரமும்|எப்ப வேணாலும்'))
  const farFuture = any(t, word('next week|next month|next year|after (?:a|one) (?:week|month)|(?:a|one|two|\\d) (?:weeks?|months?)|agle hafte|agle mahine|ek hafte|hafte baad|mahine baad|अगले हफ्ते|अगले महीने|हफ्ते बाद|adutha vaaram'), stem('அடுத்த வார|அடுத்த மாத'))
  let rest = t
  for (const m of [...all].reverse()) rest = `${rest.slice(0, m.start)} ${rest.slice(m.end)}`
  return { dates, slot, anySlot, farFuture, rest }
}

export { SLOT_WORDS }
