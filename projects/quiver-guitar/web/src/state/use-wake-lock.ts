import { useEffect } from 'react';

/** Keeps the screen on, where the browser allows it. */
export function useWakeLock(on: boolean): void {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let live = true;
    navigator.wakeLock
      .request('screen')
      .then((l) => (live ? (lock = l) : void l.release()))
      .catch(() => undefined);
    return () => {
      live = false;
      void lock?.release();
    };
  }, [on]);
}
