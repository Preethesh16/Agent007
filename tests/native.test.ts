import test from 'node:test';
import assert from 'node:assert/strict';
import {linuxRules,clearLinuxRules} from '../src/core/linux-policy';
import type {Policy} from '../src/core/policy';

test('nftables native transaction matches only active, dedicated signed addresses',()=>{
  const now = 1000; const end=100_000;
  const p:Policy={version:9,expiresAt:end,rules:[
    {kind:'ip',target:'192.0.2.200',source:'fixture',expiresAt:end},
    {kind:'ip',target:'2001:db8::200',source:'fixture',expiresAt:now+89},
    {kind:'url',target:'https://verify.example/',source:'fixture',expiresAt:end},
    {kind:'ip',target:'192.0.2.201',source:'fixture',expiresAt:now},
  ]};
  const tx=linuxRules(p,now,true);
  assert.ok(linuxRules(p,now).startsWith('table inet agent007'));
  assert.ok(tx.startsWith(clearLinuxRules));
  assert.match(tx,/192\.0\.2\.200 timeout 45000ms/);
  assert.match(tx,/2001:db8::200 timeout 89ms/);
  assert.doesNotMatch(tx,/192\.0\.2\.201|verify\.example/);
  assert.match(tx,/policy accept/);
  assert.throws(()=>linuxRules({...p,rules:[{kind:'ip',target:'dead:beef',source:'fixture',expiresAt:end}]},now),/invalid native endpoint/);
});
