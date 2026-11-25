import { parseTarget, type Lookup, type Reputation } from './scan';
const recognized = new Set(['MALWARE','SOCIAL_ENGINEERING','UNWANTED_SOFTWARE','SOCIAL_ENGINEERING_EXTENDED_COVERAGE']);

export function localWebRisk(port: string | undefined, fetcher: typeof fetch = fetch): Lookup | undefined {
  if (!port || !/^\d{1,5}$/.test(port) || Number(port)<1 || Number(port)>65_535) return;
  const endpoint = 'http://127.0.0.1:'+Number(port)+'/v1/uris:search';
  return async (url): Promise<Reputation> => {
    const parsed=parseTarget(url);
    if(!parsed||parsed.url!==url) return {state:'unavailable',match:false};
    try {
      const response=await fetcher(endpoint,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({uri:url}),signal:AbortSignal.timeout(1300),redirect:'error'});
      if(!response.ok||!response.body) return {state:'error',match:false};
      const reader=response.body.getReader();
      const decoder=new TextDecoder();
      let text='', size=0;
      try {
        for(;;){
          const {done,value}=await reader.read();
          if(done) break;
          size+=value.byteLength;
          if(size>4096) return {state:'error',match:false};
          text+=decoder.decode(value,{stream:true});
        }
        const value=JSON.parse(text+decoder.decode()) as {threat?:{threatTypes?:unknown;expireTime?:unknown}};
        if(!value||typeof value!=='object'||Array.isArray(value)) return {state:'error',match:false};
        const {threat}=value;
        if(threat!==undefined&&(!threat||typeof threat!=='object'||Array.isArray(threat))) return {state:'error',match:false};
        const types=threat?.threatTypes;
        if(types===undefined) return {state:'observed',match:false};
        if(!Array.isArray(types)||types.some(type=>typeof type!=='string'||!recognized.has(type))) return {state:'error',match:false};
        if(!types.length) return {state:'observed',match:false};
        // The open-source sidecar omits expiry. Its positive reply is used only for this request.
        const expiry=threat?.expireTime;
        if(expiry===undefined) return {state:'observed',match:true};
        if(typeof expiry!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(expiry)) {
          return {state:'error',match:false};
        }
        const expiresAt=Date.parse(expiry);
        if(!Number.isFinite(expiresAt)||new Date(expiresAt).toISOString().slice(0,19)!==expiry.slice(0,19)) {
          return {state:'error',match:false};
        }
        return expiresAt>Date.now()?{state:'observed',match:true,expiresAt}:{state:'unavailable',match:false};
      } finally {await reader.cancel().catch(()=>{});}
    } catch {return {state:'error',match:false};}
  };
}
