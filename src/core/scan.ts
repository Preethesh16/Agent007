import { getDomain } from 'tldts';
import { smsSignal } from './sms-model';
import { smsLureEvidence } from './sms-evidence';

export const MAX_TEXT = 16_384;
export const MAX_TARGETS = 8;
export const MAX_URL = 4096;
export const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
// A textarea normalizes line endings. A CRLF pair can consume two input characters.
export function previewScanText(text:string) {
  const limit=MAX_TEXT+1;
  return text.slice(0,2*limit).replace(/\r\n?/g,'\n').slice(0,limit);
}
export type Kind = 'email' | 'sms' | 'url' | 'website' | 'message';
export type Verdict = 'verified_threat' | 'suspicious' | 'no_clear_indicators' | 'unable_to_assess';
export type Coverage = 'observed' | 'unavailable' | 'error';
export type Action = 'verify_independently' | 'verify_payment' | 'avoid_destination' | 'review_coverage';
export type Observation = {
  id: string; code: string; source: 'email' | 'sms' | 'website' | 'url' | 'message';
  detail: string;
};
export type ScanRequest = {
  kind: Kind; text?: string; urlText?: string; url?: string; from?: string; fromName?: string; replyTo?: string;
  screenshot?: {mime:'image/png'|'image/jpeg';data:string};
  links?: {url: string; label?: string}[]; formActions?: string[]; formGetActions?:string[];
  sensitiveForm?: boolean; attachmentCount?: number; qrCount?: number; attachmentQr?:Coverage;
  destinationsIncomplete?:boolean; pageIncomplete?:boolean;
};
export type Assessment = {
  verdict: Verdict; action: Action; evidence: Observation[]; verifiedUntil?:number;
  coverage: Record<string, Coverage>; domain?: string; model?: { evidenceIds: string[]; action: Action };
};
export type Reputation = {state: Coverage; match: boolean; expiresAt?:number};
export type Lookup = (url: string) => Reputation | Promise<Reputation>;
export const activeReputationMatch=(result:Reputation,now=Date.now())=>
  result.state==='observed'&&result.match&&(result.expiresAt===undefined||result.expiresAt>now);
type Brand = {name: string; aliases: RegExp; domains: string[]; delegatedForms?: {page:string; action:string}[]};
const brands: Brand[] = [
  {name: 'Demo Bank', aliases: /\bdemo bank\b/i, domains: ['demobank.example'], delegatedForms:[
    {page:'https://demobank.example/login',action:'https://login.demo-idp.example/session'},
  ]},
  {name: 'State Bank of India', aliases: /\b(?:state bank of india|sbi)\b/i,
    domains: ['sbi.bank.in', 'sbi.co.in', 'bank.sbi', 'onlinesbi.sbi']},
  {name: 'India Post', aliases: /\bindia post\b/i, domains: ['indiapost.gov.in']},
  {name: 'NPCI', aliases: /\b(?:npci|national payments corporation of india)\b/i, domains: ['npci.org.in']},
];

export function parseTarget(value: string) {
  if (typeof value !== 'string' || value.length > MAX_URL) return;
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
    url.hash = '';
    const domain = getDomain(url.hostname, {allowPrivateDomains: true}) ?? url.hostname;
    return {url: url.href, domain, hostname: url.hostname};
  } catch {
    return;
  }
}

// Compare only the bounded hostname against the built-in identity registry.
function lookalikeBrand(target: NonNullable<ReturnType<typeof parseTarget>>) {
  const tokens=target.hostname.split(/[.-]/);
  return brands.find(brand=>!brand.domains.includes(target.domain) && brand.domains.some(domain=>{
    const expected=domain.split('.')[0];
    return tokens.some(token=>{
      if(token===expected) return true;
      if(expected.length<6||token.length!==expected.length) return false;
      const index=Array.from(expected).findIndex((character,i)=>character!==token[i]);
      return index>=0&&index<expected.length-1
        && token.slice(index,index+2)===expected[index+1]+expected[index]
        && token.slice(index+2)===expected.slice(index+2);
    });
  }));
}

function authenticationCue(target: NonNullable<ReturnType<typeof parseTarget>>) {
  const path=new URL(target.url).pathname;
  return /(?:^|[./_-])(?:login|signin|verify|kyc|password|payment)(?=$|[./_-])/i.test(target.hostname+'/'+path);
}

export function isScanRequest(value: unknown): value is ScanRequest {
  if (!value || typeof value !== 'object') return false;
  const r = value as ScanRequest;
  return ['email','sms','url','website','message'].includes(r.kind)
    && (r.screenshot === undefined || (r.kind==='message'||r.kind==='website')
      && !!r.screenshot && typeof r.screenshot === 'object'
      && ['image/png','image/jpeg'].includes(r.screenshot.mime)
      && typeof r.screenshot.data === 'string' && r.screenshot.data.length > 0
      && r.screenshot.data.length <= Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4
      && /^[A-Za-z0-9+/]+={0,2}$/.test(r.screenshot.data))
    && [r.text,r.url,r.from,r.replyTo].every(v => v === undefined || typeof v === 'string' && v.length <= MAX_TEXT)
    && (r.fromName === undefined || r.kind==='email' && typeof r.fromName === 'string' && r.fromName.length <= 320)
    && (r.urlText === undefined || r.kind!=='website'
      && typeof r.urlText === 'string' && r.urlText.length <= MAX_TEXT)
    && (r.destinationsIncomplete === undefined || (r.kind==='email'||r.kind==='website'||r.kind==='message')
      && typeof r.destinationsIncomplete==='boolean')
    && (r.pageIncomplete === undefined || r.kind==='website' && typeof r.pageIncomplete==='boolean')
    && (r.links === undefined || Array.isArray(r.links) && r.links.length <= 24
      && r.links.every(l => !!l && typeof l.url === 'string' && l.url.length <= MAX_URL
        && (l.label === undefined || typeof l.label === 'string' && l.label.length <= 320)))
    && (r.formActions === undefined || Array.isArray(r.formActions) && r.formActions.length <= 8
      && r.formActions.every(v => typeof v === 'string' && v.length <= MAX_URL))
    && (r.formGetActions === undefined || r.kind==='website'&&Array.isArray(r.formGetActions)
      && r.formGetActions.length+(r.formActions?.length??0)<=8
      && r.formGetActions.every(v=>typeof v==='string'&&v.length<=MAX_URL))
    && (r.sensitiveForm === undefined || typeof r.sensitiveForm === 'boolean')
    && (r.attachmentQr === undefined || r.kind==='email' && ['observed','unavailable','error'].includes(r.attachmentQr))
    && [r.attachmentCount, r.qrCount].every(v => v === undefined || Number.isSafeInteger(v) && v >= 0 && v <= 1000);
}

function addressDomain(value?: string) {
  const raw=value?.trim();
  const mailbox=raw?.match(/^(?:"(?:[^"\\\r\n]|\\[^\r\n])*"\s*|[^"<>,;]*)<([^<>]+)>$/u)?.[1].trim()??raw;
  const domain = mailbox?.match(/^(?:[^\s"<>,;@]+|"(?:[^"\\\r\n]|\\[^\r\n])*")@([\p{L}\p{M}\p{N}.-]+)$/u)?.[1];
  return domain ? parseTarget('https://' + domain)?.domain : undefined;
}
const patterns = {
  account: /(?:verify|confirm|update|unlock|restore|share|enter|submit|provide|send|batao|bhejo).{0,55}(?:account|credentials|password|otp|pin|kyc)|(?:otp|password|pin|kyc).{0,38}(?:share|send|update|enter|batao|bhejo)|(?:ओटीपी|पासवर्ड|ಪಾಸ್‌?ವರ್ಡ್|ಒಟಿಪಿ).{0,35}(?:भेज|बत|साझा|ಹಂಚಿ|ಕಳುಹಿ)/iu,
  payment: /(?:chang\w*|updat\w*|new|different|replac\w*|revis\w*).{0,46}(?:bank|payment|account|routing|ifsc|upi).{0,18}(?:details|instructions|number|account|id|code)|(?:send|pay|transfer).{0,38}(?:fee|money|upi|amount)|(?:पैसे|भुगतान|ಹಣ).{0,25}(?:भेज|करें|ಕಳುಹಿ|ಪಾವತಿಸಿ)/iu,
  install: /(?:install|download|sideload).{0,40}(?:apk|remote access|application|\bapp\b)/iu,
  pressure: /\b(?:urgent|immediately|suspended|blocked|frozen|last chance|act now)\b|तुरंत|ನಿರ್ಬಂಧ/iu,
};
const standaloneCredentialAdvisory = /(^|[.!?]\s+)(?:never|do not|don['’]t)\s+(?:share|send|disclose|give|enter|provide|submit)\s+(?:(?:your|the|any|one-time|online|bank|banking|account|login|card)\s+){0,4}(?:otp|pin|password|credentials|verification code)(?:\s*(?:,|\band\b|\bor\b)\s*(?:otp|pin|password|credentials|verification code)){0,4}(?:\s+with\s+(?:anyone|anybody|others))?(?=[.!?](?:\s|$)|$)/giu;
const emailCredentialReply = /(?:^|[.!?:]\s+)\s*(?:please\s+)?reply\s+with\s+(?:(?:your|the|banking|account|login)\s+){0,3}(?:otp|pin|password|credentials|verification code)\b/imu;
export async function assess(request: ScanRequest, lookup: Lookup = () => ({state: 'unavailable', match: false}), options: {smsClassifier?:boolean} = {}): Promise<Assessment> {
  if (!isScanRequest(request)) throw new Error('Invalid scan input.');
  const evidence: Observation[] = [];
  const add = (code: string, source: Observation['source'], detail: string) => {
    if (!evidence.some(item => item.code === code && item.detail === detail)) {
      evidence.push({id: `E${evidence.length + 1}`, code, source, detail});
    }
  };
  const coverage: Assessment['coverage'] = {};
  const website = request.kind==='website';
  const primaryPage = parseTarget(request.url ?? '');
  const normalizedText=(request.text??'').normalize('NFKC');
  const body=normalizedText.replace(/\s+/g,' ').trim();
  const identity = [request.fromName ?? '',request.from ?? '',body].join(' ');
  const brand = brands.find(b => b.aliases.test(identity));
  const requestText=body.replace(standaloneCredentialAdvisory,'$1');
  const account=patterns.account.test(requestText)||request.kind==='email'&&emailCredentialReply.test(normalizedText);
  const payment = patterns.payment.test(body);
  const change = /(?:please|must|kindly|need to|effective immediately).{0,25}(?:change|update|replace|use(?:\s+the)?\s+new).{0,35}(?:bank|payment|account).{0,30}(?:details|instructions|number|account)/iu.test(body);
  const smsModel = options.smsClassifier !== false && request.kind === 'sms' && smsSignal(body);
  const install = patterns.install.test(body);
  const pressure = patterns.pressure.test(body);
  if (account) add('account_request', request.kind, 'The wording suggests a request to verify an account or provide credentials.');
  if (payment || change) add('payment_request', request.kind, 'The wording suggests new payment instructions or a request to transfer money.');
  if (smsModel) add('sms_text_model','sms','The prototype message classifier found text associated with scam fixtures.');
  if (install) add('app_request', request.kind, 'The message asks the recipient to install software.');
  if (pressure) add('urgency', request.kind, 'The wording attempts to create urgency.');
  if (brand) add('claimed_brand', request.kind, `The content mentions ${brand.name}.`);

  const from = addressDomain(request.from);
  const reply = addressDomain(request.replyTo);
  const mismatch = Boolean(from && reply && from !== reply);
  if (mismatch) add('reply_mismatch', 'email', `Sender uses ${from}; replies go to ${reply}.`);
  let senderBrandMismatch=false;
  if (request.kind === 'email') {
    const displayName=request.fromName?.normalize('NFKC');
    const senderBrands=displayName?brands.filter(organization=>organization.aliases.test(displayName)):[];
    if(from&&senderBrands.length===1&&!senderBrands[0].domains.includes(from)){
      senderBrandMismatch=true;
      add('sender_brand_mismatch','email',`The sender name mentions ${senderBrands[0].name}, but the mailbox uses ${from}.`);
    }
    coverage.sender = from ? 'observed' : 'unavailable';
    coverage.authentication = 'unavailable';
    coverage.attachmentQr = request.attachmentQr??'unavailable';
    if (request.attachmentCount) add('attachments', 'email', `${request.attachmentCount} attachment(s) present. Files were not executed.`);
    if (request.qrCount) add('attachment_qr', 'email', 'A QR code was decoded from a supported attached image.');
  }
  coverage.content = body ? 'observed' : 'unavailable';
  if (website) coverage.page = request.pageIncomplete?'unavailable':'observed';
  if (request.sensitiveForm) add('sensitive_form', 'website', 'The visible page contains a sensitive input field.');

  // Message wording is normalized for heuristics. Exact reputation uses the original URL token.
  const urlText = request.urlText ?? request.text ?? '';
  const textUrls = website ? [] : Array.from(urlText.matchAll(/(?:^|[\s<>"])(https?:\/\/[^\s<>"]+)/giu),match=>match[1]);
  const exactUrls=[request.url, ...(request.links ?? []).map(l => l.url), ...(request.formActions ?? []), ...textUrls];
  const getActions=request.formGetActions??[];
  const urls=[...exactUrls,...getActions];
  const exactTargets=new Set<string>();
  const targets = new Map<string, NonNullable<ReturnType<typeof parseTarget>>>();
  let invalidDestination=false;
  for (const [index,candidate] of urls.entries()) {
    if (!candidate) continue;
    const parsed = parseTarget(candidate);
    if(!parsed){invalidDestination=true;continue;}
    targets.set(parsed.url,parsed);
    if(index<exactUrls.length) exactTargets.add(parsed.url);
  }
  const limited = [...targets.values()].slice(0, MAX_TARGETS);
  coverage.destinations = request.destinationsIncomplete || getActions.length || targets.size > MAX_TARGETS || invalidDestination
    ? 'unavailable' : limited.length ? 'observed' : 'unavailable';
  const primary = website?primaryPage:primaryPage??limited[0];
  const formTargets = new Set([...(request.formActions??[]),...getActions].flatMap(action=>{
    const parsed=parseTarget(action);
    return parsed?[parsed.url]:[];
  }));
  const insecureForm = website && request.sensitiveForm && primaryPage?.url.startsWith('https:')
    && [...formTargets].some(url=>url.startsWith('http:'));
  if(insecureForm) add('form_downgrade','website','This HTTPS page points a sensitive form to an unencrypted HTTP address.');
  const delegatedForm = (target:NonNullable<ReturnType<typeof parseTarget>>) => website && request.sensitiveForm&&exactTargets.has(target.url)
    && brand?.delegatedForms?.some(pair=>pair.page===primaryPage?.url&&pair.action===target.url);
  const plainMessage = request.kind==='sms'||request.kind==='message';
  const smsLures = plainMessage ? smsLureEvidence(body, limited.length>0,
    !!brand && targets.size>0 && [...targets.values()].every(target=>brand.domains.includes(target.domain))) : [];
  for(const clue of smsLures) add(clue.code,'sms',clue.detail);
  let brandMismatch = false;
  let labelMismatch = false;
  let externalForm = false;
  let corroboratedLookalike = false;
  for (const target of limited) {
    const lookalike=lookalikeBrand(target);
    if(lookalike) {
      add('brand_domain_lookalike','url',`${target.domain} resembles a configured domain for ${lookalike.name}.`);
      const cue=authenticationCue(target);
      if(cue) add('url_sensitive_route','url','The URL uses sign-in, verification or payment wording.');
      if(cue||request.sensitiveForm||account||payment) corroboratedLookalike=true;
    }
    const pageOrForm = !website || target.url===primaryPage?.url || formTargets.has(target.url);
    if (brand && pageOrForm && !brand.domains.includes(target.domain) && !delegatedForm(target)) {
      brandMismatch = true;
      add('brand_mismatch','url', `${target.domain} is outside the configured domains for ${brand.name}.`);
    }
  }
  for (const item of request.links ?? []) {
    const actual = parseTarget(item.url);
    const displayed = item.label && parseTarget(item.label);
    if (actual && displayed && actual.domain !== displayed.domain) {
      labelMismatch = true;
      add('link_label_mismatch','url', `Link displays ${displayed.domain} but targets ${actual.domain}.`);
    }
  }
  for (const target of limited) {
    if (primary && formTargets.has(target.url) && primary.domain !== target.domain && !delegatedForm(target)) {
      externalForm = true;
      add('form_destination','website', `A form points to ${target.domain}, a different controlling domain.`);
    }
  }
  const results = await Promise.all(limited.filter(target=>exactTargets.has(target.url)).map(async target => {
    try { return {target, result: await lookup(target.url)}; }
    catch { return {target, result: {state: 'error', match: false} as Reputation}; }
  }));
  const decidedAt=Date.now();
  coverage.reputation = results.some(x => x.result.state === 'error') ? 'error'
    : results.length && results.every(({result})=>result.state==='observed'
      &&(!result.match||activeReputationMatch(result,decidedAt))) ? 'observed' : 'unavailable';
  const confirmed = results.filter(x => activeReputationMatch(x.result,decidedAt));
  const verificationDeadlines=confirmed.flatMap(({result})=>result.expiresAt===undefined?[]:[result.expiresAt]);
  const verifiedUntil=verificationDeadlines.length?Math.min(...verificationDeadlines):undefined;
  for (const {target} of confirmed) add('verified_url', 'url', `A verified threat rule matches a URL on ${target.domain}.`);
  const messageContext = !website || request.sensitiveForm;
  const finding = (messageContext && ((account && (brandMismatch || senderBrandMismatch || mismatch || labelMismatch || pressure))
    || (payment && (mismatch || senderBrandMismatch || brandMismatch || labelMismatch || pressure))
    || install && (pressure || senderBrandMismatch || brandMismatch) || change))
    || smsLures.length>0 || smsModel && (account || payment || install)
    || corroboratedLookalike || labelMismatch || insecureForm || Boolean(request.sensitiveForm && (brandMismatch || externalForm));
  const insufficient = !body && !primary && !request.sensitiveForm
    || request.kind === 'url' && !primary
    || request.kind === 'url' && !!primary && coverage.reputation !== 'observed' && !finding;
  const verdict: Verdict = confirmed.length ? 'verified_threat' : finding ? 'suspicious'
    : insufficient ? 'unable_to_assess' : 'no_clear_indicators';
  const action: Action = verdict === 'verified_threat' ? 'avoid_destination' : finding && (payment || change) ? 'verify_payment'
    : verdict === 'unable_to_assess' || verdict === 'no_clear_indicators' ? 'review_coverage' : 'verify_independently';
  return {verdict, action, evidence, coverage, verifiedUntil, domain: confirmed[0]?.target.domain ?? primary?.domain};
}
