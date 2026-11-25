import model from './sms-model.json';

export function smsTerms(text: string) {
  const words=text.normalize('NFKC').toLowerCase().replace(/[\p{N}]+/gu,'0').match(/[\p{L}\p{M}0]+/gu)??[];
  const terms: string[] = [];
  for(const word of words) {
    terms.push('w:'+word);
    const chars=Array.from('^'+word+'$');
    for(let i=0;i+3<=chars.length;i++) terms.push('c:'+chars.slice(i,i+3).join(''));
  }
  return new Set(terms);
}
const weights = model.weights as Record<string,number>;
export function smsSignal(text: string) {
  let logit=model.bias;
  let matches=0;
  for(const term of smsTerms(text.slice(0,16_384))) {
    if(!Object.hasOwn(weights,term)) continue;
    logit+=weights[term]; matches++;
  }
  return matches>=3 && logit >= model.threshold;
}
