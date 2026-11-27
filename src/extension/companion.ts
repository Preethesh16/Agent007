import { companionNotice } from '../core/companion';
import { activeRules, exactLookup, type Policy } from '../core/policy';
import { assess, parseTarget, type Assessment, type ScanRequest } from '../core/scan';
import { captureVisibleChat, chatHost, chatOrigins } from './chat-capture';
import { webmailHosts } from './capture';
import { matchesPage } from './page-identity';

export function desktopCompanion(scan:(request:ScanRequest)=>Promise<Assessment>,
  website:(tabId:number)=>Promise<{request:ScanRequest;documentId:string}>, readPolicy:()=>Promise<Policy|undefined>) {
  let port:chrome.runtime.Port|undefined;
  let connected=false;
  let connectionError='';
  let retry:ReturnType<typeof setTimeout>|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  let busy=false;
  let chatTab:{id:number;windowId:number}|undefined;
  let lastDocument='';
  let lastUrl='';
  let lastPolicy='';
  let lastNotice='';
  let chatGeneration=0;
  const scans=new Map<string,Assessment>();
  const noticePriority={verified_threat:3,suspicious:2,no_clear_indicators:1,unable_to_assess:1};
  const resetChat=()=>{
    chatGeneration++;
    chatTab=undefined;
    lastDocument='';lastUrl='';lastPolicy='';lastNotice='';scans.clear();
  };
  const clearChat=()=>{
    resetChat();
    try {if(connected) port?.postMessage({type:'notice',report:null});}
    catch {disconnect();}
  };
  const disconnect=()=>{
    connected=false;
    clearInterval(timer);
    const previous=port;port=undefined;previous?.disconnect();
    resetChat();
  };
  async function active(){
    const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
    return tab;
  }
  async function chatPolicy(){
    const policy=await readPolicy();
    const now=Date.now();
    const active=activeRules(policy,'url',now);
    // A verified version fixes membership; as its rules expire, the active count changes.
    return {policy,now,scope:`${policy?.version??0}:${active.length}`};
  }
  async function watch(link:chrome.runtime.Port){
    if(busy||port!==link||!connected) return;
    busy=true;
    const generation=chatGeneration;
    const current=()=>port===link&&connected&&generation===chatGeneration;
    const clearIfCurrent=()=>{if(current()&&chatTab) clearChat();};
    try {
      const {chatWatch,experimentalAdvisories}=await chrome.storage.local.get(['chatWatch','experimentalAdvisories']);
      if(chatWatch!==true||!await chrome.permissions.contains({origins:chatOrigins})){clearIfCurrent();return;}
      const tab=await active();
      const parsed=tab?.url&&parseTarget(tab.url);
      if(tab?.id===undefined||!tab.url||tab.status==='loading'||!parsed||!chatHost(parsed.hostname)){
        clearIfCurrent();return;
      }
      if(!current()) return;
      chatTab={id:tab.id,windowId:tab.windowId};
      const [execution]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:captureVisibleChat});
      const snapshot=execution?.result;
      if(!execution?.documentId||!snapshot||snapshot.url!==tab.url){clearIfCurrent();return;}
      const scope=await chatPolicy();
      const visible=await Promise.all(snapshot.messages.map(async message=>{
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(message)));
        return {message,digest:Array.from(new Uint8Array(bytes)).join(',')};
      }));
      if(!current()) return;
      if(lastDocument!==execution.documentId||lastUrl!==tab.url||lastPolicy!==scope.scope){
        lastDocument=execution.documentId;lastUrl=tab.url??'';lastPolicy=scope.scope;scans.clear();
      }
      const visibleIds=new Set(visible.map(entry=>entry.digest));
      for(const digest of scans.keys()) if(!visibleIds.has(digest)) scans.delete(digest);
      let best:{digest:string;assessment:Assessment}|undefined;
      for(const {message,digest} of visible){
        const assessment=scans.get(digest)??await assess({kind:'sms',...message},url=>exactLookup(scope.policy,url,scope.now));
        if(!current()) return;
        scans.set(digest,assessment);
        if(assessment.verdict==='suspicious'&&experimentalAdvisories!==true) continue;
        if(!['verified_threat','suspicious'].includes(assessment.verdict)&&!message.links.length&&!/https?:\/\//i.test(message.urlText)) continue;
        if(!best||noticePriority[assessment.verdict]>noticePriority[best.assessment.verdict]) best={digest,assessment};
      }
      const key=best?JSON.stringify([lastDocument,lastUrl,lastPolicy,best.digest]):'';
      if(key===lastNotice||!(await chrome.storage.local.get('chatWatch')).chatWatch
        ||!await chrome.permissions.contains({origins:chatOrigins})) return;
      if(!await matchesPage(tab.id,tab.url,execution.documentId)){clearIfCurrent();return;}
      const currentTab=await active();
      if(currentTab?.id!==tab.id||currentTab.url!==tab.url||(await chatPolicy()).scope!==scope.scope||!current()) return;
      link.postMessage({type:'notice',report:best?companionNotice(best.assessment,snapshot.source):null});
      lastNotice=key;
    } catch {clearIfCurrent();}
    finally {busy=false;}
  }
  const connect=()=>{
    if(port) return;
    clearTimeout(retry);
    connectionError='';
    const next=chrome.runtime.connectNative('org.agent007.model');
    let formDowngradeSupported=false;
    port=next;
    next.onDisconnect.addListener(()=>{
      // Reading lastError acknowledges the native host may be unregistered.
      const error=chrome.runtime.lastError?.message;
      if(port===next) {
        connectionError=error??'The desktop connection closed. Open Agent007 to reconnect.';
        disconnect();
        retry=setTimeout(()=>void restore().catch(()=>{}),3000);
      }
    });
    next.onMessage.addListener(message=>{
      if(port!==next) return;
      if(message?.type==='companion-disconnected'||message?.ok===false){
        connectionError=message.error??'Open Agent007 to reconnect the desktop companion.';
        disconnect();retry=setTimeout(()=>void restore().catch(()=>{}),3000);return;
      }
      if(message?.type==='companion-ready'){
        connected=true;
        connectionError='';
        formDowngradeSupported=message.formDowngrade===true;
        clearInterval(timer);
        timer=setInterval(()=>void watch(next),3500);
        void watch(next);
        return;
      }
      if(!connected||message?.type!=='check-page'||typeof message.id!=='string') return;
      const changed=()=>{
        if(port===next) next.postMessage({type:'page-result',id:message.id,error:'page-changed'});
      };
      void (async()=>{
        const tab=await active();
        if(tab?.id===undefined||!tab.url) throw new Error('No active browser tab.');
        const parsed=parseTarget(tab.url??'');
        const restricted=parsed&&(chatHost(parsed.hostname)||parsed.hostname===webmailHosts.gmail||webmailHosts.outlook.includes(parsed.hostname));
        const page=restricted?undefined:await website(tab.id);
        if(page?.request.url&&page.request.url!==tab.url){changed();return;}
        const request:ScanRequest=page?.request??{kind:'url',url:parsed?.url};
        const report=companionNotice(await scan(request),'page',formDowngradeSupported);
        if(page&&!await matchesPage(tab.id,tab.url,page.documentId)){changed();return;}
        const activeTab=await active();
        if(activeTab?.id!==tab.id||activeTab.url!==tab.url||activeTab.status==='loading'
          ||activeTab.pendingUrl&&activeTab.pendingUrl!==tab.url){changed();return;}
        if(port===next) next.postMessage({type:'page-result',id:message.id,report});
      })().catch(()=>{if(port===next) next.postMessage({type:'page-result',id:message.id});});
    });
    next.postMessage({type:'companion-connect'});
  };
  async function restore() {
    const {desktopCompanion}=await chrome.storage.local.get('desktopCompanion');
    if(desktopCompanion===true&&await chrome.permissions.contains({permissions:['nativeMessaging']})) connect();
  }
  chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='agent007-companion') void restore().catch(()=>{});});
  chrome.tabs.onUpdated.addListener((id,change)=>{
    if(id===chatTab?.id&&(change.status==='loading'||change.url!==undefined)) clearChat();
  });
  chrome.tabs.onActivated.addListener(({tabId,windowId})=>{
    if(windowId===chatTab?.windowId&&tabId!==chatTab.id) clearChat();
  });
  chrome.tabs.onRemoved.addListener(id=>{if(id===chatTab?.id) clearChat();});
  chrome.permissions.onRemoved.addListener(change=>{
    if(change.permissions?.includes('nativeMessaging')) disconnect();
    if(change.origins?.length) void chrome.permissions.contains({origins:chatOrigins})
      .then(allowed=>{if(!allowed) clearChat();}).catch(()=>clearChat());
  });
  void chrome.alarms.get('agent007-companion').then(alarm=>{
    if(!alarm) return chrome.alarms.create('agent007-companion',{periodInMinutes:.5});
  });
  void restore().catch(()=>{});
  return {
    advisoriesChanged:()=>{
      clearChat();
      if(port) void watch(port);
    },
    status:async()=>{
      const state=await chrome.storage.local.get(['desktopCompanion','chatWatch']);
      return {enabled:state.desktopCompanion===true,connected,chat:state.chatWatch===true,error:connectionError};
    },
    toggle:async(enabled:boolean)=>{
      if(enabled&&!await chrome.permissions.contains({permissions:['nativeMessaging']})) throw new Error('Desktop connection permission is required.');
      await chrome.storage.local.set({desktopCompanion:enabled});
      if(enabled) connect();else {clearTimeout(retry);connectionError='';disconnect();}
    },
    chat:async(enabled:boolean)=>{
      if(enabled&&!await chrome.permissions.contains({origins:chatOrigins})) throw new Error('Chat site permission is required.');
      await chrome.storage.local.set({chatWatch:enabled});
      if(!enabled) clearChat();
      else {
        resetChat();
        if(port) void watch(port);
      }
    },
  };
}
