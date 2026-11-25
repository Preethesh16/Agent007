// These features describe combinations in message text. They never authorize blocking.
const delivery = /\b(?:parcel|package|courier|shipment|delivery|colis|paquete|entrega|pakket)\b|पार्सल|डिलीवरी|ಪಾರ್ಸೆಲ್|ವಿತರಣೆ/iu;
const deliveryProblem = /\b(?:failed|missed|held|returned|incomplete|incorrect|undeliverable|reschedule|redelivery|re-delivery|customs|postage|fee|address)\b|पता|शुल्क|ವಿಳಾಸ|ಶುಲ್ಕ/iu;
const service = /\b(?:bank|account|card|kyc|banking|wallet|cuenta|compte|banco|rekening)\b|खाता|बैंक|केवाईसी|ಖಾತೆ|ಬ್ಯಾಂಕ್/iu;
const restriction = /\b(?:restricted|disabled|suspended|locked|blocked|deactivat\w*|expir\w*|unauthori[sz]ed|unrecognized|unrecognised|unusual|fraud alert)\b|बंद|ब्लॉक|ನಿರ್ಬಂಧ|ಸ್ಥಗಿತ|ಬ್ಲಾಕ್|ಮುಚ್ಚಲಾಗ|ಅಮಾನತು|ನಿಷ್ಕ್ರಿಯ|ಅವಧಿ ಮುಗಿದ/iu;
const obligation = /\b(?:toll|tax|parking|fine|utility bill|electricity bill)\b|चालान|ಬಿಲ್/iu;
const paymentDemand = /\b(?:unpaid|overdue|outstanding|past due|penalty|pay now|pay immediately)\b|बकाया|ಬಾಕಿ/iu;
const familyGreeting = /^(?:(?:hi|hey|hello|dear|hallo|hola)[,!]?\s+)?(?:mum|mom|mama|mummy|dad|daddy|papa|grandma|grandpa|nan|moeder|papá|mamá)(?=$|[\s,!?.])/iu;
const contactChange = /\b(?:new (?:phone |mobile |cell |telephone )?number|changed (?:my )?number|(?:lost|broke|broken|damaged|replaced) (?:my |the )?(?:phone|mobile)|(?:new|another) phone|(?:this|here) is my (?:new|other) (?:contact|sim)|(?:nieuw|nueva|nouveau) (?:nummer|número|numéro))\b|नया नंबर|ಹೊಸ ಸಂಖ್ಯೆ/iu;
const contactSwitch = /\b(?:whats\s*app|text (?:me|back|this number)|(?:call|message|contact|reply to|send a message to) (?:me|back|this number|my new number)|(?:save|add|use) (?:this|my new|the new) (?:contact|number))\b/iu;
const credentialDisclosure=[
  /(?:\b(?:otp|upi[ -]?pin|cvv)\b|ಒಟಿಪಿ|ಓಟಿಪಿ|ಯುಪಿಐ ಪಿನ್|ಪಾಸ್‌?ವರ್ಡ್).{0,32}(?:ಹಂಚಿಕೊಳ್ಳಿ|ಹಂಚಿ|ಕಳುಹಿಸಿ|ತಿಳಿಸಿ|ಹೇಳಿ|ನೀಡಿ)/iu,
  /\b(?:reply(?: to (?:us|this (?:message|text|sms)))? with|send (?:us|me)|text (?:us|me)|message (?:us|me))\s+(?:(?:your|the|a|bank|security)\s+){0,3}(?:otp|upi[ -]?pin|cvv|one[ -]time (?:password|code)|password)\b/iu,
  /^\s*(?:(?:please|kindly)\s+)?(?:send|share|forward)\s+your\s+(?:otp|upi[ -]?pin|cvv|one[ -]time (?:password|code)|password)\b/iu,
  /(?:\b(?:otp|upi[ -]?pin|cvv)\b|ओटीपी|यूपीआई पिन|सीवीवी|पासवर्ड).{0,28}(?:भेजें|भेजो|बताएं|बताएँ|बताओ|साझा करें|\b(?:bhejo|bhej\s*do|batao|bata\s*do)\b)/iu,
];
const safetyAdvice = /ಬೇಡಿ|ಬಾರದು|ಕೂಡದು|ಎಂದಿಗೂ|कभी भी|नहीं|मत\s|न\s+(?:भेज|बत|साझा)|\b(?:never|do not|don['’]t|mat|nahi|nahin)\b/iu;
const disclosureException = /ಹೊರತು|सिवाय|\b(?:except|unless)\b/iu;
const transaction = /\b(?:transaction|purchase|charge[ds]?|debit(?:ed)?|withdrawal|transfer)\b/iu;
const dispute = /\b(?:if (?:this (?:was|is) not you|(?:it|that) wasn['’]t you|you (?:did not|didn['’]t) (?:make|authori[sz]e|recognize))|to (?:stop|cancel|reverse) (?:this|the|that|a) (?:payment|charge|transaction|transfer|purchase|withdrawal))\b/iu;
const callSuppliedNumber = /\b(?:call|ring|phone|dial)\b.{0,24}(?<!\d)\+?(?:\d[(). \-]*){8,14}\d(?!\d)/iu;
const kannadaLink = /ಲಿಂಕ್/iu;
const kannadaLinkInstruction = /ಕ್ಲಿಕ್|ತೆರೆಯಿರಿ|ನವೀಕರಿಸಿ|ಪರಿಶೀಲಿಸಿ|ದೃಢೀಕರಿಸಿ/iu;
const englishLinkInstruction = /\b(?:click|tap|follow|open|use)\s+(?:(?:on|this|the|given|provided|following)\s+){0,4}(?:link|url|here)\b/iu;

// A scheme-less address is only a cue. This code does not guess which URL a user would open.
const bareDestination = /(?<![\p{L}\p{N}.@_/-])(?:www\.[a-z0-9-]+\.[a-z]{2,}|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/[a-z0-9?%_-])/iu;

export function smsLureEvidence(text: string, hasDestination: boolean, allDestinationsMatchBrand: boolean) {
  const reasons: {code:string;detail:string}[] = [];
  const clauses=text.split(/[.!?।;]+/u);
  if (familyGreeting.test(text) && contactChange.test(text) && contactSwitch.test(text)) {
    reasons.push({code:'sms_family_lure',detail:'The message claims a family contact changed and asks you to switch channels. Verify using their previous number or another known contact.'});
  }
  if (service.test(text) && clauses.some(clause=>
    credentialDisclosure.some(pattern=>pattern.test(clause))&&(!safetyAdvice.test(clause)||disclosureException.test(clause)))) {
    reasons.push({code:'sms_credential_lure',detail:'The message asks you to share a banking security code or password. Verify through the official service.'});
  }
  if(transaction.test(text)&&dispute.test(text)&&callSuppliedNumber.test(text)){
    reasons.push({code:'sms_callback_lure',detail:'The message claims a disputed transaction and asks you to call a number it supplies. Contact the institution through a known channel.'});
  }
  const destinationCue=bareDestination.test(text)||(hasDestination&&!allDestinationsMatchBrand);
  const explicitRedirect=!allDestinationsMatchBrand&&(kannadaLink.test(text)&&kannadaLinkInstruction.test(text)
    ||clauses.some(clause=>englishLinkInstruction.test(clause)&&!safetyAdvice.test(clause)));
  if (destinationCue && delivery.test(text) && deliveryProblem.test(text)) {
    reasons.push({code:'sms_delivery_lure',detail:'The message combines a delivery issue with a link. Check the order through the retailer or carrier directly.'});
  }
  if ((destinationCue||explicitRedirect)&&service.test(text)&&restriction.test(text)) {
    reasons.push({code:'sms_account_lure',detail:'The message claims an account or service problem and directs you to a link. Check directly through the service.'});
  }
  if (destinationCue && obligation.test(text) && paymentDemand.test(text)) {
    reasons.push({code:'sms_payment_lure',detail:'The message links a claimed overdue charge or penalty to a destination. Check the charge through the official service.'});
  }
  return reasons;
}
