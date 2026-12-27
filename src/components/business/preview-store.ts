import { useSyncExternalStore } from "react";

// The client router shares these snapshots within one tab. A full reload restores the samples.
export function previewStore<T>(initial: T) {
  let current = initial;
  const listeners = new Set<() => void>();
  const read = () => current;
  function subscribe(notify: () => void) {
    listeners.add(notify);
    return () => { listeners.delete(notify); };
  }
  function publish(value: T) {
    current = value;
    listeners.forEach(notify => notify());
  }
  function useSnapshot() {
    return useSyncExternalStore(subscribe, read, () => initial);
  }
  return { read, publish, useSnapshot };
}
