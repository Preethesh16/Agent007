import { parseTarget, type Reputation } from './scan';
export type Rule = {kind: 'url' | 'ip'; target: string; expiresAt: number; source: string};
export type Policy = {version: number; expiresAt: number; rules: Rule[]};
export type SignedPolicy = {payload: string; signature: string};

export function readPolicy(value: unknown, now = Date.now()): Policy {
  if (!value || typeof value !== 'object') throw new Error('Malformed policy.');
  const p = value as Policy;
  if (!Number.isSafeInteger(p.version) || p.version < 1 || !Number.isSafeInteger(p.expiresAt)
    || p.expiresAt <= now || !Array.isArray(p.rules) || p.rules.length > 100) throw new Error('Invalid or expired policy.');
  for (const rule of p.rules) {
    if (!rule || !Number.isSafeInteger(rule.expiresAt) || rule.expiresAt > p.expiresAt
      || typeof rule.source !== 'string' || !rule.source.trim() || rule.source.length > 250
      || typeof rule.target !== 'string') throw new Error('Invalid policy rule.');
    if (rule.kind === 'url') {
      const parsed = parseTarget(rule.target);
      if (!parsed || parsed.url !== rule.target) throw new Error('Invalid canonical policy URL.');
    } else if (rule.kind === 'ip') {
      // Validate again with an OS-appropriate parser before applying a native rule.
      if (!/^[\da-f:.]{2,45}$/i.test(rule.target)) throw new Error('Invalid policy IP.');
    } else throw new Error('Unknown rule type.');
  }
  return p;
}

const bytes = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
export async function verifyPolicy(signed: unknown, key: string, now = Date.now()): Promise<Policy> {
  if (!key) throw new Error('No trusted pilot policy key configured.');
  if (!signed || typeof signed !== 'object') throw new Error('Invalid policy envelope.');
  const {payload, signature} = signed as SignedPolicy;
  if (typeof payload !== 'string' || payload.length > 768_000 || typeof signature !== 'string'
    || signature.length > 128) throw new Error('Invalid policy envelope.');
  const encoded = bytes(payload);
  const publicKey = await crypto.subtle.importKey('spki', bytes(key), {name:'Ed25519'}, false, ['verify']);
  if (!await crypto.subtle.verify('Ed25519', publicKey, bytes(signature), encoded)) throw new Error('Invalid policy signature.');
  return readPolicy(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(encoded)), now);
}

export function activeRules(policy: Policy | undefined, kind: Rule['kind'], now = Date.now()) {
  return policy && policy.expiresAt > now ? policy.rules.filter(rule => rule.kind === kind && rule.expiresAt > now) : [];
}
export function exactLookup(policy: Policy | undefined, url: string, now = Date.now()):Reputation {
  if (!policy || policy.expiresAt <= now) return {state:'unavailable' as const, match:false};
  const expiresAt=activeRules(policy,'url',now).reduce((until,rule)=>
    rule.target===url?Math.max(until,rule.expiresAt):until,now);
  return expiresAt>now?{state:'observed',match:true,expiresAt}:{state:'observed',match:false};
}

export function exactUrlPattern(url: string) {
  return '^' + url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
}
