import { isIP } from 'node:net';
import { activeRules, type Policy } from './policy';

export const tableName = 'agent007';
export const clearLinuxRules = 'delete table inet agent007\n';

export function linuxRules(policy: Policy, now: number, replace = false): string {
  const groups: {family: 4|6; targets: Map<string,number>}[] = [
    {family:4, targets:new Map()}, {family:6, targets:new Map()},
  ];
  for (const rule of activeRules(policy,'ip',now)) {
    const family = isIP(rule.target);
    const group = groups.find(group=>group.family===family);
    if (!group || rule.target.includes('%')) throw new Error('Policy contains an invalid native endpoint.');
    const lease=Math.min(rule.expiresAt-now,policy.expiresAt-now,45_000);
    group.targets.set(rule.target,Math.max(lease,group.targets.get(rule.target)??0));
  }
  const sets = groups.map(({family,targets})=>{
    const values = [...targets].map(([ip,ms])=>`${ip} timeout ${ms}ms`).join(', ');
    return `  set drop_v${family} { type ipv${family}_addr; flags timeout;${values?` elements = { ${values} };`:''} }`;
  });
  return (replace ? clearLinuxRules : '') + [
    'table inet agent007 {', ...sets, '  chain outbound {',
    '    type filter hook output priority 0; policy accept;',
    '    ip daddr @drop_v4 counter drop', '    ip6 daddr @drop_v6 counter drop',
    '  }','}','',
  ].join('\n');
}
