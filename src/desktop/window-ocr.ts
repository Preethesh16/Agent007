import {execFile,spawn} from 'node:child_process';

const ocrCommand='/usr/bin/tesseract';
const languages=[
  {id:'eng',name:'English',pack:'eng'},
  {id:'kan+eng',name:'Kannada + English',pack:'kan'},
  {id:'hin+eng',name:'Hindi + English',pack:'hin'},
] as const;
export type WindowLanguage=typeof languages[number]['id'];

export function windowLanguages():Promise<{id:WindowLanguage;name:string}[]>{
  return new Promise((resolve,reject)=>{
    execFile(ocrCommand,['--list-langs'],{timeout:2000,maxBuffer:16_384},(error,stdout)=>{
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
    const child=spawn(ocrCommand,['stdin','stdout','-l',language,'--psm','11'],{signal,stdio:['pipe','pipe','ignore']});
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
