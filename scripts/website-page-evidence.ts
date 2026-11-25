import {parse} from 'parse5';
import {MAX_TEXT,MAX_URL,type ScanRequest} from '../src/core/scan';

type Node={nodeName:string;value?:string;attrs?:{name:string;value:string}[];childNodes?:Node[]};
type Control={node:Node;form?:Node};
const inert=new Set(['script','style','template','noscript','iframe','svg']);
const attribute=(node:Node,name:string)=>node.attrs?.find(item=>item.name===name)?.value;
const concealed=(node:Node)=>attribute(node,'hidden')!==undefined
  || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0)(?:\s*!important)?\s*(?:;|$)/i.test(attribute(node,'style')??'');
const autocomplete=new Set(['one-time-code','cc-number','current-password','new-password']);

// Project passive HTML into the nearest static equivalent of the live website request.
export function projectWebsite(url:string,html:string):ScanRequest {
  const tree=parse(html,{scriptingEnabled:true}) as Node;
  const stack:(Control&{skipText?:boolean})[]=[{node:tree}];
  const forms=new Map<string,Node>();
  const fields:Control[]=[];
  const submitted:Control[]=[];
  const text:string[]=[];
  let characters=0;
  let base=url;
  let baseSeen=false;
  let pageIncomplete=false;
  while(stack.length){
    const next=stack.pop()!;
    const {node}=next;
    if(node.nodeName==='iframe'&&!concealed(node)) pageIncomplete=true;
    if(inert.has(node.nodeName)||concealed(node)) continue;
    const editable=attribute(node,'contenteditable')?.toLowerCase();
    const skipText=next.skipText||editable===''||editable==='true'||editable==='plaintext-only'
      ||attribute(node,'role')?.toLowerCase()==='textbox'||['input','textarea','select'].includes(node.nodeName);
    let form=next.form;
    if(node.nodeName==='base'&&!baseSeen){
      const href=attribute(node,'href');
      if(href!==undefined){
        baseSeen=true;
        try {base=new URL(href,url).href;} catch {/* Unresolvable base. */}
      }
    }
    if(node.nodeName==='form'){
      form=node;
      const id=attribute(node,'id');
      if(id&&!forms.has(id)) forms.set(id,node);
    }
    if(!skipText&&node.nodeName==='#text'&&node.value){
      const full=node.value.trim();
      const visible=full.slice(0,Math.max(0,MAX_TEXT-characters));
      if(full.length>visible.length) pageIncomplete=true;
      if(visible){text.push(visible);characters+=visible.length+1;}
    }
    const type=attribute(node,'type')?.toLowerCase();
    if(node.nodeName==='input'&&type!=='hidden'&&attribute(node,'disabled')===undefined
      &&(type==='password'||attribute(node,'autocomplete')?.toLowerCase().split(/[\t\n\f\r ]+/)
        .some(token=>autocomplete.has(token)))) fields.push({node,form});
    if((node.nodeName==='button'&&(!type||type==='submit')||node.nodeName==='input'&&(type==='submit'||type==='image'))
      &&attribute(node,'disabled')===undefined
      &&(attribute(node,'formaction')!==undefined||attribute(node,'formmethod')!==undefined)) submitted.push({node,form});
    for(let i=(node.childNodes?.length??0)-1;i>=0;i--) stack.push({node:node.childNodes![i],form,skipText});
  }
  const owner=(control:Control)=>{
    const id=attribute(control.node,'form');
    return id===undefined?control.form:forms.get(id);
  };
  const observedForms=new Set(fields.slice(0,8).map(owner).filter(form=>form!==undefined));
  const actions=new Map<string,boolean>();
  let destinationsIncomplete=url.length>MAX_URL||fields.length>8;
  let getActionSeen=false;
  const add=(node:Node,name:string,exact:boolean)=>{
    if(!exact) getActionSeen=true;
    const raw=attribute(node,name)?.trim();
    try {
      const target=raw?new URL(raw,base).href:url;
      if(actions.has(target)){if(exact) actions.set(target,true);return;}
      if(target.length<=MAX_URL&&actions.size<8) actions.set(target,exact);
      else destinationsIncomplete=true;
    } catch { destinationsIncomplete=true; }
  };
  const method=(node:Node,name:string)=>{
    const value=attribute(node,name)?.toLowerCase();
    return value==='post'||value==='dialog'?value:'get';
  };
  for(const form of observedForms){
    const submission=method(form,'method');
    if(submission!=='dialog') add(form,'action',submission==='post');
  }
  for(const control of submitted){
    const form=owner(control);
    if(!form||!observedForms.has(form)) continue;
    const submission=attribute(control.node,'formmethod')===undefined
      ?method(form,'method'):method(control.node,'formmethod');
    if(submission==='dialog') continue;
    if(attribute(control.node,'formaction')!==undefined) add(control.node,'formaction',submission==='post');
    else add(form,'action',submission==='post');
  }
  const formActions=[...actions].flatMap(([action,exact])=>exact?[action]:[]);
  const formGetActions=[...actions].flatMap(([action,exact])=>exact?[]:[action]);
  return {kind:'website',url:url.length<=MAX_URL?url:undefined,text:text.join(' ').slice(0,MAX_TEXT),
    formActions,formGetActions,sensitiveForm:!!fields.length,destinationsIncomplete:destinationsIncomplete||getActionSeen,
    pageIncomplete:pageIncomplete||destinationsIncomplete||fields.some(field=>!owner(field))};
}
