import type { Kind, Verdict } from './scan';

const kinds = ['email','sms','url','website','message'] as const;
const reports = ['false_warning','missed_scam'] as const;
type Report = (typeof reports)[number];
export type Feedback = {kind:Kind; report:Report};
type Counts = Partial<Record<Kind,Partial<Record<Report,number>>>>;

export function feedbackReport(verdict:Verdict): Report|undefined {
  if(verdict==='suspicious'||verdict==='verified_threat') return 'false_warning';
  if(verdict==='no_clear_indicators') return 'missed_scam';
}

export function readFeedback(value:unknown): Feedback {
  const input=value as Partial<Feedback>|undefined;
  if(!input?.kind||!kinds.includes(input.kind)||!input.report||!reports.includes(input.report)) {
    throw new Error('Invalid pilot feedback.');
  }
  return {kind:input.kind,report:input.report};
}

export function readFeedbackCounts(value:unknown): Counts {
  const input=value as Counts|null|undefined;
  const counts:Counts={};
  for(const kind of kinds) {
    for(const report of reports) {
      const amount=input?.[kind]?.[report];
      if(typeof amount==='number'&&Number.isSafeInteger(amount)&&amount>0) (counts[kind]??={})[report]=amount;
    }
  }
  return counts;
}

export function addFeedback(value:unknown,{kind,report}:Feedback): Counts {
  const counts=readFeedbackCounts(value);
  const surface=counts[kind]??={};
  surface[report]=Math.min(Number.MAX_SAFE_INTEGER,(surface[report]??0)+1);
  return counts;
}
