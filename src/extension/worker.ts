import { codedAssessment, modelPreview, validateModel } from '../core/model';
import { addFeedback, readFeedback, readFeedbackCounts } from '../core/feedback';
import { assess, isScanRequest, MAX_TEXT, parseTarget, type Assessment, type Observation, type ScanRequest } from '../core/scan';
import { activeRules, exactLookup, exactUrlPattern, verifyPolicy, type Policy } from '../core/policy';
import { capture, webmailHosts } from './capture';
import { showPageWarning } from './warning';
import { watchPageForms } from './page-watch';
import { matchesPage } from './page-identity';
import { desktopCompanion } from './companion';
import { inboundWatch } from './inbound-watch';
import { navigationGuard } from './navigation-guard';
import {browserWatch} from './browser-watch';
import { chatHost } from './chat-capture';
declare const AGENT007_POLICY_KEY: string;
const hostScopes=['http://*/*','https://*/*'];
const alarmName='verified-policy-refresh';
const mainMenu='agent007';
const blockPage=chrome.runtime.getURL('blocked.html');
let rulesQueue=Promise.resolve();
let warningsQueue=Promise.resolve();
let pageResultsQueue=Promise.resolve();
let feedbackQueue=Promise.resolve();
const warningHistoryKey='pageWarningHistory';
const repeatWarningMs=15*60_000;
const pageChanged='The browser page changed. Run the check again.';
const navigations=new Map<number,object>();
type PageIdentity={url:string;documentId:string};
type RedirectTarget={token:string;url:string};
type StoredAssessment=Assessment & {background:boolean;kind:ScanRequest['kind']};

async function redirectTargets():Promise<RedirectTarget[]> {
  const {redirectTargets}=await chrome.storage.session.get('redirectTargets');
  if(!Array.isArray(redirectTargets)) return [];
  return redirectTargets.filter((item):item is RedirectTarget=>
    typeof item?.token==='string'&&typeof item.url==='string');
}

async function config() {
  const stored=await chrome.storage.local.get(['enabled','signedPolicy','policyVersion','experimentalAdvisories']);
  let policy: Policy|undefined;
  try { if (stored.signedPolicy) policy=await verifyPolicy(stored.signedPolicy,AGENT007_POLICY_KEY); }
  catch { /* Expired or untrusted storage never activates a policy. */ }
  const enabled=stored.enabled===true&&await chrome.permissions.contains({origins:hostScopes});
  return {enabled,experimentalAdvisories:stored.experimentalAdvisories===true,policy,policyVersion:Number(stored.policyVersion)||0};
}
async function updateRules() {
  const {enabled,policy}=await config();
  const old=await chrome.declarativeNetRequest.getSessionRules();
  const targets=new Map((await redirectTargets()).map(target=>[target.url,target]));
  const addRules:chrome.declarativeNetRequest.Rule[]=[];
  const current=new Map<string,RedirectTarget>();
  if(enabled) {
    for(const [i,rule] of activeRules(policy,'url').entries()) {
      if(current.has(rule.target)) continue;
      const regex=exactUrlPattern(rule.target);
      if(!(await chrome.declarativeNetRequest.isRegexSupported({regex,isCaseSensitive:true})).isSupported) continue;
      const target=targets.get(rule.target)??{url:rule.target,token:crypto.randomUUID()};
      targets.delete(rule.target);
      current.set(rule.target,target);
      addRules.push({id:i+1,priority:1,
        action:{type:'redirect',redirect:{url:blockPage+'#'+target.token}},
        condition:{regexFilter:regex,isUrlFilterCaseSensitive:true,resourceTypes:['main_frame']}});
    }
  }
  // Publish the map first so a request intercepted during a refresh can resolve either snapshot.
  await chrome.storage.session.set({redirectTargets:[...targets.values(),...current.values()].slice(-200)});
  try {
    await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:old.map(r=>r.id),addRules});
  } catch(e) {
    await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:old.map(r=>r.id)});
    throw e;
  }
  return addRules.length;
}
function serializeRules<T>(operation:()=>Promise<T>) {
  const next=rulesQueue.then(operation);
  rulesQueue=next.then(()=>{},()=>{});
  return next;
}
async function refresh(){
  await serializeRules(updateRules);
  await serializePageResults(clearExpiredResults);
}

function checkInterception(token:unknown) {
  return serializeRules(async()=>{
    if(typeof token!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(token)) return;
    const target=(await redirectTargets()).find(item=>item.token===token);
    if(!target||parseTarget(target.url)?.url!==target.url) return;
    const {enabled,policy}=await config();
    if(enabled&&exactLookup(policy,target.url).match) return {verified:true};
    await updateRules();
    // The popup can queue policy changes and the active policy still wins on the next request.
    return {verified:false,url:target.url};
  });
}
async function scan(request:unknown) {
  if(!isScanRequest(request)) throw new Error('Invalid scan request.');
  const {policy}=await config();
  return assess(request,u=>exactLookup(policy,u));
}
async function activeTab() {
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(tab?.id===undefined) throw new Error('Select a browser tab first.');
  return tab.id;
}
async function pageEvidence(tabId:number,mode:'website'|'email') {
  try {
    const [execution]=await chrome.scripting.executeScript({target:{tabId},func:capture,args:[mode,webmailHosts]});
    if(execution?.result) return {request:execution.result,documentId:execution.documentId};
  } catch { /* The page might be restricted or no longer open. */ }
  throw new Error(mode==='email'?'Select one open webmail message or highlight its text.':'This browser page could not be inspected.');
}
const companion=desktopCompanion(scan,id=>pageEvidence(id,'website'),async()=>(await config()).policy);

async function scanActivePage(mode:'website'|'email'){
  const id=await activeTab();
  const {url}=await chrome.tabs.get(id);
  if(!url) throw new Error('This browser page could not be inspected.');
  const page=await pageEvidence(id,mode);
  if(mode==='website'&&page.request.url&&page.request.url!==url) throw new Error(pageChanged);
  const result=await scan(page.request);
  if(!await matchesPage(id,url,page.documentId)||await activeTab()!==id) throw new Error(pageChanged);
  return result;
}

function warnAboutPage(tabId:number,documentId:string,navigation:object,url:string,
  verdict:'suspicious'|'verified_threat'|undefined,evidence:Observation[],deadline?:number){
  const next=warningsQueue.then(async()=>{
    if(navigations.get(tabId)!==navigation) return;
    if(!verdict) {
      await chrome.scripting.executeScript({target:{tabId,documentIds:[documentId]},func:showPageWarning,
        args:[url,null,true,deadline??null]});
      return;
    }
    const {origin,pathname}=new URL(url);
    const findings=evidence.map(({code,detail})=>JSON.stringify([code,detail])).sort();
    const input=new TextEncoder().encode(JSON.stringify([origin,pathname,verdict,findings]));
    const hash=await crypto.subtle.digest('SHA-256',input);
    const key=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
    const stored=(await chrome.storage.session.get(warningHistoryKey))[warningHistoryKey];
    const now=Date.now();
    const recent=Array.isArray(stored)?stored.filter(item=>item?.at>now-repeatWarningMs&&item.at<=now):[];
    if(navigations.get(tabId)!==navigation) return;
    const showNew=!recent.some(item=>item.key===key);
    // A failed injection or a replaced document must not suppress the next advisory.
    const [warning]=await chrome.scripting.executeScript({target:{tabId,documentIds:[documentId]},
      func:showPageWarning,args:[url,verdict,showNew,deadline??null]});
    if(warning?.result===true) await chrome.storage.session.set({[warningHistoryKey]:[...recent,{key,at:Date.now()}].slice(-256)});
  });
  warningsQueue=next.catch(()=>{});
  return warningsQueue;
}
async function record(tabId:number, request:ScanRequest, background?:{documentId:string;navigation:object}, manual?:PageIdentity) {
  const result=await scan(request);
  const publish=serializePageResults(async()=>{
    if(manual&&!await matchesPage(tabId,manual.url,manual.documentId)) throw new Error(pageChanged);
    if(background) {
      const {enabled,experimentalAdvisories}=await config();
      if(!enabled||navigations.get(tabId)!==background.navigation) return;
      if(expiredResult(result)||result.verdict!=='verified_threat'&&!(experimentalAdvisories&&result.verdict==='suspicious')){
        const key='result:'+tabId;
        const stored=(await chrome.storage.session.get(key))[key] as StoredAssessment|undefined;
        if(stored?.background){
          await chrome.storage.session.remove(key);
          await chrome.action.setBadgeText({tabId,text:''});
        }
        return 'clear';
      }
    }
    const stored:StoredAssessment={...result,background:!!background,kind:request.kind};
    await chrome.storage.session.set({['result:'+tabId]:stored});
    await chrome.action.setBadgeText({tabId,text:result.verdict==='verified_threat'?'!':result.verdict==='suspicious'?'?':'✓'});
    await chrome.action.setBadgeBackgroundColor({tabId,color:result.verdict==='verified_threat'?'#943638':'#096765'});
    return 'published';
  });
  const outcome=await publish;
  if(outcome&&background&&request.url){
    const verdict=outcome==='published'&&request.sensitiveForm
      &&(result.verdict==='verified_threat'||result.verdict==='suspicious')?result.verdict:undefined;
    await warnAboutPage(tabId,background.documentId,background.navigation,request.url,verdict,result.evidence,
      outcome==='published'?result.verifiedUntil:undefined);
  }
}
function serializePageResults<T>(operation:()=>Promise<T>) {
  const next=pageResultsQueue.then(operation);
  pageResultsQueue=next.then(()=>{},()=>{});
  return next;
}
async function clearBackgroundResults(advisoriesOnly:boolean) {
  const session=await chrome.storage.session.get(null);
  await Promise.allSettled(Object.entries(session).map(async ([key,value])=>{
    const tab=key.match(/^result:(\d+)$/)?.[1];
    const stored=value as StoredAssessment|undefined;
    if(!tab||!stored?.background||(advisoriesOnly&&stored.verdict!=='suspicious')) return;
    await chrome.storage.session.remove(key);
    await chrome.action.setBadgeText({tabId:Number(tab),text:''});
  }));
}
function expiredResult(result:Assessment){
  return result.verifiedUntil!==undefined&&result.verifiedUntil<=Date.now();
}
async function clearExpiredResults(){
  const session=await chrome.storage.session.get(null);
  await Promise.allSettled(Object.entries(session).map(async ([key,value])=>{
    const tab=key.match(/^result:(\d+)$/)?.[1];
    if(!tab||!expiredResult(value as StoredAssessment)) return;
    await chrome.storage.session.remove(key);
    await chrome.action.setBadgeText({tabId:Number(tab),text:''});
  }));
}
async function configureBackground(enabled:boolean) {
  await chrome.storage.local.set({enabled});
  try {
    const active=await updateRules();
    await browser.refresh(enabled);
    if(enabled) void chrome.tabs.query({active:true}).then(tabs=>{
      for(const tab of tabs) if(tab.id!==undefined&&tab.status==='complete') void checkWebsite(tab.id,tab.url).catch(()=>{});
    }).catch(()=>{});
    return active;
  }
  finally {if(!enabled) await serializePageResults(()=>clearBackgroundResults(false));}
}
chrome.runtime.onInstalled.addListener(()=>{
  chrome.contextMenus.removeAll(()=>{
    chrome.contextMenus.create({id:mainMenu,title:'Ask Agent007',contexts:['link','selection','page']});
  });
});
chrome.runtime.onStartup.addListener(()=>{void refresh().catch(()=>{});});
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if(info.menuItemId!==mainMenu||tab?.id===undefined) return;
  const id=tab.id;
  void (async()=>{
    if(info.linkUrl) await record(id,{kind:'url',url:info.linkUrl,text:info.selectionText?.slice(0,MAX_TEXT),urlText:''});
    else if(info.selectionText){
      const url=tab.url;
      const text=info.selectionText.slice(0,MAX_TEXT);
      const [page]=url&&!info.frameId&&info.selectionText.length<=MAX_TEXT
        ?await chrome.scripting.executeScript({target:{tabId:id},func:capture,
          args:['selection',webmailHosts,{text,url}]}).catch(()=>[]):[];
      if(url&&page?.result&&page.documentId) await record(id,page.result,undefined,{url,documentId:page.documentId});
      else {
        const current=await chrome.tabs.get(id);
        if(url&&(current.url!==url||current.status==='loading'||current.pendingUrl&&current.pendingUrl!==url)) throw new Error(pageChanged);
        await record(id,{kind:'message',text,urlText:''});
      }
    } else if(tab.url){
      const page=await pageEvidence(id,'website');
      if(page.request.url&&page.request.url!==tab.url) throw new Error(pageChanged);
      await record(id,page.request,undefined,{url:tab.url,documentId:page.documentId});
    }
    await chrome.action.openPopup();
  })().catch(()=>{});
});
const inbound=inboundWatch();
const navigationGuardApi=navigationGuard(url=>scan({kind:'url',url}));
const browser=browserWatch(scan);
chrome.runtime.onMessage.addListener((message,sender,send)=>{
  if(sender.id!==chrome.runtime.id) return false;
  const navigation=navigationGuardApi.review(message?.type,sender);
  if(navigation){void navigation.then(send,()=>send(undefined));return true;}
  if(message?.type==='guard-link'){
    void config().then(state=>state.enabled?navigationGuardApi.guard(message,sender):undefined).then(send,()=>send(undefined));
    return true;
  }
  if(message?.type==='gmail-opened'){
    void browser.inspect(message.url,sender).then(send,()=>send(undefined));
    return true;
  }
  if(message?.type==='interception'&&sender.frameId===0&&sender.url?.startsWith(blockPage+'#')){
    // Resolve only the token attached to this extension document. A webpage cannot supply a URL.
    void checkInterception(sender.url.slice(blockPage.length+1))
      .then(send,()=>send(undefined));
    return true;
  }
  if(message?.type==='page-form-change'&&sender.frameId===0&&sender.tab?.id!==undefined&&sender.documentId){
    const id=sender.tab.id;
    void chrome.tabs.get(id).then(tab=>{
      if(tab.url===sender.url&&tab.status==='complete') return checkWebsite(id,tab.url,sender.documentId);
    }).then(()=>send(),()=>send());
    return true;
  }
  if(sender.url!==chrome.runtime.getURL('index.html')) return false;
  void (async()=>{
    switch(message?.type){
      case 'scan': return scan(message.request);
      case 'feedback-counts': {
        await feedbackQueue;
        return readFeedbackCounts((await chrome.storage.local.get('pilotFeedback')).pilotFeedback);
      }
      case 'feedback': {
        const report=readFeedback(message.report);
        const update=feedbackQueue.then(async()=>{
          const {pilotFeedback}=await chrome.storage.local.get('pilotFeedback');
          await chrome.storage.local.set({pilotFeedback:addFeedback(pilotFeedback,report)});
        });
        feedbackQueue=update.catch(()=>{});
        return update;
      }
      case 'explain': {
        if(!(await chrome.permissions.contains({permissions:['nativeMessaging']}))) throw new Error('Desktop model permission is required.');
        const result=codedAssessment(message.assessment);
        if(!result) throw new Error('Invalid evidence for model explanation.');
        const response=await chrome.runtime.sendNativeMessage('org.agent007.model',
          {type:'explain',assessment:{...modelPreview(result),action:result.action}});
        const explanation=response?.ok && validateModel(response.model,result);
        if(!explanation) throw new Error('The desktop model returned no validated explanation.');
        return explanation;
      }
      case 'status': {
        await rulesQueue;
        const {enabled,experimentalAdvisories,policy}=await config();
        return {enabled,experimentalAdvisories,policy:!!policy,active:(await chrome.declarativeNetRequest.getSessionRules()).length,
          companion:await companion.status(),inbound:await inbound.status(),gmail:await browser.enabled()};
      }
      case 'companion': return companion.toggle(message.enabled===true);
      case 'inbound-watch': return inbound.toggle(message.source,message.enabled===true);
      case 'gmail-open-watch': return browser.toggle(message.enabled===true);
      case 'chat-watch': return companion.chat(message.enabled===true);
      case 'experimental-advisories': {
        const enabled=message.enabled===true;
        await chrome.storage.local.set({experimentalAdvisories:enabled});
        companion.advisoriesChanged();
        if(!enabled) await serializePageResults(()=>clearBackgroundResults(true));
        else if((await config()).enabled) {
          const tabs=await chrome.tabs.query({active:true});
          for(const tab of tabs) if(tab.id!==undefined) void checkWebsite(tab.id,tab.url).catch(()=>{});
        }
        return;
      }
      case 'page': case 'email':
        return scanActivePage(message.type==='email'?'email':'website');
      case 'latest': {
        const key='result:'+await activeTab();
        const result=(await chrome.storage.session.get(key))[key] as StoredAssessment|undefined;
        if(result&&(expiredResult(result)||result.background&&!(await config()).enabled)) return;
        return result;
      }
      case 'background': return serializeRules(async()=>{
        const enabled=message.enabled===true;
        if(enabled&&!(await chrome.permissions.contains({origins:hostScopes}))) throw new Error('Browser host permission is required.');
        return {enabled,active:await configureBackground(enabled)};
      });
      case 'policy': return serializeRules(async()=>{
        const next=await verifyPolicy(message.value,AGENT007_POLICY_KEY);
        if(next.version<=(await config()).policyVersion) throw new Error('Policy version is not newer.');
        await chrome.storage.local.set({signedPolicy:message.value,policyVersion:next.version});
        return {active:await updateRules()};
      });
      default: throw new Error('Unknown request.');
    }
  })().then(result=>send({ok:true,result}),error=>send({ok:false,error:String(error.message??error)}));
  return true;
});
chrome.permissions.onRemoved.addListener(({origins})=>{
  if(!origins?.length) return;
  void serializeRules(async()=>{
    if(!await chrome.permissions.contains({origins:hostScopes})) await configureBackground(false);
    else await updateRules();
  }).catch(()=>{});
});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===alarmName) void refresh().catch(()=>{});});
async function checkWebsite(id:number,url?:string,sourceDocument?:string){
  const target=parseTarget(url??'');
  if(!url||!target||chatHost(target.hostname)||target.hostname===webmailHosts.gmail||webmailHosts.outlook.includes(target.hostname)) return;
  const navigation={};
  if(!sourceDocument) navigations.set(id,navigation);
  const previous=navigations.get(id);
  if(!(await config()).enabled||navigations.get(id)!==previous) return;
  const {request,documentId}=await pageEvidence(id,'website');
  if(request.url!==url||navigations.get(id)!==previous||sourceDocument&&sourceDocument!==documentId) return;
  navigations.set(id,navigation);
  if(!sourceDocument) await chrome.scripting.executeScript({
    target:{tabId:id,documentIds:[documentId]},func:watchPageForms,args:[url],
  });
  await record(id,request,{documentId,navigation});
}
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  if(change.url||change.status==='loading') {
    navigations.delete(id);
    void chrome.storage.session.remove('result:'+id);
    void chrome.action.setBadgeText({tabId:id,text:''});
  }
  if(change.status==='complete'||change.url&&tab.status==='complete') void checkWebsite(id,tab.url).catch(()=>{});
});
chrome.tabs.onRemoved.addListener(id=>{
  navigations.delete(id);
  void chrome.storage.session.remove('result:'+id);
});
chrome.tabs.onActivated.addListener(({tabId})=>{
  void chrome.tabs.get(tabId).then(tab=>checkWebsite(tabId,tab.url)).catch(()=>{});
});
void chrome.alarms.get(alarmName).then(alarm=>{if(!alarm) return chrome.alarms.create(alarmName,{periodInMinutes:.5});});
void refresh().catch(()=>{});
