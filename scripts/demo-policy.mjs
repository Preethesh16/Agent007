import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';

const directory = 'dist/demo';
await mkdir(directory, {recursive:true});
const now = Date.now();
const expiresAt = now + 86_400_000;
const {privateKey,publicKey} = generateKeyPairSync('ed25519');
const rules = [
  {kind:'url', target:'https://verify.example/secure', source:'Agent007 controlled demo fixture',expiresAt},
  {kind:'ip', target:'192.0.2.200', source:'Agent007 documentation-range fixture',expiresAt},
  {kind:'ip', target:'2001:db8::200', source:'Agent007 documentation-range fixture',expiresAt},
];
const raw = Buffer.from(JSON.stringify({version:now,expiresAt,rules}));
await writeFile(directory+'/policy.json',JSON.stringify({payload:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')},{},2));
await writeFile(directory+'/public-key.txt',publicKey.export({format:'der',type:'spki'}).toString('base64')+'\n');
console.log('Created test-only signed policy and public key in dist/demo.');
