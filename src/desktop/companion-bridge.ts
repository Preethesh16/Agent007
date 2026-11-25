import {randomUUID} from 'node:crypto';
import {connect, createServer, type Socket} from 'node:net';
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readCompanionNotice,type CompanionNotice} from '../core/companion';

function socketMessages(socket:Socket,onMessage:(message:Record<string,unknown>)=>void){
  let pending='';
  socket.setEncoding('utf8');
  socket.on('data',(data:string)=>{
    pending+=data;
    if(pending.length>16_384){socket.destroy();return;}
    let end=pending.indexOf('\n');
    while(end!==-1) {
      try {
        const message=JSON.parse(pending.slice(0,end));
        if(!message||typeof message!=='object'||Array.isArray(message)) throw new Error('Invalid frame.');
        onMessage(message);
      } catch {socket.destroy();return;}
      pending=pending.slice(end+1);
      end=pending.indexOf('\n');
    }
  });
  socket.on('error',()=>socket.destroy());
}
const send=(socket:Socket,message:unknown)=>socket.write(JSON.stringify(message)+'\n');
const endpoint=(userData:string)=>join(userData,'companion-endpoint.json');

export function serveCompanion(userData:string,notice:(report:CompanionNotice|null)=>void){
  const token=randomUUID();
  let browser:Socket|undefined;
  let request:{id:string;done:(report?:CompanionNotice,pageChanged?:boolean)=>void}|undefined;
  const clients=new Set<Socket>();
  const server=createServer(socket=>{
    if(clients.size>=4){socket.destroy();return;}
    clients.add(socket);
    let active=false;
    const authenticate=setTimeout(()=>socket.destroy(),1500);
    socket.once('close',()=>{
      clients.delete(socket);clearTimeout(authenticate);
      if(browser!==socket) return;
      browser=undefined;request?.done();
      notice(null);
    });
    socketMessages(socket,message=>{
      if(!active){
        if(message.token!==token){socket.destroy();return;}
        clearTimeout(authenticate);
        if(browser){browser.destroy();request?.done();notice(null);}
        browser=socket;
        active=true;
        send(socket,{type:'companion-ready',formDowngrade:true});
        return;
      }
      if(browser!==socket) return;
      // Older native hosts can forward the notice envelope unchanged.
      if(message.type==='notice'&&message.report===null){notice(null);return;}
      const report=readCompanionNotice(message.report);
      if(message.type==='notice'&&report&&(report.source==='whatsapp'||report.source==='messages')) notice(report);
      if(message.type==='page-result'&&request&&message.id===request.id) {
        request.done(report?.source==='page'?report:undefined,message.error==='page-changed');
      }
    });
  });
  server.once('error',()=>{});
  server.listen(0,'127.0.0.1',()=>{
    const address=server.address();
    if(!address||typeof address==='string') return;
    const pending=endpoint(userData)+'.'+token;
    void mkdir(userData,{recursive:true,mode:0o700}).then(()=>
      writeFile(pending,JSON.stringify({port:address.port,token}),{mode:0o600,flag:'wx'}))
      .then(()=>rename(pending,endpoint(userData)))
      .catch(()=>server.close())
      .finally(()=>rm(pending,{force:true}).catch(()=>{}));
  });
  return {
    current:()=>new Promise<CompanionNotice>((resolve,reject)=>{
      if(!browser){reject(new Error('Connect the Agent007 companion in Chrome or Edge.'));return;}
      request?.done();
      const id=randomUUID();
      const timer=setTimeout(()=>done(),5500);
      const done=(report?:CompanionNotice,pageChanged=false)=>{
        clearTimeout(timer);
        if(request?.id===id) request=undefined;
        if(report) resolve(report);
        else reject(new Error(pageChanged?'The browser page changed. Check the current page again.'
          :'Browser page unavailable. Check extension access to the current site.'));
      };
      request={id,done};
      send(browser,{type:'check-page',id});
    }),
    close:()=>{
      for(const socket of clients) socket.destroy();
      server.close();
      void rm(endpoint(userData),{force:true});
    },
  };
}

export async function connectCompanion(userData:string,onMessage:(message:unknown)=>void){
  const raw=await readFile(endpoint(userData),'utf8');
  if(raw.length>256) throw new Error('Invalid companion endpoint.');
  const {port,token}=JSON.parse(raw);
  if(!Number.isInteger(port)||port<1||port>65_535||typeof token!=='string'||!/^[a-f0-9-]{36}$/.test(token))
    throw new Error('Invalid companion endpoint.');
  const socket=connect(port,'127.0.0.1',()=>send(socket,{token}));
  socketMessages(socket,onMessage);
  socket.once('close',()=>onMessage({type:'companion-disconnected'}));
  return {send:(message:unknown)=>send(socket,message),close:()=>socket.destroy()};
}
