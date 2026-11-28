import {lookup as dnsLookup} from 'node:dns/promises';
import type {LookupFunction} from 'node:net';
import * as http from 'node:http';
import * as https from 'node:https';
import {BlockList, isIP} from 'node:net';
import {parseTarget} from '../core/scan';

const blocked4=new BlockList();
const blocked6=new BlockList();
for(const [base,bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],
  ['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],
  ['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],
] as const) blocked4.addSubnet(base,bits,'ipv4');
for(const [base,bits] of [
  ['::',128],['::1',128],['::ffff:0:0',96],['64:ff9b:1::',48],
  ['100::',64],['2001:db8::',32],['fc00::',7],['fe80::',10],['ff00::',8],
] as const) blocked6.addSubnet(base,bits,'ipv6');

export function publicAddress(address:string,family:4|6) {
  if(isIP(address)!==family||(family===4?blocked4.check(address,'ipv4'):blocked6.check(address,'ipv6'))) return false;
  if(family===6) return /^[23][0-9a-f]*:/i.test(address);
  return true;
}

// One bounded, passive GET. Redirects, cookies, scripts and subresources are disabled.
// DNS is pinned to the validated address at connection time.
export async function fetchWebsitePage(raw:string):Promise<{url:string;html:string}> {
  const target=parseTarget(raw);
  if(!target) throw new Error('Invalid website URL.');
  const url=new URL(target.url);
  if(url.port||isIP(url.hostname)||!url.hostname.includes('.')
    ||/(?:^|\.)(?:localhost|local|internal|test|example)$/i.test(url.hostname))
    throw new Error('This address cannot be fetched.');
  const addresses=await dnsLookup(url.hostname,{all:true,verbatim:true});
  if(!addresses.length||addresses.some(item=>!publicAddress(item.address,item.family as 4|6)))
    throw new Error('The website does not resolve to a public address.');
  const {address,family}=addresses[0];
  const pinnedLookup=((_host:string,options:object|Function,callback?:Function)=>{
    const done=typeof options==='function'?options:callback!;
    if(typeof options==='object'&&'all' in options&&options.all) done(null,[{address,family}]);
    else done(null,address,family);
  }) as LookupFunction;
  return await new Promise((resolve,reject)=>{
    const client=url.protocol==='https:'?https:http;
    const req=client.get(url,{
      timeout:8000,headers:{accept:'text/html,application/xhtml+xml',
        'user-agent':'Agent007/0.1 (passive website check)'},
      lookup:pinnedLookup,
    },response=>{
      if(response.statusCode!==200||!/^text\/html\b|^application\/xhtml\+xml\b/i.test(String(response.headers['content-type']??''))){
        response.resume();reject(new Error('No inspectable HTML was returned.'));return;
      }
      const chunks:Buffer[]=[];
      let bytes=0;
      response.on('data',(chunk:Buffer)=>{
        bytes+=chunk.length;
        if(bytes>262_144){response.destroy(new Error('Website HTML exceeds the inspection limit.'));return;}
        chunks.push(chunk);
      });
      response.on('end',()=>resolve({url:target.url,html:Buffer.concat(chunks).toString('utf8')}));
      response.on('error',reject);
    });
    req.on('timeout',()=>req.destroy(new Error('Website request timed out.')));
    req.on('error',reject);
  });
}
