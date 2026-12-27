import type { Slot } from '../time'
import { parseAddress, type ParsedAddress } from './address'
import { any, clean, detectLanguage, fold, stem, word, type Detected } from './text'
import { parseWhen } from './when'

export type Stage = 'open' | 'slot' | 'address' | 'landmark' | 'confirm' | 'done'

export interface Understanding {
  lang: Detected
  optOut: boolean; abuse: boolean; money: boolean; rto: boolean; keep: boolean; prepaid: boolean; cash: boolean
  human: boolean; info: boolean; price: boolean; eta: boolean; received: boolean; fakeAttempt: boolean; paid: boolean
  addressIssue: boolean; addressOk: boolean; noLandmark: boolean; callFirst: boolean
  yes: boolean; no: boolean; thanks: boolean
  dates: string[]; slot: Slot | null; anySlot: boolean; farFuture: boolean
  address: ParsedAddress
  /** False when nothing above matched: off-topic, or phrasing the rules do not know. */
  understood: boolean
}

const MSG = 'msgs?|messages?|messaging|messeging|texts?|texting|sms|whats ?app|notifications?|updates?'

// A sentence that is only "stop", so "bus stop", "stop by at 5" and "stop wasting my time" do not opt anyone out.
const STOP_ALONE = /(?:^|[.,!?।\n])\s*(?:please |pls |plz |just |ok |i said |bas |कृपया |தயவுசெய்து )*(?:stop+|s t o p|unsubscribe|opt[ -]?out|stopp? it|stop (?:now|please|pls|sir|bhai|yaar|karo|kar do|all|everything|this)|स्टॉप|स्टाप|ஸ்டாப்|நிறுத்துங்கள்|நிறுத்து|நிறுத்தவும்)\s*(?:$|[.,!?।\n])/u
const STOP_MESSAGES = [
  word(`(?:stop|quit|no more|block|remove)(?: \\w+){0,4} (?:${MSG}|contacting|calling|spamming)|stop (?:sending|messaging|contacting|calling|spamming|bothering)(?: \\w+){0,3}|(?:don'?t|do not|never)(?: ever)? (?:message|text|msg|contact|whatsapp|write to|send (?:me )?(?:any )?(?:more )?(?:${MSG}))(?: \\w+){0,3}|unsubscribe(?: me)?|opt(?:ing)? (?:me )?out|remove (?:me|my number)(?: \\w+){0,4}|delete my number|take me off(?: \\w+){0,3}`),
  word(`(?:${MSG})(?: \\w+){0,3} (?:band|bandh|stop) (?:karo|kar do|kardo|kijiye|karna|kar dijiye|karen)|(?:${MSG}) (?:mat|na) (?:bhejo|bhejna|karo|karna|kijiye|bhejiye|kariye|bhej)|(?:bhejna|bhejne) (?:band|bandh) (?:karo|kar do|kardo|kijiye)|stop (?:bhejna|karo)(?: \\w+){0,3}|mujhe (?:${MSG}) (?:mat|nahi)(?: \\w+){0,2}`),
  /(?:मैसेज|मेसेज|संदेश|मेसेज)[^.।]{0,12}(?:मत|बंद|ना भेज|नहीं चाहिए|न भेज)|भेजना बंद/u,
  /(?:மெசேஜ்|செய்தி|மேசேஜ்|குறுஞ்செய்தி)[^.]{0,20}(?:வேண்டாம்|அனுப்பாதீர்|அனுப்பாதே|அனுப்ப வேண்டாம்|நிறுத்|அனுப்பாதீங்க)/u,
  word('message anuppadhinga|message anupadhinga|message venam|message vendam|message anupatheenga'),
]

const ABUSE = [
  word("useless|idiots?|idiotic|stupid|fools?|foolish|worst|pathetic|rubbish|garbage|nonsense|morons?|dumb|bloody|bastards?|assholes?|fuck\\w*|f\\*+k?\\w*|shit\\w*|bullshit|crap|go to hell|to hell|get lost|shut up|screw you|thieves|cheaters?|liars?|losers?|scum|wasting my time|waste of time|leave me alone|don'?t (?:disturb|bother|irritate) me|stop (?:disturbing|irritating)(?: me)?|annoying|sick of you"),
  word('bekaa?r|bakwaa?s|pagal|paagal|dimaa?gh?|saa?l[ea]|kutt[ea]|kamin[ea]|kameen[ea]|haraa?mi|harami|chutiy\\w*|chu+tiya|gandu|bc|mc|bsdk|bhosdi\\w*|behen ?chod|bhen ?chod|madar ?chod|gadh[ea]|ullu|nalaa?yak|chor|jhooth[ea]|ghatiya|baar baar|pareshan (?:mat|na)|tang (?:mat|na)|nikal|bhaad mein|time waste'),
  stem('बेकार|बकवास|पागल|दिमाग|परेशान|साले|साला|कुत्त|कमीन|हरामी|चूतिय|गधे|मूर्ख|नालायक|घटिया|बार बार|चोर|झूठे|भाड में|भाड में|तंग मत'),
  stem('பயனற்ற|தொல்லை|முட்டாள|நாய|மோசமான|எரிச்சல|ஏமாற்று|வெட்டி|பைத்திய|திருட|கேவல|அறிவு இல்ல|சனிய|மயிர|தேவடியா|ஒழிஞ்சு'),
  word('thollai|muttal|loosu|naaye|waste fellows|podaa?|poda|thevidiya'),
]

const MONEY = [
  word("discounts?|discnt|refunds?|refnd|cash ?back|coupons?|voucher|compensat\\w+|free delivery|free shipping|delivery free|for free|money back|offers?|(?:\\d+|some|few) ?(?:%|percent|per cent|rs|rupees)? ?off|half price|less price|lower (?:the )?price|reduce (?:the )?(?:price|amount|cost)|cheaper|price kam|paisa kam|paise kam|kam karo|kam kar do|kam kardo|sasta|chhoot|chhut|choot do|paise wapas|paisa wapas|paise vapas|rebate|bargain"),
  /\d+ ?(?:%|percent|प्रतिशत|சதவீத)/u,
  stem('छूट|डिस्काउंट|रिफंड|कैशबैक|पैसे वापस|पैसे कम|दाम कम|कम कर|मुफ्त|फ्री|सस्ता|ऑफर'),
  stem('தள்ளுபடி|டிஸ்கவுண்ட்|ரீஃபண்ட்|ரீபண்ட்|பணத்தை திருப்பி|பணம் திரும்ப|விலை குறை|விலையை குறை|குறைச்சு|இலவச|கேஷ்பேக்'),
  word('thallupadi|discount kudu\\w*|vilai kuraichu'),
]

const RTO_NEGATED = [
  word("(?:don'?t|do not|never|not) (?:want (?:to|it) (?:be )?)?(?:cancel\\w*|return\\w*|send it back|refuse\\w*)|didn'?t (?:cancel|refuse|return)|did not (?:cancel|refuse|return)|never (?:refused|cancel+ed)|no need to (?:cancel|return)|why (?:did you |was it |is it )?(?:cancel\\w*|return\\w*)"),
  word('(?:cancel|return|wapas|vapas)(?: \\w+)? (?:mat|nahi|nahin|na)(?: \\w+){0,2}|mana nahi kiya'),
  /(?:रद्द|कैंसिल|वापस|मना)(?: \S+)? ?(?:मत|नहीं|न कर)/u, /(?:ரத்து|கேன்சல்|திருப்பி)[^.,]{0,12}(?:வேண்டாம்|செய்யாதீர்|அனுப்பாதீர்|பண்ணாதீங்க|செய்யவில்லை)/u,
]
const RTO = [
  word("cancel\\w*|return (?:it|this|the|my|kar\\w*|order|to)|return|send (?:it|this) back|take (?:it|this) back|not interested|no longer (?:want|need|required|interested)\\w*|(?:don'?t|do not|dont|didn'?t|doesn'?t) (?:want|need|require)(?: (?:it|this|the|that|my|any|anymore|order|product|parcel|delivery|item))*|not (?:needed|required|wanted)|(?:never|didn'?t|did not|haven'?t|have not|not) (?:order|ordered|placed|buy|bought|book|booked|purchase|purchased|place)\\w*|not my (?:order|parcel)|wrong (?:order|person|number)|refuse\\w*|reject\\w*|bought (?:it |one )?(?:elsewhere|from (?:shop|somewhere|another))|rto"),
  word('(?:nahi|nahin|nhi|nai) (?:chahiye|chaiye|chahie|lena|mangta|lunga|lungi)|(?:chahiye|chaiye|lena) (?:hi )?(?:nahi|nahin|nhi)|cancel (?:karo|kar do|kardo|kijiye|karna)|(?:wapas|vapas|waapas|vaapas)(?: \\w+){0,2}|(?:order|mangaya|mangwaya) (?:hi )?(?:nahi|nahin|nhi)(?: \\w+){0,2}|(?:nahi|nahin|nhi) (?:kiya|mangaya|mangwaya|manga)(?: \\w+){0,2}|kisne order kiya|mana kar\\w*'),
  /(?:नहीं|नही) (?:चाहिए|चाहिये|लेना|लूँगा|लूंगा|मँगाया|मंगाया|मंगवाया|मँगवाया)|(?:चाहिए|लेना) (?:ही )?(?:नहीं|नही)|रद्द|कैंसिल|कैन्सल|वापस|(?:ऑर्डर|आर्डर)(?: ही)? (?:नहीं|नही)|(?:ऑर्डर|आर्डर) किया ही नहीं|रिटर्न/u,
  /வேண்டாம்|வேணாம்|ரத்து|கேன்சல்|திருப்பி|திரும்ப (?:எடு|அனுப்பு)|ஆர்டர் (?:செய்யவில்லை|செய்யல|பண்ணல|பண்ணவில்லை|போடல|போடவில்லை)|ரிட்டர்ன்|தேவையில்லை|தேவை இல்லை/u,
  word('vendaam|vendam|venaam|venam|order panna(?:la|le|villai)?|cancel pannu\\w*|return pannu\\w*|thirupp?i (?:anuppu\\w*|edu\\w*)|theva ?illai?'),
]

const KEEP = [
  word("(?:i |we )?(?:do |still |really )*(?:want|need) (?:it|this|the|my|that)(?: \\w+)?|(?:yes|yeah) (?:i )?(?:do )?want|still (?:want|need)|re-?deliver\\w*|re-?attempt|deliver (?:it )?again|send (?:it )?again|come again|try again|will (?:take|accept|receive|collect)(?: it)?|i'?ll (?:take|accept|receive|collect)(?: it)?|re-?schedule|please deliver|deliver it|(?:my |his |her )?(?:brother|sister|wife|husband|son|daughter|father|mother|mom|dad|family|someone at home|roommate)(?: \\w+){0,3} (?:ordered|order)(?: \\w+)?|keep it|not cancel"),
  word('(?<!nahi )(?<!nahin )(?:chahiye|chaiye)(?! (?:nahi|nahin|nhi))|bhej (?:do|dijiye|dena)|bhejo|bhejdo|phir se|dobara|dubara|wapas bhej\\w*|wapas aa\\w*|le lunga|le lungi|lena hai|(?:bhai|behen|papa|mummy|beta|beti|biwi|pati|wife|didi|bhaiya) ne (?:order|mangaya|mangwaya|kiya)(?: \\w+)?|aa jao|aa jana|de do|de jao|de jana'),
  /(?<!नहीं )(?<!नही )(?:चाहिए|चाहिये)(?! नहीं)|भेज (?:दो|दीजिए|दीजिये|देना)|भेजिए|फिर से|दोबारा|दुबारा|ले लूँगा|ले लूंगा|लेना है|आ जाइए|आ जाओ|(?:भाई|बहन|पापा|मम्मी|बेटे|बेटी|पत्नी|पति) ने/u,
  /வேண்டும்|வேணும்|அனுப்புங்கள்|அனுப்புங்க|அனுப்பவும்|மீண்டும்|மறுபடி|வாங்கிக்|வாங்கிக்கொள்|வாருங்கள்|வாங்க|கொண்டு வா|(?:தம்பி|அண்ணன்|அக்கா|தங்கை|அப்பா|அம்மா|மகன்|மகள்|மனைவி|கணவர்) (?:தான் )?ஆர்டர்/u,
  word('venum|vendum|anuppunga|anupunga|vaanga|kondu vaanga|thirumba'),
]

const PREPAID = [
  word("(?:pay|paying|payment)(?: \\w+){0,3} (?:online|digitally|now|by card|via|through|link|by upi)|online(?: \\w+){0,2} (?:pay\\w*|transfer)|online|upi\\w*|g ?pay|google pay|phone ?pe|paytm|bhim|net ?banking|(?:credit|debit) card|by card|card (?:se|payment|accepted)|qr(?: code)?|scan|payment link|pay link|send (?:me )?(?:the |a )?link|link (?:bhej\\w*|do|send)|prepaid|pre ?paid|pay now|pay in advance|bank transfer"),
  stem('ऑनलाइन|यूपीआई|यू पी आई|गूगल पे|फोन ?पे|पेटीएम|पेमेंट लिंक|लिंक भेज|भुगतान लिंक|कार्ड से'),
  stem('ஆன்லைன|யுபிஐ|யூபிஐ|ஜிபே|கூகுள் பே|போன்பே|பேடிஎம்|லிங்க|இணையவழி|கார்ட'),
]
const PREPAID_NEGATED = [
  word("(?:no|not|don'?t(?: \\w+){0,3}|won'?t(?: \\w+){0,2}|can'?t(?: \\w+){0,2}|cannot(?: \\w+){0,2}|without) (?:online|upi|prepaid|pay online|link|gpay|card)|(?:online|upi|link|gpay|prepaid)(?: \\w+){0,3} (?:nahi|nahin|nhi|mat)|online not possible"),
  /(?:ऑनलाइन|यूपीआई|लिंक)(?: \S+){0,3} (?:नहीं|मत)/u, /(?:ஆன்லைன|யுபிஐ)\S*(?: \S+){0,2} (?:வேண்டாம்|முடியாது|இல்லை)/u,
]
const CASH = [
  word("cash (?:is )?(?:ready|available|arranged|rakh\\w*|ready hai|on delivery|dunga|dungi|de dunga|only|hi|now)|(?:have|got|arranged|keep|arrange|with) (?:the )?cash|pay (?:by |in |with )?cash|cod(?: hi| only| chalega)?|cash se"),
  /नकद (?:तैयार|दूँगा|दूंगा|है|रख)|कैश (?:तैयार|है|दूँगा|दूंगा)/u, /பணம் (?:தயார்|இருக்கு|ரெடி|தருகிறேன்|வைத்திரு)|கேஷ் (?:ரெடி|தயார்)/u,
]
const NO_CASH = /(?:no|not have|didn'?t have|don'?t have|without|out of|short of)(?: \w+){0,2} (?:cash|change|money)|cash (?:nahi|nahin|nhi)|नकद नहीं|कैश नहीं|பணம் இல்லை|கேஷ் இல்லை/u

const HUMAN = [
  word("(?:talk|speak|connect|chat|transfer)(?: \\w+){0,3} (?:human|person|agent|someone|somebody|executive|manager|supervisor|representative|team|support|care)|human(?: agent)?|real person|customer (?:care|service|support)|(?:call|phone|ring) me|give me a call|need help from|team|helpline|complaint|complain|supervisor|(?:is|are) (?:this|you) (?:a )?(?:bot|robot)"),
  word('(?:kisi|insaan|aadmi|agent|manager) se baat(?: \\w+){0,2}|baat (?:karni|karna|karo|karao|karwao)(?: \\w+){0,2}|call (?:karo|kar do|kardo|kijiye|karna|karwao)|phone (?:karo|kar do|kijiye)|shikayat'),
  /से बात (?:कर|करनी|करना|कराओ|कराइए)|(?:कॉल|फोन) (?:करो|कीजिए|करें|कर दो)|शिकायत|इंसान/u,
  /பேச வேண்டும்|பேசணும்|(?:கால்|போன்) (?:பண்ணுங்க|செய்யுங்கள்|பண்ணுங்கள்)|மனிதர|புகார்|அழையுங்கள்/u,
  word('pesanum|pesa vendum|call pannunga|phone pannunga'),
]
const CALL_FIRST = [
  word("(?:call|phone|ring|inform)(?: \\w+){0,2} (?:before|when|once|first|on arrival|while coming)(?: \\w+){0,4}|(?:before|when)(?: \\w+){0,4} (?:call|phone|ring)(?: \\w+){0,2}|(?:aane se )?pehle (?:call|phone)(?: \\w+){0,2}|call kar(?:ke|ke hi)? aana"),
  /(?:आने से )?पहले (?:कॉल|फोन)|(?:कॉल|फोन) कर(?:के| के) आ/u, /(?:வருவதற்கு|வர்றதுக்கு|வரும்) ?(?:முன்|முன்பு|முன்னாடி|போது)[^.]{0,12}(?:கால்|போன்|அழை)/u,
]
const INFO = [
  word("(?:which|what)(?: \\w+){0,2} (?:order|item|product|parcel|package|delivery|shipment|courier|brand)(?: \\w+){0,3}|what(?:'s| is)? (?:this|in it)(?: about| for)?|who(?:'s| is| are) (?:this|you)(?: \\w+)?|order details|is (?:this|it) (?:a )?(?:scam|fraud|spam|fake|genuine|real)|how do i know|who sent"),
  word('(?:kaun ?sa|konsa|kaunsa|kya|kis cheez ka|kiska) (?:order|parcel|saman|samaan|item|product)(?: \\w+){0,2}|(?:kaun|kon) (?:ho|hai|bol)(?: \\w+){0,2}|(?:aap|tum) (?:kaun|kon)(?: \\w+)?|order mein kya hai'),
  /(?:कौन ?सा|कौनसा|क्या|किस चीज का|किसका) (?:ऑर्डर|आर्डर|पार्सल|सामान)|(?:आप |तुम )?कौन (?:हो|हैं|है|बोल)/u,
  /(?:என்ன|எந்த) (?:ஆர்டர்|பார்சல்|பொருள்)|யார் (?:நீங்கள்|நீங்க|இது|பேசு)|நீங்கள் யார்|நீங்க யாரு/u, word('enna (?:order|parcel)|yaaru|yaar neenga|endha order'),
]
const PRICE = [
  word("how much|what(?:'s| is) the (?:amount|price|total|cost)|(?:cod |total )?amount(?: kya| kitna)?(?: hai)?\\?|kitna (?:paisa|paise|amount|dena|cash|hai|hua|payment)(?: \\w+){0,2}|kitne (?:paise|rupay|ka|ke|rupees)(?: \\w+){0,2}"),
  /कितना (?:पैसा|देना|है|कैश|भुगतान)|कितने (?:पैसे|रुपये|का|रुपए)/u, /எவ்வளவு/u, word('evvalavu|evlo|evalo'),
]
const ETA = [
  word("when(?: \\w+){0,2} (?:will|deliver\\w*|arriv\\w*|come|coming|reach|can|get)(?: \\w+){0,4}|where(?:'s| is)(?: \\w+){0,2} (?:order|parcel|package|delivery|it)|track(?:ing)?|kab (?:tak )?(?:aayega|aaega|ayega|milega|aaoge|aayegi|deliver\\w*|bhejoge)|kahan hai|(?:order|parcel) kahan|status"),
  /कब (?:तक )?(?:आएगा|आयेगा|मिलेगा|आओगे)|कहाँ है|कहां है/u, /எப்போது (?:வரும்|கிடைக்கும்|வருவீர்கள்)|எப்ப வரும்|எங்கே இருக்கு/u, word('eppo varum|enga iruk\\w*'),
]
const RECEIVED = [
  word("(?:already )?(?:received|got|collected)(?: (?:it|my|the|this|order|parcel|already|yesterday|today))+|already (?:delivered|received|got)(?: \\w+)?|(?:order|parcel|mujhe|saman) (?:mil gaya|mil chuka|mila gaya)(?: \\w+)?|mil gaya(?: hai)?"),
  /मिल (?:गया|चुका)/u, /கிடைத்துவிட்டது|கிடைச்சிடுச்சு|வந்துவிட்டது|வாங்கிவிட்டேன்/u, word('kedachiduchu|vandhuduchu'),
]
const NOT_RECEIVED = /not (?:yet )?(?:received|got|delivered)|(?:haven'?t|didn'?t|never|have not|did not) (?:receive|get|got)|nahi mila|नहीं मिला|கிடைக்கவில்லை|கிடைக்கல/u
const PAID = [word("(?:already|have) paid(?: \\w+){0,3}|i paid(?: \\w+){0,3}|payment (?:done|completed|made|ho gaya|kar diya)|paid already|paise de diye|pay kar diya"), /भुगतान (?:कर दिया|हो गया)|पेमेंट (?:कर दिया|हो गया)|पैसे दे दिए/u, /பணம் (?:செலுத்திவிட்டேன்|கட்டிட்டேன்|கட்டிவிட்டேன்)/u]
const FAKE = [
  word("(?:nobody|no one|no-one|noone|none|courier never|delivery boy never|delivery guy never|he never|never) (?:came|come|called|visited|arrived|showed up|rang)(?: \\w+)?|(?:courier|delivery boy|delivery guy|delivery man|he|they|you) (?:did not|didn'?t) (?:come|came|call|called|visit|ring|even come|even call)(?: \\w+)?|fake (?:attempt|update|remark|delivery)|(?:i|we) (?:was|were)(?: \\w+)? (?:at )?home(?: \\w+)?|koi (?:aaya|aya) (?:hi )?(?:nahi|nahin|nhi)|koi (?:nahi|nahin|nhi) (?:aaya|aya)|main ghar (?:pe|par) (?:hi )?tha|call (?:nahi|nhi) (?:aaya|aya|kiya)"),
  /कोई (?:नहीं )?आया(?: ही)?(?: नहीं)?|मैं घर पर (?:ही )?(?:था|थी)|कॉल नहीं (?:आया|किया)/u, /யாரும் வர(?:வில்லை|ல)|வீட்டில்தான் இருந்தேன்|அழைக்கவில்லை/u, word('yaarum varala|yaarum vara ?illa'),
]
const NOT_HOME = /(?:not|wasn'?t|weren'?t) (?:at )?home|ghar (?:pe|par) nahi|घर पर नहीं/u
const ADDRESS_ISSUE = [
  word("(?:address|pin ?code|house (?:no|number)|landmark)(?: \\w+){0,4} (?:wrong|incorrect|changed?|missing|incomplete|galat|update|alag|different|badal\\w*|not correct|not right)|(?:wrong|incorrect|incomplete|new|change|changed|update|correct|different|galat|naya|sahi|another|other)(?: \\w+){0,2} (?:address|pin ?code|location|house number)|(?:shifted|moved)(?: \\w+){0,3}|address (?:change|badal\\w*|galat|update)(?: \\w+){0,2}|deliver(?: \\w+){0,2} (?:to|at) (?:my )?(?:office|another|different|other)(?: \\w+)?"),
  /पता (?:गलत|बदल|अलग|अधूरा|नया)|(?:गलत|नया|सही|दूसर[ाे]) पत[ाे]|पिन ?कोड गलत/u, /முகவரி[^.]{0,8}(?:தவறு|தப்பு|மாற்ற|மாறி|வேறு)|(?:தவறான|புதிய|சரியான) முகவரி|பின் ?கோடு தவறு/u, word('address thappu|address maathanum|address maar\\w*'),
]
const ADDRESS_OK = [word("(?:address|location|pin ?code)(?: \\w+){0,2} (?:is )?(?:correct|right|fine|same|sahi|theek|ok|okay)(?: \\w+)?|same address(?: \\w+)?|(?:address|pata) (?:sahi|theek|wahi)(?: \\w+)?"), /पता (?:सही|ठीक|वही)/u, /முகவரி சரி/u]
const NO_LANDMARK = [word("no landmark|(?:there is |there'?s )?no(?:thing)? (?:nearby|landmark)|without landmark|landmark (?:nahi|nahin|nhi|not)(?: \\w+){0,2}|(?:koi|no) landmark(?: \\w+){0,2} (?:nahi|nahin|nhi)(?: \\w+)?|don'?t (?:have|know)(?: \\w+){0,2} landmark|none"), /लैंडमार्क (?:नहीं|नही)|कोई लैंडमार्क नहीं/u, /(?:லேண்ட்மார்க்|அடையாளம்) (?:இல்லை|எதுவும் இல்லை)/u]

const YES = [
  word("yes+|yess*|yep|yeah|yea|yup|ya|yaa|y|ok+|okay|okey|oky|k|kk|sure|correct|right|confirm|confirmed|done|fine|perfect|absolutely|definitely|exactly|of course|go ahead|please do|works|that works|sounds good|agreed|proceed|do it"),
  word('haan+|haa+n?|han|ha|hanji|haanji|ji|jee|sahi|theek|thik|thick|teek|tik|bilkul|pakka|kar do|kardo|kar dijiye|kar dijiye|chalega|chalegi|zaroor|sahi hai|ho jayega|badhiya'),
  word('हाँ|हां|हा|हाँजी|जी|सही|ठीक|बिल्कुल|बिलकुल|पक्का|कर दो|कर दीजिए|कर दीजिये|कन्फर्म|ओके|यस|चलेगा|जरूर|हो जाएगा'),
  stem('ஆம்|ஆமாம்|ஆமா|சரி|ஓகே|ஓ கே|நிச்சயமாக|கண்டிப்பாக|உறுதி|செய்யுங்கள்|பண்ணுங்க|யெஸ்'), word('aama+|aamam?|sari+|seri|sarI|correctu|pannunga|kandippa'),
  /^[\s👍👌✅🙏💯🆗]*[👍👌✅🆗💯]/u,
]
const NO = [
  word("no+|nope|nah|na|n|not (?:correct|right|ok|okay|good|fine|this|that|possible|available|convenient)|incorrect|wrong|that'?s wrong|isn'?t (?:right|correct)|won'?t work|doesn'?t work|can'?t|cannot|change (?:it|that|this|the \\w+)|disagree"),
  word("nahi+|nahin|nhi|nai|naa+|galat|mat karo|mat karna|sahi nahi|theek nahi|badal\\w*|badlo"), word('नहीं|नही|ना|गलत|मत करो|मत करना|मत कीजिए|बदलो|बदल दो|बदलना'),
  stem('இல்லை|இல்ல|தவறு|தப்பு|வேண்டாம்|வேணாம்|முடியாது|மாற்ற'), word('illai?|illa|thappu|vendam|venaam|mudiyadhu'), /[👎❌🚫]/u,
]
const SHORT_YES = /^(?:good|great|nice|cool|super|excellent|thumbs up)[.! ]*$/u
const OFF_TOPIC = [
  word("cricket|score|scores|match|ipl|football|weather|movie|song|news|joke|recipe|election|recommend|suggest|bitcoin|stock market|horoscope|who won|capital of|(?:accha|best|good|achha) (?:phone|mobile|laptop|restaurant)|kaun jeeta|kaun jita|mausam|gaana|chutkula"),
  stem('मैच|क्रिकेट|स्कोर|मौसम|फिल्म|गाना|चुटकुला|चुनाव|மேட்ச்|கிரிக்கெட்|ஸ்கோர்|வானிலை|படம்|பாட்டு|ஜெயித்த|தேர்தல்'),
]
/** "not wrong", "no problem", "no issue": agreement that contains a negative word. */
const POLITE_NO = /\bno (?:problem|issue|issues|worries|doubt|prob)\b|koi (?:baat|dikkat|problem) nahi|कोई (?:बात|दिक्कत) नहीं|பரவாயில்லை|not wrong/gu
const THANKS = [word('thanks?|thank ?(?:you|u)|thx|ty|tysm|dhanyavaa?d|shukriya|nandri|great|cool|nice'), /धन्यवाद|शुक्रिया|நன்றி|^[\s🙏😊🙂]+$/u]

export interface ParseContext { now: Date; stage: Stage; brand?: string }

export function understand(raw: string, ctx: ParseContext): Understanding {
  const text = clean(raw).slice(0, 1000)
  const t = fold(text)
  const expecting = ctx.stage === 'address' || ctx.stage === 'landmark'
  const address = parseAddress(text, { expecting, expectingLandmark: ctx.stage === 'landmark' })
  const hasAddress = !!(address.line1 || address.landmark || address.pincode)
  // Words inside an address ("Monday Market", "Cash Colony", "near bus stop") must not be read as intents.
  const talk = hasAddress ? fold(address.leftover) : t
  const when = parseWhen(talk, ctx.now)

  const brandless = ctx.brand ? t.replaceAll(ctx.brand.toLowerCase(), ' ') : t
  if (any(talk, ...OFF_TOPIC) && !when.slot) when.dates = []
  const optOut = STOP_ALONE.test(t) || any(talk, ...STOP_MESSAGES)
  const scamQuestion = /(?:scam|fraud|spam|fake)[^.]*\?/u.test(t)
  const abuse = !optOut && any(brandless, ...ABUSE) && !scamQuestion && !(hasAddress && !any(talk, ...ABUSE))
  const money = any(talk, ...MONEY)

  const rtoNegated = any(talk, ...RTO_NEGATED)
  const callFirst = any(talk, ...CALL_FIRST)
  const received = !NOT_RECEIVED.test(talk) && any(talk, ...RECEIVED)
  const keepRaw = any(talk, ...KEEP)
  // "Don't come tomorrow" and "not today" reject a day, not the order.
  const orderedByOther = /(?:brother|sister|wife|husband|son|daughter|father|mother|mom|dad|family|roommate)(?: \w+){0,3} (?:ordered|order)|(?:bhai|behen|papa|mummy|beta|beti|biwi|pati|wife|didi|bhaiya) ne|(?:भाई|बहन|पापा|मम्मी|बेटे|बेटी|पत्नी|पति) ने|(?:தம்பி|அண்ணன்|அக்கா|தங்கை|அப்பா|அம்மா|மகன்|மகள்|மனைவி|கணவர்) (?:தான் )?ஆர்டர்/u.test(talk)
  const strongRto = any(talk, ...RTO) && !rtoNegated && !orderedByOther
  const whenGiven = when.dates.length > 0 || !!when.slot
  const softRejectOnly = /வேண்டாம்|வேணாம்|vendam|venaam/u.test(talk) && whenGiven && !/ரத்து|திருப்பி|ஆர்டர்|cancel|return/u.test(talk)
  const wapasBhejo = /(?:wapas|vapas|waapas) (?:bhej do|bhejo|aao|aa jao|aana)|वापस (?:भेज दो|आ जा|आइए|आना)/u.test(talk) && whenGiven
  const rto = strongRto && !softRejectOnly && !wapasBhejo
  const keep = (keepRaw || rtoNegated || orderedByOther) && !rto

  const prepaidNegated = any(talk, ...PREPAID_NEGATED)
  const prepaid = !prepaidNegated && !rto && any(talk, ...PREPAID)
  const cash = !prepaid && !NO_CASH.test(talk) && (prepaidNegated || any(talk, ...CASH))
  const human = !callFirst && any(talk, ...HUMAN) && !(hasAddress && !address.leftover)
  const fakeAttempt = any(talk, ...FAKE) && !NOT_HOME.test(talk)
  const info = any(talk, ...INFO)
  const polite = talk.replace(POLITE_NO, ' ')
  const no = any(polite, ...NO)
  const yes = any(polite.replace(/not (?:ok|okay|right|correct|fine|good)|(?:sahi|theek|thik) (?:nahi|nahin|nhi)|(?:सही|ठीक) (?:नहीं|नही)|சரியில்லை|சரி இல்லை|சரியல்ல/gu, ' no '), ...YES)

  const short = t.split(/\s+/).length <= 7

  const u: Understanding = {
    lang: detectLanguage(raw), optOut, abuse, money, rto, keep, prepaid, cash, human, info,
    price: any(talk, ...PRICE), eta: any(talk, ...ETA) && !whenGiven, received, fakeAttempt, paid: any(talk, ...PAID),
    addressIssue: any(t, ...ADDRESS_ISSUE), addressOk: any(talk, ...ADDRESS_OK), noLandmark: any(talk, ...NO_LANDMARK), callFirst,
    yes: yes || SHORT_YES.test(t), no: no || /சரியில்லை|சரி இல்லை|சரியல்ல/u.test(talk), thanks: any(talk, ...THANKS),
    dates: when.dates, slot: when.slot, anySlot: when.anySlot, farFuture: when.farFuture, address, understood: true,
  }
  u.understood = optOut || abuse || money || rto || keep || prepaid || cash || human || info || u.price || u.eta || received || fakeAttempt
    || u.paid || u.addressIssue || u.addressOk || u.noLandmark || callFirst || (short && (u.yes || u.no || u.thanks)) || u.dates.length > 0 || !!u.slot || u.anySlot || u.farFuture || hasAddress
  return u
}
