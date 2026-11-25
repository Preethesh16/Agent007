export type NativeState = 'active' | 'ready' | 'degraded' | 'paused';
export type DesktopNativeState = NativeState | 'unconfigured' | 'unavailable';

export const nativeStatusLabels: Record<DesktopNativeState,string> = {
  active:'OS filter recently reported active endpoint rules.',
  ready:'OS filter is running with no active endpoint rules.',
  degraded:'OS filter reported a problem.',
  paused:'OS filter was paused.',
  unavailable:'No current OS filter status.',
  unconfigured:'OS filter status is managed separately.',
};
