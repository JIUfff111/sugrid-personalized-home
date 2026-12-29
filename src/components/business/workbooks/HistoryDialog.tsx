import { useState } from "react";
import { Download, History } from "lucide-react";
import type { BookDetail, Lease, Revision } from "@/modules/workbooks/model";
import type { history } from "@/modules/workbooks/versions";
import { useSession } from "../../original-home/SessionProvider";
import { useWorkspaceData } from "../../original-home/use-workspace-data";
import { activityTime } from "../business-time";
import { RequestState } from "../InventoryRequest";
import { ListPages } from "../ListTools";
import { useOperation } from "../use-operation";
import { ActionDialog } from "../WorkControls";
import { bookPath, downloadBook, explain } from "./client";

const labels = { create: "新建", import: "导入", save: "保存", restore: "还原" };
type Props = {
  book: BookDetail; lease?: Lease; canDownload: boolean; allowRestore: boolean;
  restored: (value: BookDetail) => void; close: () => void; acquire: () => void;
};

export function HistoryDialog({ book, lease, canDownload, allowRestore, restored, close, acquire }: Props) {
  const { user } = useSession();
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<Revision>();
  const [message, setMessage] = useState("");
  const [downloading, setDownloading] = useState(0);
  const path = bookPath(book.id) + "/history";
  const { data, error, retry } = useWorkspaceData<ReturnType<typeof history>>(path + "?pageSize=20&page=" + page);
  const action = useOperation<BookDetail>();
  const admin = user?.role === "admin";
  async function copy(version: number) {
    setDownloading(version);
    setMessage("");
    try { setMessage((await downloadBook(book, version)).join(" · ")); }
    catch (reason) { setMessage(explain(reason)); }
    finally { setDownloading(0); }
  }
  async function restore() {
    if (!target || !lease) return;
    const result = await action.submit(path, "POST", { version: target.version, expectedVersion: book.version, lockToken: lease.token });
    if (result) restored(result);
  }
  return <ActionDialog title={target ? "还原历史版本" : "历史版本"} wide={!target} onClose={() => !action.busy && close()} footer={target ? <>
    {action.error && <p className="svc-error" role="alert">{action.error}</p>}
    <button className="desk-secondary" disabled={action.locked} onClick={() => { setTarget(undefined); action.clearError(); }}>返回版本记录</button>
    <button className="button button-primary work-action" disabled={action.busy || !allowRestore} onClick={restore}>
      {action.busy ? "正在还原…" : action.retrying ? "重试原请求" : "确认还原"}</button>
  </> : <>
    {admin && !lease && allowRestore && <button className="desk-secondary" onClick={acquire}>获取整表编辑权</button>}
    <button className="desk-secondary" onClick={close}>关闭</button>
  </>}>
    <div className="settings-review">
      <strong>{book.name}　当前版本 {book.version}</strong>
      {target ? <>
        <p>使用 {target.createdByName} 于 {activityTime(target.createdAt)} 保存的版本 {target.version} 生成新版本，当前记录仍可查看。</p>
        <p className="desk-note">请核对工作表内容和版本后确认。</p>
      </> : <>
        {admin && !lease && <p className="desk-note">还原前需先保存正在填写的内容，并取得整表编辑权。</p>}
        {message && <p role="status" className="stock-warning">{message}</p>}
        {!data ? <RequestState message="正在读取历史版本…" error={error} retry={retry} /> : <>
          <ul className="book-history">{data.items.map(item => <li key={item.version}>
            <div><strong>版本 {item.version}</strong>　{labels[item.reason]}{item.restoredFromVersion && "自版本 " + item.restoredFromVersion}
              <small>{item.createdByName}　{activityTime(item.createdAt)}</small></div>
            {canDownload && <button className="work-tool" aria-label={"下载版本 " + item.version} disabled={!!downloading}
              onClick={() => copy(item.version)}><Download size={15} />{item.version === downloading ? "正在导出…" : "下载"}</button>}
            {item.version === book.version ? <span className="desk-note">当前</span> : admin && lease && allowRestore && item.version < book.version &&
              <button className="work-tool" aria-label={"还原版本 " + item.version} onClick={() => setTarget(item)}><History size={15} />还原</button>}
          </li>)}</ul>
          <ListPages data={data.pagination} turn={setPage} />
        </>}
      </>}
    </div>
  </ActionDialog>;
}
