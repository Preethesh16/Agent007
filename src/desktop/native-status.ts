import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

type Platform = 'linux' | 'win32';
import type { DesktopNativeState, NativeState } from './native-status-labels';
export type { NativeState } from './native-status-labels';
const maxAge = 25_000;

export function nativeStatusPath() {
  const path = process.env.AGENT007_NATIVE_STATUS_FILE;
  return path && isAbsolute(path) ? path : undefined;
}

export async function publishNativeStatus(
  path: string | undefined, platform: Platform, state: NativeState, activeUntil?: number,
) {
  if (!path) return;
  const now = Date.now();
  const validUntil = Math.min(now + maxAge, activeUntil ?? Infinity);
  if (state === 'active' && (activeUntil === undefined || validUntil <= now)) state = 'ready';
  const pending = path + '.' + randomUUID();
  try {
    await writeFile(pending, JSON.stringify({
      schema: 1, platform, state, reportedAt: now, validUntil: state === 'active' ? validUntil : now + maxAge,
    }), { mode: 0o644, flag: 'wx' });
    for(let attempt=0;;attempt++) {
      try {await rename(pending,path);break;}
      catch(error) {
        if(process.platform!=='win32'||attempt===4||!['EPERM','EACCES','EBUSY'].includes((error as NodeJS.ErrnoException).code??'')) throw error;
        // Windows indexers/antivirus can briefly hold the destination without delete sharing.
        await delay(25*2**attempt);
      }
    }
  } finally {
    await rm(pending, { force: true });
  }
}

export async function readNativeStatus(path: string | undefined, platform: string): Promise<DesktopNativeState> {
  if (!path || (platform!=='linux' && platform!=='win32')) return 'unconfigured';
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.size > 1024) return 'unavailable';
    const raw = await readFile(path, 'utf8');
    if (Buffer.byteLength(raw) > 1024) return 'unavailable';
    const s = JSON.parse(raw);
    const now = Date.now();
    if (s?.schema !== 1 || s.platform !== platform || !['active','ready','degraded','paused'].includes(s.state)
      || !Number.isSafeInteger(s.reportedAt) || !Number.isSafeInteger(s.validUntil)
      || s.reportedAt > now || s.validUntil <= now || s.validUntil > s.reportedAt + maxAge) return 'unavailable';
    return s.state;
  } catch {
    return 'unavailable';
  }
}

