import type { Assessment } from '../core/scan';
const MAX_FRAME = 128 * 1024;

export function connectNativeHost(scan: (value: unknown) => Promise<Assessment>) {
  let buffer = Buffer.alloc(0);
  let queue = Promise.resolve();
  let pending = 0;
  const send = (reply: unknown) => {
    const payload = Buffer.from(JSON.stringify(reply), 'utf8');
    const size = Buffer.alloc(4);
    size.writeUInt32LE(payload.length);
    process.stdout.write(Buffer.concat([size,payload]));
  };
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
          if (message?.type !== 'scan') throw new Error('Unsupported request.');
          send({ok:true, assessment:await scan(message.request)});
        } catch {
          send({ok:false,error:'Unable to scan this input.'});
        } finally { pending--; }
      });
    }
  });
}
