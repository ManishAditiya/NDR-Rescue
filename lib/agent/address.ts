import { clean } from './text'

export interface ParsedAddress { line1?: string; landmark?: string; pincode?: string; city?: string; pincodeIsBad?: boolean; leftover: string }

/** City by pincode prefix, for the cities Dellivery serves in the pilot data. */
const CITY_BY_PREFIX: [RegExp, string][] = [
  [/^110/, 'Delhi'], [/^400/, 'Mumbai'], [/^411/, 'Pune'], [/^560/, 'Bengaluru'], [/^600/, 'Chennai'],
  [/^641/, 'Coimbatore'], [/^500/, 'Hyderabad'], [/^226/, 'Lucknow'], [/^800/, 'Patna'], [/^302/, 'Jaipur'],
]
export const cityForPincode = (pin: string) => CITY_BY_PREFIX.find(([re]) => re.test(pin))?.[1]
const CITY_NAMES: [RegExp, string][] = [
  [/^(new )?delhi$|^दिल्ली$/i, 'Delhi'], [/^(mumbai|bombay|मुंबई)$/i, 'Mumbai'], [/^(pune|पुणे)$/i, 'Pune'],
  [/^(bengaluru|bangalore|banglore|बेंगलुरु)$/i, 'Bengaluru'], [/^(chennai|madras|சென்னை)$/i, 'Chennai'],
  [/^(coimbatore|kovai|கோயம்புத்தூர்|கோவை)$/i, 'Coimbatore'], [/^(hyderabad|हैदराबाद)$/i, 'Hyderabad'],
  [/^(lucknow|लखनऊ)$/i, 'Lucknow'], [/^(patna|पटना)$/i, 'Patna'], [/^(jaipur|जयपुर)$/i, 'Jaipur'],
]

const KEYWORD = "flat|house|h\\.? ?no|hno|plot|door|d\\.? ?no|block|sector|sec|street|st|road|rd|lane|gali|galli|nagar|colony|apartments?|apts?|tower|floor|society|cross|main|phase|layout|vihar|enclave|residency|heights|building|bldg|villa|bungalow|extension|extn|park|garden|gardens|marg|chowk|mohalla|ward|room|shop|wing|puram|stage|bagh|ganj|makan|ghar no|मकान|फ्लैट|गली|सडक|नगर|कॉलोनी|प्लॉट|सेक्टर|मोहल्ला|रोड|वार्ड|வீடு|வீட்டு எண்|கதவு எண்|பிளாட்|தெரு|நகர்|சாலை|எண்|காலனி|குறுக்கு"
const EVIDENCE = new RegExp(`(?<![\\p{L}\\p{M}])(?:${KEYWORD})(?![\\p{L}\\p{M}])`, 'iu')
/** Where an address begins inside a sentence such as "please send it to Flat 302". */
const START = new RegExp(`(?<![\\p{L}\\p{M}])(?:(?:flat|house|h\\.? ?no|hno|plot|door|d\\.? ?no|block|room|shop|makan|मकान|फ्लैट|प्लॉट|வீடு|வீட்டு எண்|கதவு எண்|பிளாட்|எண்)(?:\\.| no\\.?| number| नंबर| எண்)?[ :#-]*[\\p{L}]?[ -]?\\d|#? ?[a-z]{0,2}[-/]?\\d+[a-z]?(?=[ ,/-]|$))`, 'iu')
const COMPLAINT = /(wrong|missing|incorrect|incomplete|not correct|galat|adhura|missing tha|गलत|अधूरा|தவறு|தவறான|இல்லை)/i
const INTRO = /^.*?(?:\b(?:it is|it's|its|is|to|at|address|hai|likho|note|correct one)\b|है|பதிலாக|முகவரி)[\s:,-]*(?=\S)/iu
const NOISE = /^(?:please|pls|plz|kindly|sorry|hello|hi|hey|sir|madam|bhaiya|thanks?|thank you|yes|haan|ok(?:ay)?|no|correct|sahi|and|aur|और|full address|new address|correct address|address|my address|the address|mera address|address yeh hai|पता|सही पता|मेरा पता|முகவரி|சரியான முகவரி|deliver|send|india|(?:please )?(?:call|phone|ph|mobile|mob|contact|contact no|number|my number|phone number|mobile number)(?: me)?(?: on| at| is)?)[\s:.-]*$/iu
const TIME_WORDS = /(tomorrow|tom+or+ow|today|\bdays?\b|\bdin\b|दिन|நாள்|between \d|\bpm\b|\bbaje\b|बजे|morning|afternoon|evening|deliver|come|send|kal|parso|aaj|subah|shaam|dopahar|bhej|aana|कल|परसों|आज|सुबह|शाम|दोपहर|भेज|நாளை|இன்று|காலை|மாலை|மதியம்|அனுப்பு|வாருங்கள்)/i

const LM_PREFIX = /^(?:(?:the )?(?:nearest |nearby )?(?:landmark|land mark|लैंडमार्क|லேண்ட்மார்க்|அடையாளம்)(?: (?:is|hai|है))?[\s:=-]*)?(near(?: to| by)?|nr\.?|opposite(?: to)?|opp\.?(?: to)?|behind|beside|besides|next to|close to|in front of|just before|just after)?\s*/iu
const LM_SUFFIX = /\s*(?:(?:ke |के )?(paas|pass|saamne|samne|peeche|piche|bagal(?: mein| me)?|nazdeek|nazdik|पास|सामने|पीछे|बगल में|नजदीक|निकट)(?: (?:mein|me|wala|वाला|hai|है))?|(அருகில்|அருகே|பக்கத்தில்|எதிரில்|எதிரே|பின்னால்|பின்புறம்|pakkathula|kitta|pakkam|ethirla|edhirla))\s*$/iu
const isLandmark = (s: string) =>
  /^(?:(?:the )?(?:nearest |nearby )?(?:landmark|land mark|लैंडमार्क|லேண்ட்மார்க்|அடையாளம்)|(?:near|nr|opposite|opp|behind|beside|besides|next to|close to|in front of)(?![\p{L}]))/iu.test(s) || LM_SUFFIX.test(s)

/** "near X" becomes "X"; "opposite" and "behind" are kept because the courier needs the relation. */
function landmarkName(seg: string): string {
  const suffix = LM_SUFFIX.exec(seg)
  let s = suffix ? seg.slice(0, suffix.index) : seg
  const prefix = LM_PREFIX.exec(s)
  s = s.slice(prefix?.[0].length ?? 0).replace(/^(?:the|a|is|hai) /i, '').replace(/[\s.:;-]+$/, '').trim()
  const rel = `${prefix?.[1] ?? ''} ${suffix?.[1] ?? ''} ${suffix?.[2] ?? ''}`.toLowerCase()
  if (!s) return ''
  if (/opp|front|samne|saamne|सामने|எதிர|ethir|edhir/.test(rel)) return `Opposite ${s}`
  if (/behind|peeche|piche|पीछे|பின்/.test(rel)) return `Behind ${s}`
  return s
}

function takePincode(t: string, addressish: boolean): { pincode?: string; bad?: boolean; rest: string } {
  const cut = (m: RegExpExecArray) => `${t.slice(0, m.index)} , ${t.slice(m.index + m[0].length)}`
  const LABEL = '(?:(?:pin ?code|pin|postal code|zip ?code|zip|पिन ?कोड|पिन|பின் ?கோடு|பின்)(?: (?:is|no|number|hai|है|नंबर))*[\\s:.=-]*)'
  const six = new RegExp(`${LABEL}?(?<![\\d+-])(\\d{3})[ -]?(\\d{3})(?![\\d-])`, 'iu').exec(t)
  if (six) return { pincode: six[1] + six[2], rest: cut(six) }
  const labelled = new RegExp(`${LABEL}(\\d{1,9})(?!\\d)`, 'iu').exec(t)
  if (labelled) return { pincode: labelled[1], bad: true, rest: cut(labelled) }
  // An unlabelled run of 4 to 8 digits only counts as a mistyped pincode when it stands alone.
  const lone = /(?:^|,|\bis\b|\bhai\b|-)\s*(\d{4,8})(?=\s*(?:$|[.,।!]|hai\b|है))/iu.exec(t)
  if (lone && (addressish || /^\D{0,30}\d{4,8}\D{0,12}$/.test(t))) return { pincode: lone[1], bad: true, rest: cut(lone) }
  return { rest: t }
}

export function parseAddress(raw: string, opts: { expecting?: boolean; expectingLandmark?: boolean } = {}): ParsedAddress {
  const text = clean(raw).replace(/\b(house|flat|plot|door) (?:number|no\.?) (?:is|hai|=|:) ?/gi, '$1 ').replace(/(?:\+?91[\s-]?)?(?<!\d)[6-9]\d{9}(?!\d)/g, ' ')
  const addressish = !!opts.expecting || EVIDENCE.test(text)
  const pin = takePincode(text, addressish)
  const out: ParsedAddress = { leftover: '' }
  if (pin.pincode) { out.pincode = pin.pincode; out.pincodeIsBad = !!pin.bad || !/^[1-9]\d{5}$/.test(pin.pincode) }

  // Keep "No." and "Opp." from ending a sentence.
  const guarded = pin.rest.replace(/\b(no|opp|st|rd|apt|apts|bldg|nr|dr|mr|mrs|h|d)\.\s*/gi, '$1 ')
  const lines: string[] = []
  const leftover: string[] = []
  for (const sentence of guarded.split(/[.।!?](?=\s|$)|\n|;/)) {
    let started = lines.length > 0
    for (let seg of sentence.split(',')) {
      seg = seg.trim().replace(/^[\s:-]+|[\s:-]+$/g, '')
      if (!seg) continue
      const inline = /^(.*\d.*?|.*?(?:nagar|colony|road|street|apartments?|sector \d+))\s+((?:near|opposite|opp|behind|beside|next to|landmark)(?![\p{L}]).*)$/iu.exec(seg)
      const parts = inline && !isLandmark(seg) ? [inline[1], inline[2]] : [seg]
      for (let p of parts) {
        const city = CITY_NAMES.find(([re]) => re.test(p.replace(/[\s-]+$/, '')))
        if (city) { out.city = city[1]; continue }
        if (NOISE.test(p)) { leftover.push(p); continue }
        if (isLandmark(p)) {
          const name = landmarkName(p)
          if (name && !TIME_WORDS.test(name)) { out.landmark = name; continue }
        }
        const start = START.exec(p)
        const sentTo = !!start && start.index > 0 && /(?:^|\s)(?:to|at|is)\s+$/i.test(p.slice(0, start.index))
        if (!started && TIME_WORDS.test(p) && !EVIDENCE.test(p) && !sentTo) { leftover.push(p); continue }
        if (!started) {
          if (start && start.index > 0) {
            const before = p.slice(0, start.index)
            if (!EVIDENCE.test(before) || COMPLAINT.test(before) || INTRO.test(before)) { leftover.push(before); p = p.slice(start.index) }
          } else if (!start) {
            if (COMPLAINT.test(p) || TIME_WORDS.test(p) || !EVIDENCE.test(p)) {
              if (opts.expectingLandmark && !COMPLAINT.test(p) && !TIME_WORDS.test(p) && /\p{L}{3}/u.test(p) && p.split(/\s+/).length <= 7) out.landmark ??= p
              else leftover.push(p)
              continue
            }
            p = p.replace(/^(?:my |the |new |correct |full )*address(?: is| hai)?[\s:-]*/iu, '')
          }
        } else if (TIME_WORDS.test(p) && !EVIDENCE.test(p)) { leftover.push(p); continue }
        p = p.replace(/\s+(?:hai|है|please|pls|only)$/iu, '').trim()
        if (!p) continue
        if (/^\d{1,2}\s*(?:am|pm|baje|बजे|மணி)/iu.test(p)) { leftover.push(p); continue }
        lines.push(p); started = true
      }
    }
  }
  const line = lines.join(', ')
  // A bare number is not an address, and words like "park" alone are not enough outside the address step.
  // Outside the address step a sentence like "nobody came to my house" must not become an address.
  const chatty = /\b(?:i|i'm|was|were|came|come|nobody|courier|you|your|why|not)\b/i.test(line)
  const starts = START.test(line)
  const evident = EVIDENCE.test(line)
  if (line && ((starts && (evident || opts.expecting || (lines.length > 1 && !!pin.pincode))) || (evident && opts.expecting && !chatty))) out.line1 = line
  else if (line) leftover.push(line)
  out.leftover = leftover.join('. ')
  if (!opts.expecting && !out.line1 && !out.landmark && out.pincode && out.pincodeIsBad && !/pin|पिन|பின்/i.test(text)) { delete out.pincode; delete out.pincodeIsBad }
  return out
}

export const hasHouseNumber = (line1: string) => /\d/.test(line1)

/** "Flat 302" alone keeps the known locality: "Flat 302, Civil Lines". */
export function mergeLine(line1: string, existing: string): string {
  if (line1.includes(',') || line1.split(/\s+/).length > 4) return line1
  const locality = existing.split(',').slice(1).join(',').trim()
  return locality && !line1.toLowerCase().includes(locality.toLowerCase()) ? `${line1}, ${locality}` : line1
}
