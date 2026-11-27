import { codedAssessment, explainLocally } from '../core/model';
import { connectCompanion } from './companion-bridge';
const MAX_FRAME = 128 * 1024;

export function connectNativeHost(onClose: () => void, userData?:string) {
  let buffer = Buffer.alloc(0);
  let queue = Promise.resolve();
  let pending = 0;
  let companion:Awaited<ReturnType<typeof connectCompanion>>|undefined;
  const send = (reply: unknown) => {
    const payload = Buffer.from(JSON.stringify(reply), 'utf8');
    const size = Buffer.alloc(4);
    size.writeUInt32LE(payload.length);
    process.stdout.write(Buffer.concat([size,payload]));
  };
  process.stdin.once('close',()=>void queue.then(()=>{companion?.close();process.stdout.write('',onClose);}));
  process.stdin.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer,chunk]);
    while (buffer.length >= 4) {
      const length = buffer.readUInt32LE();
      if (!length || length > MAX_FRAME || pending >= 4) { process.exitCode = 1; process.stdin.destroy(); return; }
      if (buffer.length < length + 4) return;
      const frame = buffer.subarray(4,length+4);
      buffer = buffer.subarray(length+4);
      pending++;
      queue = queue.then(async () => {
        try {
          const message = JSON.parse(frame.toString('utf8'));
          if(userData&&message?.type==='companion-connect'&&!companion){
            companion=await connectCompanion(userData,send);
            return;
          }
          if(companion&&(message?.type==='notice'||message?.type==='page-result')){
            companion.send(message);
            return;
          }
          if (message?.type !== 'explain') throw new Error('Unsupported request.');
          const assessment=codedAssessment(message.assessment);
          if(!assessment) throw new Error('Invalid coded observations.');
          send({ok:true, model:await explainLocally(assessment,fetch,Number(process.env.AGENT007_OLLAMA_PORT??11434))});
        } catch {
          send({ok:false,error:'Desktop connection unavailable. Open Agent007 and check the browser helper setup.'});
        } finally { pending--; }
      });
    }
  });
}
