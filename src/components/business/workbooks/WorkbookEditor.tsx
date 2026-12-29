import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Check, Download, FileDown, History, LockKeyhole, RefreshCw, Save } from "lucide-react";
import { getWorkbookPermission } from "@/lib/workbook-access";
import { address, categories, type BookDetail, type Lease } from "@/modules/workbooks/model";
import { entryHref } from "../../original-home/home-entries";
import { useSession } from "../../original-home/SessionProvider";
import { usePageChanges, useWorkPages } from "../../original-home/WorkPages";
import { useWorkspaceData } from "../../original-home/use-workspace-data";
import { RequestState } from "../InventoryRequest";
import { ActionDialog } from "../WorkControls";
import { bookPath, downloadBook, explain } from "./client";
import { CollaborativeGrid } from "./CollaborativeGrid";
import { HistoryDialog } from "./HistoryDialog";
import { useLiveBook } from "./use-live-book";
import { useWholeBook } from "./use-whole-book";

const SheetEngine = dynamic(() => import("./SheetEngine"), { ssr: false, loading: () =>
  <div className="work-empty book-engine" role="status">正在加载整表编辑器…</div> });

export function WorkbookEditor({ id }: { id: string }) {
  const { data, retry, error } = useWorkspaceData<BookDetail>(bookPath(id));
  if (!data) return <div className="work-empty">
    <RequestState message="正在打开工作簿…" retry={retry} error={error} />
    {error && <Link className="work-tool" href="/data">返回工作簿</Link>}
  </div>;
  return <Editor initial={data} />;
}

function Editor({ initial }: { initial: BookDetail }) {
  const { user } = useSession();
  const { state } = useWorkPages();
  const [lease, setLease] = useState<Lease>();
  const { book, input, locks, offline, stale, update, retry, blocked } = useLiveBook(initial, !!lease);
  const whole = useWholeBook(book, lease, setLease, update, retry);
  const [dialog, setDialog] = useState<"history" | "discard">();
  const [message, setMessage] = useState("");
  const [downloading, setDownloading] = useState(false);
  const rights = getWorkbookPermission(user!, book.category);
  const canEdit = rights.access === "edit" && book.permissions.access === "edit";
  const canDownload = rights.canDownload && book.permissions.canDownload;
  const dirty = !!input.draft || whole.dirty || whole.pending;
  usePageChanges(dirty || !!dialog);
  const back = state.pages.find(page => page.id === "workbook")?.href ?? entryHref("workbook", { category: book.category });
  const returnLink = <Link href={back} className="work-tool" scroll={false}><ArrowLeft size={16} />返回工作簿</Link>;
  if (blocked || rights.access === "none") return <div className="work-empty" role="alert">
    <p>{offline || "该工作簿已不可访问"}</p><button className="desk-secondary" onClick={retry}>重新读取</button>{returnLink}
  </div>;
  const locked = !lease && !!book.lock;
  const readonly = !canEdit || locked || stale || whole.busy;
  const collaborators = locks.filter(lock => !lock.mine);
  const saving = whole.busy || input.saving;
  const canAcquire = canEdit && !locked && !dirty && !saving && !stale;
  const status = saving ? "处理中…" : whole.lost ? "编辑权失效" : locked ? book.lock!.editorName + " 正在整表编辑"
    : !canEdit ? "只读" : input.retrying || whole.pending ? "等待核对回执" : input.claiming ? "正在取得编辑权…"
    : dirty ? "待保存" : offline ? "连接中断" : lease ? "整表编辑" : "已同步";

  async function download(original: boolean) {
    setMessage("");
    setDownloading(true);
    try {
      const source = original ? "original" : lease && whole.dirty ? await whole.currentSnapshot() : "export";
      setMessage((await downloadBook(book, source)).join(" · "));
    } catch (reason) { setMessage(explain(reason)); }
    finally { setDownloading(false); }
  }

  return <div className="book-editor">
    <div className="work-toolbar settings-bar book-tools">
      {returnLink}
      <div className="desk-actions">
        <button type="button" className="work-tool" disabled={saving} onClick={() => setDialog("history")}><History size={16} />历史版本</button>
        {canDownload && <>
          {book.originalFileName && <button type="button" className="work-tool" disabled={downloading} onClick={() => download(true)}>
            <FileDown size={16} />下载原件</button>}
          <button type="button" className="work-tool" disabled={downloading || !!input.draft || saving} onClick={() => download(false)}>
            <Download size={16} />{downloading ? "导出中…" : lease && dirty ? "下载未保存副本" : "下载副本"}</button>
        </>}
        {lease ? <>
          <button type="button" className="work-tool" disabled={saving} onClick={() => dirty ? setDialog("discard") : void whole.release()}>释放编辑权</button>
          {whole.lost && <button className="desk-secondary" disabled={saving || !canEdit} onClick={whole.acquire}>重新获取编辑权</button>}
          <button className="button button-primary work-action" disabled={saving || !whole.ready || !canEdit || whole.lost && !whole.pending || !dirty}
            onClick={whole.save}><Save size={16} />{whole.pending ? "重试原请求" : "保存工作簿"}</button>
        </> : canEdit && <>
          <button type="button" className="desk-secondary" disabled={!canAcquire} onClick={whole.acquire}>整表操作</button>
          {input.draft && <button type="button" className="button button-primary work-action" onClick={() => void input.save()}
            disabled={saving || readonly || !!input.issue?.other || input.issue?.structure}>
            <Check size={16} />{input.retrying ? "重试原请求" : "保存"}</button>}
        </>}
      </div>
    </div>
    <div className="settings-sheet-title settings-bar">
      <h2>{book.name}</h2>
      <span className="book-status" role="status" data-warn={dirty || !!offline || whole.lost}>
        {categories[book.category]}　版本 {book.version}　{(locked || !canEdit) && <LockKeyhole size={14} />}{status}
      </span>
    </div>
    {message && <p role="status" className="settings-notice">{message}</p>}
    {(offline || stale || whole.issue || !canEdit && dirty) && <div className="book-warning" role="alert">
      <span>{whole.issue || (stale ? "工作表结构已变化，请保留输入后重新读取" : offline || "编辑权限已调整，暂不能保存")}</span>
      {!lease && <button className="work-tool" disabled={!!input.draft && stale} onClick={retry}><RefreshCw size={14} />重新读取</button>}
    </div>}
    {lease ? <div className="book-rich" inert={whole.busy || whole.pending || whole.lost || !canEdit}>
      <SheetEngine key={book.version} initial={book.snapshot} changed={whole.changed} ready={whole.mounted} failed={whole.failed} />
    </div> : <>
      <CollaborativeGrid snapshot={book.snapshot} readonly={readonly} input={input} locks={locks} />
      {!!collaborators.length && <p className="book-presence">{collaborators.slice(0, 4).map(lock =>
        lock.editorName + " · " + (book.snapshot.sheets[lock.sheetId]?.name || "") + " " + address(lock)).join("　")}
        {collaborators.length > 4 && " 等 " + collaborators.length + " 处正在填写"}</p>}
    </>}
    {dialog === "history" && <HistoryDialog book={book} close={() => setDialog(undefined)} lease={lease} canDownload={canDownload}
      allowRestore={canAcquire && !whole.lost} acquire={() => { setDialog(undefined); void whole.acquire(); }}
      restored={value => { setDialog(undefined); update(value); }} />}
    {dialog === "discard" && <ActionDialog title="放弃未保存的整表修改？" onClose={() => setDialog(undefined)} footer={<>
      <button type="button" className="desk-secondary" onClick={() => setDialog(undefined)}>继续编辑</button>
      <button type="button" className="work-discard" onClick={() => { setDialog(undefined); void whole.release(); }}>放弃并释放</button>
    </>}><p>「{book.name}」将回到服务器已保存的版本。</p></ActionDialog>}
  </div>;
}
