import { simpleParser } from 'mailparser';
import { parse } from 'parse5';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import { MAX_TEXT, MAX_URL, type ScanRequest } from './scan';

export const MAX_MIME = 5 * 1024 * 1024;
function getLinks(html: string): NonNullable<ScanRequest['links']> {
  const links: NonNullable<ScanRequest['links']> = [];
  const tree = parse(html.slice(0, MAX_MIME));
  type Node = {nodeName: string; value?: string; childNodes?: Node[]; attrs?: {name: string; value: string}[]};
  const stack: Node[] = [tree];
  while (stack.length && links.length < 16) {
    const node = stack.pop()!;
    if (node.nodeName === 'a') {
      const url = node.attrs?.find(a => a.name === 'href')?.value;
      const label = node.childNodes?.map(n => n.value ?? '').join('').trim();
      if (url && url.length <= MAX_URL) links.push({url, label: label?.slice(0,320)});
    }
    for (const child of [...(node.childNodes ?? [])].reverse()) stack.push(child);
  }
  return links;
}

export async function parseEmail(raw: Uint8Array): Promise<ScanRequest> {
  if (!raw.byteLength || raw.byteLength > MAX_MIME) throw new Error('The original email must be between 1 byte and 5 MiB.');
  const mail = await simpleParser(Buffer.from(raw), {skipImageLinks: true, skipTextLinks: true});
  const links = getLinks(mail.html || '');
  let qrCount = 0;
  for (const file of mail.attachments.slice(0,4)) {
    const png = file.content;
    if (file.contentType !== 'image/png' || png.length < 24 || png.length > 512_000
      || !png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) continue;
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    if (!width || !height || width * height > 1_000_000) continue;
    try {
      const image = PNG.sync.read(png);
      const qr = jsQR(Uint8ClampedArray.from(image.data),image.width,image.height);
      if (qr && qr.data.length <= MAX_URL) {
        links.push({url: qr.data});
        qrCount++;
      }
    } catch { /* Unsupported image encoding. */ }
  }
  return {
    kind: 'email',
    text: [mail.subject, mail.text].filter(Boolean).join('\n').slice(0,MAX_TEXT),
    from: mail.from?.text.slice(0, MAX_TEXT), replyTo: mail.replyTo?.text.slice(0,MAX_TEXT),
    links, attachmentCount: Math.min(mail.attachments.length,1000), qrCount,
  };
}
