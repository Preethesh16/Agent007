import { isIP } from 'node:net';
import { activeRules, type Policy } from './policy';

export const tableName = 'agent007';
export const clearLinuxRules = 'delete table inet agent007\n';

export function linuxRules(policy: Policy, now: number, replace = false) {
  const groups = new Map<string,{family: 4|6; deadline: number; targets: Set<string>}>();
  let activeUntil = 0;
  for (const rule of activeRules(policy,'ip',now)) {
    const family = isIP(rule.target);
    if ((family!==4 && family!==6) || rule.target.includes('%')) throw new Error('Policy contains an invalid native endpoint.');
    // Set timeouts count kernel ticks, which can stop during suspend. Also cap each
    // drop by wall time, rounded down to the whole seconds supported by nft.
    const deadline = Math.floor(Math.min(rule.expiresAt,policy.expiresAt,now+45_000)/1000);
    const wallExpiry = deadline*1000;
    if (wallExpiry<=now) continue;
    const name = `drop_v${family}_${deadline}`;
    const group = groups.get(name) ?? {family,deadline,targets:new Set<string>()} as const;
    const ip = family===6 ? new URL(`http://[${rule.target}]`).hostname.slice(1,-1) : rule.target;
    group.targets.add(ip);
    groups.set(name,group);
    activeUntil = Math.max(activeUntil,wallExpiry);
  }
  const sets:string[] = [];
  const drops:string[] = [];
  for(const [name,{family,deadline,targets}] of groups){
    const lease = deadline*1000-now;
    sets.push(`  set ${name} { type ipv${family}_addr; flags timeout; timeout ${lease}ms; elements = { ${[...targets].join(', ')} }; }`);
    const protocol = family===4 ? 'ip' : 'ip6';
    drops.push(`    ${protocol} daddr @${name} meta time < ${deadline} counter drop`);
  }
  const transaction = (replace ? clearLinuxRules : '') + [
    'table inet agent007 {', ...sets, '  chain outbound {',
    '    type filter hook output priority 0; policy accept;', ...drops,
    '  }','}','',
  ].join('\n');
  return {transaction,activeUntil};
}
