import { useEffect, useRef, useState } from "react";
import { RequestError } from "@/lib/workspace-api";
import { cellAt, type BookDetail, type Cell, type Change, type Claim, type Location } from "@/modules/workbooks/model";
import { useWorkPages } from "../../original-home/WorkPages";
import { requestId } from "../inventory-operations";
import { bookPath, explain, uncertain, writeBook } from "./client";
import { displayCell, enteredValue, equalPoint } from "./grid-model";

type Edit = {
  point: Location; before: Cell; text: string; version: number;
  claim?: Promise<Claim | undefined>; lock?: Claim; pending?: object;
};

type Issue = { message: string; other?: { cell: Cell; version: number }; structure?: boolean };

export function useCellDraft(book: BookDetail, pageId: string, saved: (change: Change) => void) {
  const { onDiscard } = useWorkPages();
  const workId = "book:" + book.id;
  const path = bookPath(book.id) + "/collaboration";
  const [draft, setDraft] = useState<{ point: Location; text: string }>();
  const active = useRef<Edit | undefined>(undefined);
  const sending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [issue, setIssue] = useState<Issue>();

  function release(edit: Edit) {
    if (!edit.lock) return;
    void writeBook(path, { action: "release", ...edit.point, pageId, lockToken: edit.lock.lockToken }, "POST", true).catch(() => undefined);
  }

  function clear() {
    onDiscard(workId);
    active.current = undefined;
    setDraft(undefined);
    setIssue(undefined);
    setRetrying(false);
    setClaiming(false);
  }

  function report(reason: unknown) {
    const data = reason instanceof RequestError ? reason.details as { kind?: string; cell: Cell; baseVersion: number } | undefined : undefined;
    setIssue({ message: explain(reason), structure: data?.kind === "structure",
      other: data?.kind === "cell_changed" ? { cell: data.cell, version: data.baseVersion } : undefined });
  }

  function claim(edit: Edit) {
    setClaiming(true);
    setIssue(undefined);
    const task = writeBook<Claim>(path, { ...edit.point, action: "claim", pageId, baseVersion: edit.version }).then(lock => {
      edit.lock = lock;
      if (active.current !== edit) { release(edit); return; }
      return lock;
    }).catch(reason => {
      if (active.current === edit) report(reason);
      return undefined;
    }).finally(() => {
      if (active.current === edit) { edit.claim = undefined; setClaiming(false); }
    });
    edit.claim = task;
    return task;
  }

  function change(point: Location, text: string) {
    if (sending.current || active.current?.pending) return;
    if (active.current && !equalPoint(point, active.current.point)) return;
    if (!active.current) {
      const edit: Edit = { point, text, version: book.version, before: cellAt(book.snapshot, point) };
      active.current = edit;
      onDiscard(workId, () => {
        if (active.current === edit) { active.current = undefined; release(edit); }
      });
      void claim(edit);
    } else active.current.text = text;
    setDraft({ point, text });
  }

  async function save(overwrite = false) {
    const edit = active.current;
    if (!edit) return true;
    if (sending.current || issue?.structure || (issue?.other && !overwrite)) return false;
    if (!edit.pending && edit.text === displayCell(edit.before)) {
      release(edit);
      clear();
      return true;
    }
    if (overwrite && issue?.other) {
      edit.version = issue.other.version;
      edit.before = issue.other.cell;
      edit.lock = undefined;
    }
    sending.current = true;
    setSaving(true);
    setIssue(undefined);
    try {
      if (!edit.pending) {
        // A suspended work page stops renewing its lease. Reclaim against the
        // original version so that edits made while we were away still conflict.
        if (edit.lock && Date.parse(edit.lock.expiresAt) <= Date.now() + 2_000) edit.lock = undefined;
        const lock = edit.lock ?? await (edit.claim ?? claim(edit));
        if (!lock || active.current !== edit) return false;
        edit.pending = { action: "commit", ...edit.point, pageId, operationId: requestId(),
          lockToken: lock.lockToken, baseVersion: lock.baseVersion, value: enteredValue(edit.text, lock.cell) };
      }
      const result = await writeBook<{ change: Change }>(path, edit.pending);
      clear();
      saved(result.change);
      return true;
    } catch (reason) {
      if (uncertain(reason)) {
        setRetrying(true);
        setIssue({ message: "尚未收到保存结果，请重试原请求" });
      } else {
        release(edit);
        edit.lock = undefined;
        edit.pending = undefined;
        setRetrying(false);
        report(reason);
      }
      return false;
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }

  const editing = !!draft;
  useEffect(() => {
    if (!editing) return;
    const renew = () => {
      const edit = active.current;
      if (!edit?.lock || edit.pending || sending.current) return;
      const { lockToken } = edit.lock;
      void writeBook<{ expiresAt: string }>(path, { action: "renew", ...edit.point, pageId, lockToken }).then(({ expiresAt }) => {
        if (edit.lock?.lockToken === lockToken) edit.lock.expiresAt = expiresAt;
      }).catch(reason => {
        if (active.current !== edit || edit.pending || edit.lock?.lockToken !== lockToken) return;
        if (!uncertain(reason)) edit.lock = undefined;
        if (reason instanceof RequestError && (reason.details as { kind?: string })?.kind === "lease_lost") return;
        setIssue({ message: explain(reason) });
      });
    };
    const timer = window.setInterval(renew, 10_000);
    window.addEventListener("focus", renew);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", renew); };
  }, [editing, pageId, path]);

  function discard() {
    if (sending.current) return;
    if (active.current) release(active.current);
    clear();
  }
  return { draft, change, saving, claiming, retrying, issue, save, discard };
}
