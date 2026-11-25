import {spawn} from 'node:child_process';

export const ocrCommand='/usr/bin/tesseract';

export function readWindowText(pixels:ArrayBuffer,signal:AbortSignal):Promise<string>{
  return new Promise((resolve,reject)=>{
    const child=spawn(ocrCommand,['stdin','stdout','-l','eng','--psm','11'],{signal,stdio:['pipe','pipe','ignore']});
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
