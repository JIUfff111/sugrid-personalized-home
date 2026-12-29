import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { requestData, RequestError } from "@/lib/workspace-api";
import type { BookDetail, CellLock, Change, Collaboration } from "@/modules/workbooks/model";
import { workbooksChanged } from "../../original-home/workspace-updates";
import { requestId } from "../inventory-operations";
import { bookPath, explain } from "./client";
import { changedSnapshot } from "./grid-model";
import { useCellDraft } from "./use-cell-draft";

export function useLiveBook(initial: BookDetail, whole: boolean) {
  const [book, setBook] = useState(initial);
  const [pageId] = useState(requestId);
  const [locks, setLocks] = useState<CellLock[]>([]);
  const [offline, setOffline] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [stale, setStale] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const path = bookPath(initial.id);
  const retry = useCallback(() => setRefresh(number => number + 1), []);
  const update = useCallback((latest: BookDetail) => {
    pending.current?.abort();
    setBook(latest);
    setStale(false);
    setOffline("");
    setBlocked(false);
    workbooksChanged();
  }, []);

  function committed(change: Change) {
    pending.current?.abort();
    // An intervening edit on another cell must also arrive. Let the delta request
    // fill any gap instead of advancing the local revision past unseen changes.
    setBook(current => change.version === current.version + 1 ? { ...current, version: change.version,
      snapshot: changedSnapshot(current.snapshot, [change]) } : current);
    workbooksChanged();
    retry();
  }
  const input = useCellDraft(book, pageId, committed);
  const editing = !!input.draft;
  const mayReload = useEffectEvent(() => !editing && !whole);
  const sync = useEffectEvent(async () => {
    if (whole || pending.current && !pending.current.signal.aborted) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    try {
      const params = new URLSearchParams({ since: String(book.version), pageId });
      const state = await requestData<Collaboration>(path + "/collaboration?" + params, { signal });
      if (controller.signal.aborted) return;
      setBlocked(false);
      setLocks(previous => JSON.stringify(previous) === JSON.stringify(state.locks) ? previous : state.locks);
      if (state.name !== book.name) workbooksChanged();
      if (state.requiresReload) {
        if (!mayReload()) { setStale(true); return; }
        const next = await requestData<BookDetail>(path, { signal });
        if (controller.signal.aborted) return;
        if (mayReload()) update(next);
        else setStale(true);
      } else {
        setBook(current => {
          if (current.version !== book.version) return current;
          if (!state.changes.length && current.name === state.name && JSON.stringify(state.exclusiveLock) === JSON.stringify(current.lock)
            && current.permissions.access === state.permissions.access && current.permissions.canDownload === state.permissions.canDownload) return current;
          return { ...current, version: state.version, name: state.name, permissions: state.permissions,
            lock: state.exclusiveLock, snapshot: changedSnapshot(current.snapshot, state.changes) };
        });
        setStale(false);
      }
      setOffline("");
    } catch (reason) {
      if (controller.signal.aborted) return;
      setOffline(explain(reason));
      if (reason instanceof RequestError && [401, 403, 404].includes(reason.status)) {
        setBlocked(true);
        window.dispatchEvent(new Event("account-updated"));
        workbooksChanged();
      }
    } finally {
      if (controller === pending.current) pending.current = null;
    }
  });

  useEffect(() => {
    if (whole) return;
    const check = () => { if (document.visibilityState === "visible") void sync(); };
    check();
    const timer = window.setInterval(check, 4_000);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      pending.current?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [whole, refresh]);

  return { book, input, locks, offline, stale, retry, update, blocked };
}
