import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { demoPolicy } from './demo-policy.mjs';

if(process.platform!=='linux'||process.arch!=='x64') throw new Error('Build the Linux x64 pilot on Linux x64.');
const revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const changed=execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim();
const label=revision.slice(0,7)+(changed?'-local':'');
const configuredKey=process.env.AGENT007_POLICY_KEY?.trim();
const demo=configuredKey?undefined:demoPolicy();
const publicKey=createPublicKey({key:Buffer.from(configuredKey??demo.publicKey,'base64'),format:'der',type:'spki'});
if(publicKey.asymmetricKeyType!=='ed25519') throw new Error('The policy key must be an Ed25519 SPKI public key.');
const bundledKey=publicKey.export({format:'der',type:'spki'}).toString('base64');
const signerPath=process.env.AGENT007_RELEASE_SIGNING_KEY_FILE;
const signer=signerPath?createPrivateKey(await readFile(signerPath)):generateKeyPairSync('ed25519').privateKey;
if(signer.asymmetricKeyType!=='ed25519') throw new Error('The release signing key must be Ed25519.');
const releaseKey=createPublicKey(signer);
const fingerprint=createHash('sha256').update(releaseKey.export({format:'der',type:'spki'})).digest('hex');

const stage=await mkdtemp(join(tmpdir(),'agent007-pilot-stage-'));
let output;
try {
  execFileSync(process.execPath,['scripts/package-desktop.mjs'],{
    stdio:'inherit',env:{...process.env,AGENT007_POLICY_KEY:bundledKey},
  });
  const files=[
    ['dist/packaged/Agent007-linux-x64','desktop'], ['dist/extension','extension'],
    ['native/linux/launch-pilot.sh','desktop/launch-pilot.sh'],
    ['native/linux/PILOT.md','LINUX-PILOT.md'],
    ['dist/native/linux-filter.cjs','native/linux-filter.cjs'],
    ['dist/native/agent007-nftables.service','native/agent007-nftables.service'],
    ['scripts/native-host-manifest.mjs','scripts/native-host-manifest.mjs'],
  ];
  for(const [source,destination] of files) await cp(source,join(stage,destination),{recursive:true});
  await chmod(join(stage,'desktop/launch-pilot.sh'),0o755);
  await writeFile(join(stage,'desktop/policy-public-key.txt'),bundledKey+'\n');
  if(demo) await writeFile(join(stage,'demo-policy.json'),JSON.stringify(demo.policy,null,2));
  await writeFile(join(stage,'REVISION'),revision+'\n');
  await writeFile(join(stage,'BUILD'),[demo?'Policy: controlled demo':'Policy: operator key',
    signerPath?'Release signer: operator key':'Release signer: one-time key',
    changed?'Source: modified worktree':'Source: committed worktree',''].join('\n'));
  const releases=resolve('dist/pilot');
  await mkdir(releases,{recursive:true});
  output=await mkdtemp(join(releases,label+'-'));
  const archive=`Agent007-linux-x64-${label}.tar.zst`;
  const archivePath=join(output,archive);
  execFileSync('tar',['--zstd','-cf',archivePath,'-C',stage,'.']);
  const digest=createHash('sha256');
  for await(const chunk of createReadStream(archivePath)) digest.update(chunk);
  const sums=Buffer.from(`${digest.digest('hex')}  ${archive}\n`);
  await writeFile(join(output,'SHA256SUMS'),sums);
  await writeFile(join(output,'SHA256SUMS.sig'),sign(null,sums,signer));
  await writeFile(join(output,'release-public.pem'),releaseKey.export({format:'pem',type:'spki'}));
  console.log(`Pilot archive: ${archivePath}`);
  console.log(`Release key SHA-256 fingerprint: ${fingerprint}`);
} catch(error) {
  if(output) await rm(output,{recursive:true,force:true});
  throw error;
} finally {
  await rm(stage,{recursive:true,force:true});
}
