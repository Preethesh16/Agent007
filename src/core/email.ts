import { simpleParser, type AddressObject } from 'mailparser';
import { parse } from 'parse5';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import { MAX_TEXT, MAX_URL, parseTarget, type Coverage, type ScanRequest } from './scan';

export const MAX_MIME = 5 * 1024 * 1024;
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
function boundedUrlText(text:string) {
  let end=Math.min(text.length,MAX_TEXT);
  if(end<text.length&&/[^\s<>"']/u.test(text[end])){
    while(end>0&&/[^\s<>"']/u.test(text[end-1])) end--;
  }
  return text.slice(0,end);
}

function readHtml(html: string) {
  const links: NonNullable<ScanRequest['links']> = [];
  let urlText = '';
  let text = '';
  let destinationsIncomplete = html.length > MAX_MIME;
  const tree = parse(html.slice(0, MAX_MIME));
  type Node = {nodeName: string; value?: string; childNodes?: Node[]; attrs?: {name: string; value: string}[]};
  type Link = (typeof links)[number];
  const stack: {node: Node; anchor?: Link | null; after?: boolean}[] = [{node: tree}];
  const blocks = /^(address|article|blockquote|br|div|h[1-6]|hr|li|ol|p|pre|section|table|td|th|tr|ul)$/u;
  while (stack.length) {
    const {node, anchor, after} = stack.pop()!;
    const name = node.nodeName;
    const url = name === 'a' ? node.attrs?.find(a => a.name === 'href')?.value : undefined;
    const boundary = blocks.test(name) || url !== undefined;
    if (/^(head|script|style|template|noscript|iframe|object)$/u.test(name) || node.attrs?.some(a => a.name === 'hidden')) continue;
    if (boundary && text.length < MAX_TEXT) text += '\n';
    if (boundary && anchor === undefined && urlText.length <= MAX_TEXT) urlText += '\n';
    if (after) continue;
    if (name === '#text') {
      const value=node.value??'';
      text+=value.slice(0,MAX_TEXT-text.length);
      if (anchor && (anchor.label?.length ?? 0) < 320) anchor.label = ((anchor.label ?? '') + value).slice(0,320);
      if (anchor === undefined && urlText.length <= MAX_TEXT) urlText += value.slice(0,MAX_TEXT + 1 - urlText.length);
      continue;
    }
    let link = anchor;
    if (url !== undefined) {
      link = url && url.length <= MAX_URL && links.length < 16 ? {url} : null;
      if (link) links.push(link);
      else if(url) destinationsIncomplete=true;
    }
    if (boundary && node.childNodes?.length) stack.push({node, anchor, after:true});
    for (let i = (node.childNodes?.length ?? 0) - 1; i >= 0; i--) stack.push({node:node.childNodes![i], anchor:link});
  }
  for (const link of links) link.label = link.label?.trim() || undefined;
  return {links, text, urlText:boundedUrlText(urlText), destinationsIncomplete:destinationsIncomplete||urlText.length>MAX_TEXT};
}

export async function parseEmail(raw: Uint8Array): Promise<ScanRequest> {
  if (!raw.byteLength || raw.byteLength > MAX_MIME) throw new Error('The original email must be between 1 byte and 5 MiB.');
  const mail = await simpleParser(Buffer.from(raw), {skipImageLinks: true, skipTextLinks: true, skipTextToHtml: true, skipHtmlToText:true});
  const singleAddress=(field:'from'|'reply-to',addresses?:AddressObject)=>{
    const count=mail.headerLines.filter(header=>header.key===field).length;
    if(count===1&&addresses?.value.length===1&&addresses.value[0].address) return addresses.value[0];
  };
  const sender=singleAddress('from',mail.from);
  const reply=singleAddress('reply-to',mail.replyTo);
  const html = mail.html && readHtml(mail.html);
  const qrLinks:NonNullable<ScanRequest['links']>=[];
  let qrCount = 0;
  let attempts = 0;
  let attachmentQr:Coverage='observed';
  for (const file of mail.attachments) {
    const png = file.content;
    if (file.contentType !== 'image/png' || png.length > 512_000 || attempts>=4) {
      if(attachmentQr!=='error') attachmentQr='unavailable';
      continue;
    }
    if(png.length<33||!png.subarray(0,8).equals(pngSignature)||png.readUInt32BE(8)!==13
      ||png.toString('ascii',12,16)!=='IHDR') {
      attachmentQr='error';
      continue;
    }
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    // Use the bounded non-interlaced decoder path.
    if (!width || !height || width * height > 1_000_000 || png[28]!==0) {
      if(attachmentQr!=='error') attachmentQr='unavailable';
      continue;
    }
    attempts++;
    try {
      const image = PNG.sync.read(png);
      const qr = jsQR(Uint8ClampedArray.from(image.data),image.width,image.height);
      if (qr) {
        qrCount++;
        const target=parseTarget(qr.data);
        if(target) qrLinks.push({url:target.url});
      }
    } catch { attachmentQr='error'; }
  }
  const text=[mail.subject,html?html.text:mail.text].filter(Boolean).join('\n');
  return {
    kind: 'email',
    text: text.slice(0,MAX_TEXT),
    urlText: html ? html.urlText : boundedUrlText(text),
    destinationsIncomplete:html?html.destinationsIncomplete:text.length>MAX_TEXT,
    from: sender?.address?.slice(0,MAX_TEXT), fromName:sender?.name?.slice(0,320), replyTo:reply?.address?.slice(0,MAX_TEXT),
    links:[...qrLinks,...(html?html.links:[])], attachmentCount:Math.min(mail.attachments.length,1000), qrCount, attachmentQr,
  };
}
