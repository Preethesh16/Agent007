import {createServer} from 'node:http';

const port=4177;
const scam='Urgent: your bank account is blocked. Send your password and OTP immediately to verify your account.';
const normal='Hi, our meeting is tomorrow at 10 AM. Please bring your notes.';
const email='From: "Demo Bank Security" <security@unrelated.example>\r\nReply-To: help@different.example\r\nTo: demo@example.test\r\nSubject: Urgent account verification\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nDemo Bank: your account is blocked. Send your password and OTP immediately to verify your account.\r\n';
const layout=(title,body)=>`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{font:18px/1.6 system-ui;max-width:900px;margin:36px auto;padding:24px;background:#f5f8fa;color:#173044}h1{line-height:1.2}a{color:#075da8}section{background:white;padding:24px;border-radius:14px;margin:18px 0}button,input{font:inherit;padding:12px;margin:8px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eef3f6;padding:15px}.label{color:#666;font-size:15px}#message{font-size:32px;line-height:1.5;min-height:200px}</style><body>${body}</body></html>`;
const pages={
  '/':layout('Agent007 demo guide',`<h1>Agent007: live demo</h1><p>Controlled local examples. No real credentials or messages are collected.</p>
    <section><h2>1. Phishing URL</h2><p>In Agent007 choose URL and check this text (do not visit it):</p><pre>https://sbi-login.example/login</pre><p>Expected: <strong>Suspicious</strong>, with a lookalike-domain finding. This demonstrates an advisory, not a verified threat-feed match.</p></section>
    <section><h2>2. Email</h2><p><a href="/suspicious-email.eml">Download the sample .eml email</a>, then use <strong>Open .eml</strong> in the desktop scanner.</p><p>Expected: <strong>Suspicious</strong>, with credential-request and sender/Reply-To evidence.</p></section>
    <section><h2>3. SMS</h2><p>Choose SMS and check:</p><pre>${scam}</pre><p>Expected: <strong>Suspicious</strong>. Compare with:</p><pre>${normal}</pre><p>Expected: <strong>No clear indicators</strong>, which is not a safety guarantee.</p></section>
    <section><h2>4. Fake website</h2><p>Enable automatic page warnings and site access in the Chrome extension, then <a href="/fake-bank" target="_blank">open the controlled banking-page imitation</a>.</p><p>Expected: an automatic Agent007 warning. For a manual check, click the extension's <strong>Check this page</strong>.</p></section>
    <section><h2>5. Live desktop detection</h2><p><a href="/messages" target="_blank">Open the live message demonstration</a>. Select that Chrome window in <strong>Watch an app window</strong>, then Start. Click <strong>Show suspicious message</strong> on the demo page. No pasting into Agent007 is needed.</p><p>Expected: the live counter advances and the mascot shows Suspicious. Switch to the ordinary message to show the result updating, then Stop window checks.</p></section>
    <section><h2>Browser-to-desktop connection</h2><p>When the extension says <strong>Desktop companion connected</strong>, open the fake website tab and click <strong>Current browser page</strong> on the mascot. Expected: the same suspicious-page finding.</p><p class="label">This local demo does not authenticate Gmail/WhatsApp, install a live threat feed, or start an optional language model. Demonstrate those integrations only when configured.</p></section>`),
  '/fake-bank':layout('Controlled banking-page imitation — Agent007 demo',`<p class="label">CONTROLLED LOCAL DEMO — not a real bank. Do not enter real information.</p><h1>State Bank of India</h1><section><h2>Verify your account immediately</h2><p>Your account is blocked. Confirm your password to continue.</p><form action="https://different.example/login" method="post"><label>Password <input type="password" autocomplete="current-password" readonly placeholder="Demo field — read only"></label><button disabled>Submission disabled for this demo</button></form></section><p>This example claims a bank identity on a different domain and has a cross-domain form action. No information is submitted.</p>`),
  '/messages':layout('Agent007 Live Message Demo',`<p class="label">LOCAL DEMO — select this window in Agent007</p><h1>Message viewer</h1><section id="message">${normal}</section><button id="normal">Show ordinary message</button><button id="scam">Show suspicious message</button><script src="/messages.js"></script>`),
};
const server=createServer((request,response)=>{
  const path=new URL(request.url,'http://127.0.0.1').pathname;
  response.setHeader('Cache-Control','no-store');
  response.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'unsafe-inline'; script-src 'self'; form-action 'none'; frame-ancestors 'none'");
  if(request.method!=='GET'){response.writeHead(405).end();return;}
  if(path==='/suspicious-email.eml'){
    response.setHeader('Content-Disposition','attachment; filename="agent007-demo-email.eml"');
    response.writeHead(200,{'Content-Type':'message/rfc822'}).end(email);return;
  }
  if(path==='/messages.js'){
    response.writeHead(200,{'Content-Type':'text/javascript'}).end(`document.getElementById('normal').onclick=()=>document.getElementById('message').textContent=${JSON.stringify(normal)};document.getElementById('scam').onclick=()=>document.getElementById('message').textContent=${JSON.stringify(scam)};`);return;
  }
  if(!pages[path]){response.writeHead(404).end('Not found');return;}
  response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(pages[path]);
});
server.on('error',error=>{console.error('Demo server could not start:',error.message);process.exitCode=1;});
server.listen(port,'127.0.0.1',()=>console.log(`Agent007 demo: http://127.0.0.1:${port} — Ctrl+C to stop. Local simulations only.`));
