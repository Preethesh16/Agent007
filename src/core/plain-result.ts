import type {Assessment,Kind} from './scan';

export function plainResult(assessment:Assessment & {kind?:Kind;tool?:string}) {
  const kind=assessment.kind;
  const verdict=({verified_threat:'Known threat',suspicious:'This looks suspicious',
    no_clear_indicators:'No obvious scam signs',unable_to_assess:'Could not check this'})[assessment.verdict];
  let next:string;
  if(assessment.verdict==='verified_threat'||assessment.action==='avoid_destination')
    next='Leave this page and open the official site yourself.';
  else if(assessment.action==='verify_payment')
    next='Call the recipient using a number you already know before paying.';
  else if(assessment.verdict==='suspicious')
    next=kind==='url'||kind==='website'
      ?'Do not enter details or use this link. Open the official site yourself.'
      :'Do not reply or use any links. Contact the sender through a trusted number or app.';
  else if(assessment.verdict==='unable_to_assess')
    next='Do not rely on this result. Check directly with the organization before acting.';
  else next='No action needed right now. Confirm the sender or address before sharing sensitive details.';
  const tool=({verify_sms:'SMS-Shield',verify_email:'Project-Bastion',
    verify_url:'PhishScout v2',verify_website:'Wegis',
    verify_screenshot:'Qwen3-VL screenshot'})[assessment.tool as 'verify_sms'|'verify_email'|
      'verify_url'|'verify_website'|'verify_screenshot'];
  return {verdict,next,tool};
}
