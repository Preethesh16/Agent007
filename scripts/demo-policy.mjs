import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function demoPolicy() {
  const now = Date.now();
  const expiresAt = now + 86_400_000;
  const {privateKey,publicKey} = generateKeyPairSync('ed25519');
  const rules = [
    {kind:'url', target:'https://verify.example/secure', source:'Agent007 controlled demo fixture',expiresAt},
    {kind:'ip', target:'192.0.2.200', source:'Agent007 documentation-range fixture',expiresAt},
    {kind:'ip', target:'2001:db8::200', source:'Agent007 documentation-range fixture',expiresAt},
  ];
  const raw = Buffer.from(JSON.stringify({version:now,expiresAt,rules}));
  return {
    publicKey:publicKey.export({format:'der',type:'spki'}).toString('base64'),
    policy:{payload:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')},
  };
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const directory = 'dist/demo';
  const {policy,publicKey}=demoPolicy();
  await mkdir(directory, {recursive:true});
  await writeFile(directory+'/policy.json',JSON.stringify(policy,null,2));
  await writeFile(directory+'/public-key.txt',publicKey+'\n');
  console.log('Created test-only signed policy and public key in dist/demo.');
}
