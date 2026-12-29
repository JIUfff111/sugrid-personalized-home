import { useCallback, useEffect, useRef, useState } from "react";
import { RequestError } from "@/lib/workspace-api";
import type { BookDetail, Lease, Snapshot } from "@/modules/workbooks/model";
import { useWorkPages } from "../../original-home/WorkPages";
import { workbooksChanged } from "../../original-home/workspace-updates";
import { requestId } from "../inventory-operations";
import { bookPath, explain, uncertain, writeBook } from "./client";
import type { Capture } from "./SheetEngine";

type Save = { operationId: string; lockToken: string; version: number; snapshot: Snapshot };

export function useWholeBook(book: BookDetail, lease: Lease | undefined, setLease: (value?: Lease) => void,
  updated: (value: BookDetail) => void, disconnected: () => void) {
  const [issue, setIssue] = useState("");
  const [dirty, setDirty] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  const [pending, setPending] = useState<Save>();
  const capture = useRef<Capture | undefined>(undefined);
  const working = useRef(false);
  const { onDiscard } = useWorkPages();
  const path = bookPath(book.id);
  const pageId = "book:" + book.id;
  const lock = path + "/lock";
  const changed = useCallback(() => setDirty(true), []);
  const failed = useCallback(() => setIssue("整表编辑器加载失败，请释放编辑权后重新打开"), []);
  const mounted = useCallback((read?: Capture) => { capture.current = read; setReady(!!read); }, []);

  useEffect(() => {
    if (!lease || lost) return;
    let active = true;
    let renewing = false;
    const renew = async () => {
      if (renewing || working.current) return;
      renewing = true;
      try {
        await writeBook(lock, { lockToken: lease.token });
      } catch (reason) {
        if (!active) return;
        if (reason instanceof RequestError && [401, 403, 404].includes(reason.status)) window.dispatchEvent(new Event("account-updated"));
        setLost(true);
        setIssue(explain(reason) + "。页面已保留当前编辑内容");
      } finally { renewing = false; }
    };
    const timer = window.setInterval(renew, 20_000);
    window.addEventListener("focus", renew);
    if (Date.parse(lease.expiresAt) - Date.now() < 25_000) void renew();
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", renew);
    };
  }, [lease, lock, lost]);

  function register(value: Lease) {
    setLease(value);
    setLost(false);
    onDiscard(pageId, () => {
      void writeBook(lock, { lockToken: value.token }, "DELETE", true).then(workbooksChanged).catch(() => undefined);
    });
    workbooksChanged();
  }

  async function run(task: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setIssue("");
    try { await task(); }
    catch (reason) {
      setIssue(explain(reason));
      if (reason instanceof RequestError && reason.status === 409) {
        if (lease) setLost(true);
        else disconnected();
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const acquire = () => run(async () => {
    const expectedVersion = book.version;
    if (lease) {
      try {
        register(await writeBook<Lease>(lock, { expectedVersion, lockToken: lease.token }));
        return;
      } catch (reason) {
        if (!(reason instanceof RequestError) || (reason.details as { kind?: string })?.kind !== "lease_lost") throw reason;
      }
    }
    register(await writeBook<Lease>(lock, { expectedVersion }));
  });

  const release = () => run(async () => {
    if (!lease) return;
    try { await writeBook(lock, { lockToken: lease.token }, "DELETE"); }
    catch (reason) {
      if (!(reason instanceof RequestError && [403, 404].includes(reason.status))) throw reason;
    }
    onDiscard(pageId);
    setLease(undefined);
    setLost(false);
    setDirty(false);
    setPending(undefined);
    workbooksChanged();
  });

  async function currentSnapshot() {
    if (pending) return pending.snapshot;
    if (!capture.current) throw new Error("请等整表编辑器加载完成");
    return capture.current();
  }

  const save = () => run(async () => {
    if (!lease) return;
    const request = pending ?? { operationId: requestId(), lockToken: lease.token, version: book.version, snapshot: await currentSnapshot() };
    try {
      const result = await writeBook<BookDetail>(path, request, "PUT");
      setDirty(false);
      setPending(undefined);
      updated(result);
    } catch (reason) {
      if (uncertain(reason)) {
        setPending(request);
        throw new Error("未收到保存结果，请重试原请求核对版本");
      }
      setPending(undefined);
      throw reason;
    }
  });

  return { acquire, release, save, issue, pending: !!pending, dirty, ready, busy, lost, currentSnapshot, mounted, failed, changed };
}
