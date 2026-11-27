import {execFile,spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {win32} from 'node:path';

export function windowOcrCommand(platform:NodeJS.Platform=process.platform,env:NodeJS.ProcessEnv=process.env,
  exists:(path:string)=>boolean=existsSync){
  if(platform!=='win32') return '/usr/bin/tesseract';
  const configured=env.AGENT007_TESSERACT_PATH;
  if(configured){
    if(!win32.isAbsolute(configured)||!exists(configured))
      throw new Error('AGENT007_TESSERACT_PATH must point to an installed tesseract.exe using an absolute path.');
    return configured;
  }
  const roots=[env.ProgramW6432,env.ProgramFiles,env['ProgramFiles(x86)'],
    env.LOCALAPPDATA&&win32.join(env.LOCALAPPDATA,'Programs')];
  for(const root of roots){
    if(!root||!win32.isAbsolute(root)) continue;
    const candidate=win32.join(root,'Tesseract-OCR','tesseract.exe');
    if(exists(candidate)) return candidate;
  }
  // Resolve only absolute PATH entries, never the app's working directory.
  for(const entry of (env.PATH??env.Path??'').split(';')){
    const directory=entry.trim().replace(/^"(.*)"$/,'$1');
    if(!win32.isAbsolute(directory)) continue;
    const candidate=win32.join(directory,'tesseract.exe');
    if(exists(candidate)) return candidate;
  }
  throw new Error('Install Tesseract OCR with English language data for Windows, then try again. For a custom install, set AGENT007_TESSERACT_PATH to tesseract.exe and restart Agent007.');
}
const languages=[
  {id:'eng',name:'English',pack:'eng'},
  {id:'kan+eng',name:'Kannada + English',pack:'kan'},
  {id:'hin+eng',name:'Hindi + English',pack:'hin'},
] as const;
export type WindowLanguage=typeof languages[number]['id'];

export function windowLanguages():Promise<{id:WindowLanguage;name:string}[]>{
  return new Promise((resolve,reject)=>{
    execFile(windowOcrCommand(),['--list-langs'],{timeout:2000,maxBuffer:16_384,windowsHide:true},(error,stdout)=>{
      const installed=new Set(stdout.trim().split(/\r?\n/).map(line=>line.trim()));
      if(error||!installed.has('eng')){
        reject(new Error('Install Tesseract and its English language data to check a desktop window.'));
        return;
      }
      resolve(languages.filter(language=>installed.has(language.pack)).map(({id,name})=>({id,name})));
    });
  });
}

export function readWindowText(pixels:ArrayBuffer,language:WindowLanguage,signal:AbortSignal):Promise<string>{
  return new Promise((resolve,reject)=>{
    const child=spawn(windowOcrCommand(),['stdin','stdout','-l',language,'--psm','11'],{signal,windowsHide:true,stdio:['pipe','pipe','ignore']});
    let text='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',(chunk:string)=>{
      text+=chunk;
      if(text.length>16_384){child.kill();reject(new Error('Window text exceeded the scan limit.'));}
    });
    child.stdin.on('error',()=>{});
    child.once('error',reject);
    child.once('close',code=>code===0?resolve(text):reject(new Error('Local text recognition failed.')));
    child.stdin.end(Buffer.from(pixels));
  });
}
