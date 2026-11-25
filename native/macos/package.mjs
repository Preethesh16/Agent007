import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

if (process.platform !== 'darwin') throw new Error('Build the signed Agent007 system extension on macOS.');
const identity=process.env.AGENT007_MAC_SIGN_IDENTITY;
const team=process.env.AGENT007_MAC_TEAM_ID ?? '';
const appID=process.env.AGENT007_MAC_BUNDLE_ID ?? '';
const key=process.env.AGENT007_POLICY_KEY ?? '';
const appProfile=process.env.AGENT007_MAC_APP_PROFILE;
const providerProfile=process.env.AGENT007_MAC_PROVIDER_PROFILE;
if(!identity||!appProfile||!providerProfile||!/^[A-Z0-9]{10}$/.test(team)
  ||!/^([a-z0-9-]+\.)+[a-z0-9-]+$/i.test(appID)||!/^MCowBQYDK2VwAyEA[A-Za-z0-9+/=]{44}$/.test(key)) {
  throw new Error('Set the macOS signing identity, Team ID, bundle ID, trusted Ed25519 key, and both provisioning profiles.');
}
const providerID=appID+'.filter';
const group=team+'.'+appID+'.policy';
const app=resolve('dist/native/Agent007 Network Manager.app');
const appContents=join(app,'Contents');
const provider=join(appContents,'Library','SystemExtensions',providerID+'.systemextension');
const probe=join(provider,'Contents');
const run=(name,args)=>execFileSync(name,args,{stdio:'inherit'});
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function plistValue(v) {
  if(typeof v==='boolean') return v?'<true/>':'<false/>';
  if(Array.isArray(v)) return '<array>'+v.map(plistValue).join('')+'</array>';
  if(typeof v==='object') return '<dict>'+Object.entries(v).map(([k,value])=>'<key>'+esc(k)+'</key>'+plistValue(value)).join('')+'</dict>';
  return '<string>'+esc(v)+'</string>';
}
const plist=v=>'<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0">'+plistValue(v)+'</plist>';
const common={CFBundleShortVersionString:'0.1.0',CFBundleVersion:'1',Agent007PolicyPublicKey:key,Agent007PolicyAppGroup:group};
const attributes={'com.apple.developer.networking.networkextension':['content-filter-provider-systemextension'],
  'com.apple.security.application-groups':[group]};
const managerEnt=join(appContents,'manager.entitlements');
const extEnt=join(probe,'provider.entitlements');
await mkdir(join(appContents,'MacOS'),{recursive:true});
await mkdir(join(probe,'MacOS'),{recursive:true});
await writeFile(join(appContents,'Info.plist'),plist({...common,CFBundleName:'Agent007 Network Manager',CFBundleIdentifier:appID,
  CFBundleExecutable:'Agent007NetworkManager',CFBundlePackageType:'APPL',Agent007ProviderID:providerID}));
await writeFile(join(probe,'Info.plist'),plist({...common,CFBundleName:'Agent007 Network Filter',CFBundleIdentifier:providerID,
  CFBundleExecutable:'Agent007NetworkFilter',CFBundlePackageType:'SYSX',
  NSSystemExtensionUsageDescription:'Blocks approved dedicated malicious endpoints from signed Agent007 policy.',
  NetworkExtension:{NEProviderClasses:{'com.apple.networkextension.filter-data':'Agent007Filter.FilterDataProvider'}}}));
await writeFile(managerEnt,plist({...attributes,'com.apple.developer.system-extension.install':true}));
await writeFile(extEnt,plist({...attributes,'com.apple.security.app-sandbox':true}));
run('/bin/cp',[appProfile,join(appContents,'embedded.provisionprofile')]);
run('/bin/cp',[providerProfile,join(probe,'embedded.provisionprofile')]);
run('/usr/bin/xcrun',['swiftc','-module-name','Agent007Filter','native/macos/EndpointSnapshot.swift','native/macos/FilterDataProvider.swift','native/macos/provider/main.swift','-o',join(probe,'MacOS','Agent007NetworkFilter')]);
run('/usr/bin/xcrun',['swiftc','native/macos/EndpointSnapshot.swift','native/macos/manager/main.swift','-o',join(appContents,'MacOS','Agent007NetworkManager')]);
run('/usr/bin/codesign',['--force','--options','runtime','--timestamp','--sign',identity,'--entitlements',extEnt,provider]);
run('/usr/bin/codesign',['--force','--options','runtime','--timestamp','--sign',identity,'--entitlements',managerEnt,app]);
run('/usr/bin/codesign',['--verify','--deep','--strict',app]);
console.log(app);
