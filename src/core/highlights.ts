import type { Assessment, Observation } from './scan';

function rank(code: string) {
  if(code==='verified_url') return 0;
  return /mismatch|lookalike|_lure|form_(destination|downgrade)|payment_request/.test(code)?1:2;
}

export function highlightedEvidence(assessment:Assessment):{reasons:Observation[];modelApplied:boolean}{
  const baseline=[...assessment.evidence].sort((a,b)=>rank(a.code)-rank(b.code));
  const references=new Map(assessment.evidence.map(item=>[item.id,item]));
  const selected=assessment.model?.evidenceIds.flatMap(id=>{
    const evidence=references.get(id);
    return evidence?[evidence]:[];
  });
  if(!selected?.length) return {reasons:baseline.slice(0,2),modelApplied:false};
  const verified=assessment.verdict==='verified_threat'?baseline.find(item=>item.code==='verified_url'):undefined;
  const reasons=verified?[verified,...selected.filter(item=>item.id!==verified.id)]:selected;
  return {reasons:reasons.slice(0,2),modelApplied:true};
}
