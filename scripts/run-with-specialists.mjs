import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import electronPath from 'electron';

const root=process.cwd();
const python=process.platform==='win32'?join(root,'work/venv/Scripts/python.exe'):
  join(root,'work/venv/bin/python');
const nativeOllama=process.platform==='darwin'?join(root,'work/native-ollama/ollama'):undefined;
const nativeModels=join(root,'work/native-ollama-models');
const specialistPort=Number(process.env.AGENT007_SPECIALIST_PORT??8767);
if(!Number.isInteger(specialistPort)||specialistPort<1||specialistPort>65535)
  throw new Error('AGENT007_SPECIALIST_PORT must be a valid port.');
if(!existsSync(python)) throw new Error('Run npm run setup:specialists first.');
async function portResponds(url) {
  try {return (await fetch(url,{signal:AbortSignal.timeout(1000)})).status;}
  catch {return undefined;}
}
if(await portResponds(`http://127.0.0.1:${specialistPort}/not-found`)!==undefined)
  throw new Error(`Specialist port ${specialistPort} is already in use. Stop the previous Agent007 service.`);
let ollama;
if(nativeOllama&&existsSync(nativeOllama)) {
  if(await portResponds('http://127.0.0.1:11434/api/tags')!==undefined)
    throw new Error('Port 11434 is already in use. Stop the other Ollama server before starting Agent007.');
  ollama=spawn(nativeOllama,['serve'],{cwd:root,stdio:'inherit',env:{...process.env,
    OLLAMA_HOST:'127.0.0.1:11434',OLLAMA_MODELS:nativeModels,OLLAMA_NO_CLOUD:'1'}});
  let ready=false;
  for(let attempt=0;attempt<80;attempt++) {
    if(ollama.exitCode!==null) throw new Error('Native Ollama stopped during startup.');
    if(await portResponds('http://127.0.0.1:11434/api/tags')===200){ready=true;break;}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  if(!ready) {ollama.kill();throw new Error('Native Ollama did not start.');}
}
const bridge=spawn(python,['scripts/specialist-service.py'],{cwd:root,stdio:'inherit'});
let electron;
try {
  let ready=false;
  for(let attempt=0;attempt<40;attempt++) {
    if(bridge.exitCode!==null) throw new Error('Specialist service stopped during startup.');
    try {const response=await fetch(`http://127.0.0.1:${specialistPort}/not-found`,{method:'POST'});
      if(response.status===404) {ready=true;break;}
    } catch {await new Promise(resolve=>setTimeout(resolve,250));}
  }
  if(!ready) throw new Error('Specialist service did not start.');
  electron=spawn(electronPath,['.',...process.argv.slice(2)],{cwd:root,stdio:'inherit',
    env:{...process.env,AGENT007_ENABLE_AGENT:'1'}});
  await new Promise(resolve=>electron.on('exit',resolve));
} finally {bridge.kill();ollama?.kill();}
