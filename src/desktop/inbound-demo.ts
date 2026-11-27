import {BrowserWindow, ipcMain, Notification} from 'electron';
import {join} from 'node:path';
import {assess,type ScanRequest} from '../core/scan';
import {companionNotice, type CompanionNotice} from '../core/companion';

const arrivals={
  ordinary:{kind:'sms',text:'Our meeting is tomorrow at ten. Please bring your notes.'},
  suspicious:{kind:'sms',text:'Urgent: your bank account is locked. Please share your bank OTP now.'},
  'ordinary-email':{kind:'email',text:'The updated meeting agenda is attached for tomorrow.'},
  'suspicious-email':{kind:'email',text:'Urgent: please update the bank account details for our next payment.',
    from:'billing@invoice.example',replyTo:'payments@different.example'},
} satisfies Record<string,ScanRequest>;

export function showInboundDemo(publish:(report:CompanionNotice)=>void){
  const demo=new BrowserWindow({width:600,height:685,minWidth:440,minHeight:520,show:false,
    title:'Agent007 Demo Messenger',
    webPreferences:{preload:join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false}});
  demo.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  demo.webContents.on('will-navigate',event=>event.preventDefault());
  ipcMain.handle('demo-messenger-deliver',async(event,scenario:unknown)=>{
    if(event.sender!==demo.webContents||event.senderFrame!==demo.webContents.mainFrame
      ||typeof scenario!=='string'||!Object.hasOwn(arrivals,scenario)) throw new Error('Untrusted demo message request.');
    const request=arrivals[scenario as keyof typeof arrivals];
    const email=request.kind==='email';
    const result=await assess(request);
    const report=companionNotice(result,email?'demo-inbox':'demo-messenger');
    const heading=result.verdict==='suspicious'?'Suspicious · verify independently':'No clear indicators';
    publish(report);
    if(Notification.isSupported()){
      try {new Notification({title:email?'Agent007 · new demo email':'Agent007 · new demo message',body:heading}).show();}
      catch { /* The companion still shows the verdict if the notification service is unavailable. */ }
    }
    return {text:request.text,heading,verdict:result.verdict,reason:report.reason};
  });
  demo.once('closed',()=>ipcMain.removeHandler('demo-messenger-deliver'));
  demo.once('ready-to-show',()=>demo.show());
  void demo.loadFile(join(__dirname,'messenger-demo.html'));
}
