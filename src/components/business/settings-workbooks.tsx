import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, FileSpreadsheet, LockKeyhole, Plus, RefreshCw, Trash2, Upload } from "lucide-react";
import { getWorkbookPermission, type WorkbookCategory } from "@/lib/workbook-access";
import { categories, type Book } from "@/modules/workbooks/model";
import type { listBooks } from "@/modules/workbooks/library";
import { entryHref, workTarget } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { workbooksChanged } from "../original-home/workspace-updates";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { activityTime } from "./business-time";
import { RequestState } from "./InventoryRequest";
import { ListPages, ListSearch } from "./ListTools";
import { LibraryDialog, type LibraryAction } from "./workbooks/LibraryDialog";
import "./workbooks/workbooks.css";

const WorkbookEditor = dynamic(() => import("./workbooks/WorkbookEditor").then(module => module.WorkbookEditor), {
  loading: () => <div className="work-empty" role="status">正在打开工作簿…</div>,
});
const groups: WorkbookCategory[] = ["daily", "after-sales"];
const bookHref = (book: Book) => entryHref("workbook", { workbook: book.id, category: book.category });

function Library({ category, allowed }: { category: WorkbookCategory; allowed: WorkbookCategory[] }) {
  const router = useRouter();
  const { params, page } = usePageRoute();
  const { user } = useSession();
  const { state } = useWorkPages();
  const admin = user?.role === "admin";
  const recycle = admin && params.get("deleted") === "1";
  const query = { category, q: params.get("q") || "", deleted: recycle ? "1" : "", page: params.get("page") || "" };
  const { data, error, retry } = useWorkspaceData<ReturnType<typeof listBooks>>("/api/workbooks?" + new URLSearchParams(query));
  const [dialog, setDialog] = useState<LibraryAction>();
  const [notice, setNotice] = useState<{ message: string; book?: Book }>();
  const edit = data?.permissions.access === "edit" && getWorkbookPermission(user!, category).access === "edit";
  usePageChanges(!!dialog);
  function change(values: Record<string, string>) {
    setNotice(undefined);
    window.history.replaceState(null, "", entryHref("workbook", { ...query, page: "", ...values }));
  }
  function complete(book: Book, warnings: string[]) {
    const action = dialog!.action;
    setDialog(undefined);
    workbooksChanged();
    if (action === "create" && workTarget(window.location.pathname + window.location.search)?.id === page.id) {
      router.push(bookHref(book), { scroll: false });
      return;
    }
    const outcome = { create: "已创建", import: "已导入", rename: "已重命名", recycle: "已移入回收站", restore: "已恢复" };
    setNotice({ message: [outcome[action] + "「" + book.name + "」", ...warnings].join(" · "), book: book.deletedAt ? undefined : book });
  }
  return <>
    <div className="work-toolbar settings-library">
      <nav className="work-tabs" aria-label="工作簿分类">
        {allowed.map(key => <Link key={key} href={entryHref("workbook", { category: key, deleted: query.deleted })}
          aria-current={key === category ? "page" : undefined}>{categories[key]}</Link>)}
      </nav>
      <ListSearch value={query.q} change={q => change({ q })} placeholder="搜索工作簿名称" />
      {edit && !recycle && <>
        <button className="work-tool" type="button" onClick={() => setDialog({ action: "import" })}><Upload size={16} />导入 Excel</button>
        <button className="button button-primary work-action" type="button" onClick={() => setDialog({ action: "create" })}><Plus size={16} />新建文档</button>
      </>}
    </div>
    {notice && <p className="settings-notice book-notice" role="status">{notice.message}
      {notice.book && <IntentLink href={bookHref(notice.book)}>打开工作簿</IntentLink>}</p>}
    {recycle && <h2 className="book-bin">回收站 · {categories[category]}</h2>}
    {!data ? <div className="work-empty"><RequestState error={error} message="正在读取工作簿…" retry={retry} /></div> : <>
      <ul className="settings-list settings-books">{data.items.map(book => {
        const dirty = state.pages.some(tab => tab.id === "book:" + book.id && tab.dirty);
        return <li key={book.id}>
          <FileSpreadsheet size={23} aria-hidden />
          <div className="book-info">
            <strong>{recycle ? book.name : <IntentLink href={bookHref(book)}>{book.name}</IntentLink>}</strong>
            <small>版本 {book.version}　{book.updatedByName}　{activityTime(book.updatedAt)}</small>
          </div>
          <div className="desk-actions">
            {!recycle && <span className="desk-note">{(book.lock || !edit) && <LockKeyhole size={14} />}
              {book.lock ? book.lock.editorName + " 正在整表编辑" : dirty ? "未保存" : edit ? "可编辑" : "只读"}</span>}
            {!recycle && edit && !book.lock && <button type="button" className="work-tool" aria-label={"重命名 " + book.name}
              onClick={() => setDialog({ action: "rename", book })}>重命名</button>}
            {admin && (recycle ? <button type="button" className="desk-secondary" onClick={() => setDialog({ action: "restore", book })}>恢复</button>
              : <button type="button" className="work-tool" aria-label={"将" + book.name + "移入回收站"}
                disabled={dirty || !!book.lock} title={dirty ? "请先处理尚未保存的修改" : "移入回收站"}
                onClick={() => setDialog({ action: "recycle", book })}><Trash2 size={16} /></button>)}
          </div>
        </li>;
      })}</ul>
      {!data.items.length && <p className="work-empty" role="status">
        {query.q ? "没有匹配的工作簿" : recycle ? "回收站为空" : categories[category] + "暂无工作簿"}
        {query.q && <button type="button" onClick={() => change({ q: "" })}>清空筛选</button>}
      </p>}
      <div className="settings-bar work-count">
        <div className="desk-actions">
          <button type="button" className="work-tool" onClick={retry}><RefreshCw size={15} />刷新</button>
          {admin && <button type="button" className="work-tool" onClick={() => change({ q: "", deleted: recycle ? "" : "1" })}>
            {recycle ? <><ArrowLeft size={15} />返回工作簿</> : <><Trash2 size={15} />回收站</>}
          </button>}
        </div>
        <ListPages data={data.pagination} turn={value => change({ page: String(value) })} />
      </div>
    </>}
    {dialog && <LibraryDialog category={category} dialog={dialog} cancel={() => setDialog(undefined)}
      refresh={() => { setDialog(undefined); retry(); }} saved={complete} />}
  </>;
}

export function Workbooks() {
  const { params } = usePageRoute();
  const { user } = useSession();
  const id = params.get("workbook");
  const allowed = groups.filter(group => user && getWorkbookPermission(user, group).access !== "none");
  const category = allowed.find(key => params.get("category") === key) ?? allowed[0];
  if (!category) return <p className="work-empty" role="status">当前账号没有可访问的工作簿分类</p>;
  return id ? <WorkbookEditor key={id} id={id} /> : <Library key={category} category={category} allowed={allowed} />;
}
