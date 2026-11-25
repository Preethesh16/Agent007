import { createHash } from 'node:crypto';

export type PolicyFloor={version:number;digest:string};

export function parsePolicyFloor(raw:string):PolicyFloor {
  const state=JSON.parse(raw) as PolicyFloor;
  if(!state||!Number.isSafeInteger(state.version)||state.version<1||typeof state.digest!=='string'
    ||!/^[a-f0-9]{64}$/.test(state.digest)) throw new Error('Invalid policy version state.');
  return state;
}

export function nextPolicyFloor(previous:PolicyFloor|undefined,version:number,signedPayload:string) {
  const digest=createHash('sha256').update(Buffer.from(signedPayload,'base64')).digest('hex');
  if(previous) {
    if(version<previous.version||version===previous.version&&digest!==previous.digest) throw new Error('Policy replay rejected.');
    if(version===previous.version) return;
  }
  return {version,digest};
}
