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
        const value=JSON.parse(text+decoder.decode()) as {threat?:{threatTypes?:unknown}};
        if(!value||typeof value!=='object'||Array.isArray(value)) return {state:'error',match:false};
        const types=value.threat?.threatTypes;
        if(types===undefined) return {state:'observed',match:false};
        if(!Array.isArray(types)||types.some(type=>typeof type!=='string'||!recognized.has(type))) return {state:'error',match:false};
        return {state:'observed',match:types.length>0};
      } finally {await reader.cancel().catch(()=>{});}
    } catch {return {state:'error',match:false};}
  };
}
