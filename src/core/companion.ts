import type { Action, Assessment, Verdict } from './scan';

export type CompanionSource = 'page'|'whatsapp'|'messages'|'window'|'demo-messenger'|'demo-inbox';
export type CompanionNotice = { source:CompanionSource; verdict:Verdict; action:Action; reason?:string; domain?:string };
const fixedReasons:Record<string,string>={
  verified_url:'A verified threat rule matches this destination.',
  link_label_mismatch:'The link label and destination disagree.',
  brand_mismatch:'The site differs from the organization named in the content.',
  sender_brand_mismatch:'The sender name and mailbox domain point to different organizations.',
  form_destination:'A sensitive form points to another domain.',
  form_downgrade:'A sensitive form points to an unencrypted HTTP address.',
  brand_domain_lookalike:'The address resembles a known brand.',
  sms_delivery_lure:'A delivery issue is paired with a link.',
  sms_account_lure:'An account restriction is paired with a link.',
  sms_payment_lure:'A payment request is paired with a destination.',
  sms_family_lure:'The message asks you to switch to a different contact.',
  sms_credential_lure:'The message asks for a banking credential.',
  sms_callback_lure:'A disputed transaction directs you to a number in the message.',
  account_request:'The wording asks for account verification or credentials.',
  payment_request:'The wording asks for a payment or changes to payment details.',
};
export function companionNotice(assessment:Assessment,source:CompanionSource,formDowngradeSupported=true):CompanionNotice {
  const code=assessment.verdict==='verified_threat'?'verified_url'
    :assessment.evidence.find(item=>fixedReasons[item.code]&&(formDowngradeSupported||item.code!=='form_downgrade'))?.code;
  return {source,verdict:assessment.verdict,action:assessment.action,
    reason:code ? fixedReasons[code] : undefined,domain:source==='page'?assessment.domain:undefined};
}
export function readCompanionNotice(value:unknown):CompanionNotice|undefined {
  if(!value||typeof value!=='object') return;
  const {source,verdict,action,reason,domain}=value as CompanionNotice;
  if(!['page','whatsapp','messages','window'].includes(source)
    ||!['verified_threat','suspicious','no_clear_indicators','unable_to_assess'].includes(verdict)
    ||!['verify_independently','verify_payment','avoid_destination','review_coverage'].includes(action)
    ||(reason!==undefined&&!Object.values(fixedReasons).includes(reason))
    ||(domain!==undefined&&(source!=='page'||typeof domain!=='string'||!/^[a-z0-9.:[\]-]{1,253}$/i.test(domain)))) return;
  return {source,verdict,action,reason,domain};
}
