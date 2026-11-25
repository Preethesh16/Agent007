import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { readPolicy, type SignedPolicy } from '../src/core/policy';

async function readBounded(path: string, limit: number) {
  const info=await stat(path);
  if(!info.isFile()||info.size>limit) throw new Error('Expected a regular file within the input size limit.');
  const bytes=await readFile(path);
  if(bytes.length>limit) throw new Error('Input exceeded the size limit.');
  return bytes;
}

async function main() {
  const [policyPath,keyPath,outputPath,...extra]=process.argv.slice(2);
  if(!policyPath||!keyPath||!outputPath||extra.length) {
    throw new Error('Usage: npm run sign:policy -- POLICY_JSON ED25519_PRIVATE_KEY_PEM NEW_OUTPUT_JSON');
  }
  const raw=await readBounded(policyPath,560_000);
  const policy=readPolicy(JSON.parse(raw.toString('utf8')));
  for(const rule of policy.rules) {
    if(rule.expiresAt<=Date.now()) throw new Error('Remove expired rules before signing this snapshot.');
    if(rule.kind==='ip'&&(!isIP(rule.target)||rule.target.includes('%'))) {
      throw new Error('Native rules require individual IPv4 or IPv6 addresses.');
    }
  }
  const key=createPrivateKey(await readBounded(keyPath,16_384));
  if(key.asymmetricKeyType!=='ed25519') throw new Error('Expected an Ed25519 private key.');
  const payload=Buffer.from(JSON.stringify({
    version:policy.version,
    expiresAt:policy.expiresAt,
    rules:policy.rules.map(({kind,target,expiresAt,source})=>({kind,target,expiresAt,source})),
  }));
  const envelope:SignedPolicy={payload:payload.toString('base64'),signature:sign(null,payload,key).toString('base64')};
  await writeFile(outputPath,JSON.stringify(envelope,null,2)+'\n',{flag:'wx',mode:0o600});
  process.stdout.write(createPublicKey(key).export({type:'spki',format:'der'}).toString('base64')+'\n');
}
void main().catch((error: unknown)=>{
  console.error(error instanceof Error?error.message:'Policy signing failed.');
  process.exitCode=1;
});
