import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Download, FileSpreadsheet, History, LockKeyhole, Plus, Trash2, Upload } from "lucide-react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { ActionReview, Preview } from "./settings-actions";

const categories = { daily: "每日工单", "after-sales": "售后工单" };
const contents = {
  daily: [
    ["入库日期", "设备编号", "品牌型号", "经办人", "工作内容"],
    ["2026-12-26", "SC-1028", "MacBook Pro 14", "陈晓", "核对入库标签"],
    ["2026-12-25", "SC-1125", "ThinkPad X1 Carbon", "许晴", "调拨签收"],
    ["2026-12-24", "SC-1236", "iPhone 16 Pro", "陈晓", "补录设备信息"],
    ["2026-12-22", "SC-1251", "iPad Air 11", "许晴", "归还验机"],
  ],
  "after-sales": [
    ["售后单号", "原机 SN", "处理方式", "跟进人", "进度"],
    ["SH-0328", "MB13BK1204", "维修", "李宁", "已签收，待维修"],
    ["SH-0327", "IP15WH1203", "换货", "陈晓", "原机待检查"],
  ],
};

type Book = {
  id: string; name: string; category: keyof typeof categories; version: number;
  author: string; time: string; lock?: string; readOnly?: boolean; deleted?: boolean;
};

const books: Book[] = [
  { id: "daily-26", name: "每日工单 · 12 月", category: "daily", version: 26, author: "陈晓", time: "2026-12-26 14:22:08" },
  { id: "daily-25", name: "仓库交接记录", category: "daily", version: 18, author: "许晴", time: "2026-12-25 17:02:16", lock: "许晴" },
  { id: "daily-24", name: "年末设备核对表", category: "daily", version: 32, author: "陈晓", time: "2026-12-26 16:54:56", readOnly: true },
  { id: "archived", name: "每日工单 · 草稿", category: "daily", version: 2, author: "陈晓", time: "2026-12-16 08:32:01", deleted: true },
  { id: "service-12", name: "售后工单 · 12 月", category: "after-sales", version: 12, author: "李宁", time: "2026-12-26 11:09:27", lock: "李宁" },
  { id: "service-11", name: "售后跟进记录", category: "after-sales", version: 7, author: "陈晓", time: "2026-12-24 09:18:11" },
];

function accessText(book: Book) {
  if (book.lock) return `${book.lock} 正在整表编辑 · 只读`;
  return book.readOnly ? "只读" : "可编辑";
}

function Sheet({ book }: { book: Book }) {
  const [action, setAction] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [whole, setWhole] = useState(false);
  const readOnly = !!book.lock || book.readOnly;
  const rows = contents[book.category];
  const back = entryHref("workbook", { category: book.category });
  const close = () => setAction("");
  const changes = Object.entries(draft);
  return <>
    <div className="work-toolbar settings-bar">
      <Link href={back} className="work-tool" onNavigate={event => {
        if (!changes.length) return;
        event.preventDefault();
        setAction("放弃本页修改？");
      }}><ArrowLeft size={16} />返回工作簿</Link>
      <div className="desk-actions">
        <button type="button" className="work-tool" onClick={() => setAction("历史版本")}><History size={16} />历史版本</button>
        <button type="button" className="work-tool" onClick={() => setAction("下载副本")}><Download size={16} />下载副本</button>
        {!readOnly && <button type="button" className="desk-secondary" aria-pressed={whole} onClick={() => setWhole(!whole)}>
          {whole ? "释放编辑权" : "整表操作"}
        </button>}
      </div>
    </div>
    <div className="settings-sheet-title settings-bar">
      <h2>{book.name}</h2><span className="desk-note">版本 {book.version}　{whole ? "整表编辑预览" : accessText(book)}</span>
    </div>
    <div className="settings-grid" tabIndex={0} role="region" aria-label="工作表">
      <table>
        <thead><tr><th aria-label="行号" />{["A", "B", "C", "D", "E"].map(letter => <th key={letter} scope="col">{letter}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>
          <th scope="row">{index + 1}</th>
          {row.map((cell, column) => {
            const address = `${String.fromCharCode(65 + column)}${index + 1}`;
            return <td key={address}><input aria-label={address} value={draft[address] ?? cell} readOnly={readOnly}
              onChange={event => {
                const next = { ...draft, [address]: event.target.value };
                if (next[address] === cell) delete next[address];
                setDraft(next);
              }} /></td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="settings-bar work-toolbar">
      <span className="desk-note" role="status">{readOnly ? "当前工作簿仅供查看" : `本页修改 ${changes.length} 个单元格`}</span>
      {!!changes.length && <div className="desk-actions">
        <button type="button" className="work-tool" onClick={() => setDraft({})}>撤销修改</button>
        <button type="button" className="button button-primary work-action" onClick={() => setAction("核对修改")}>核对修改</button>
      </div>}
    </div>
    {action === "放弃本页修改？" ? <ActionDialog title={action} onClose={close} footer={<>
      <button type="button" className="desk-secondary" onClick={close}>继续编辑</button>
      <Link className="button button-primary work-action" href={back}>放弃并返回</Link>
    </>}>
      <p>返回工作簿列表后，本页修改的 {changes.length} 个单元格将恢复为演示数据。</p>
    </ActionDialog> : action && <Preview title={action} onClose={close}>
      <p>{book.name}　版本 {book.version}</p>
      {action === "历史版本" && <>
        <p>{book.author} 于 {book.time} 保存当前版本</p>
        <div className="settings-bar"><span>版本 {book.version - 1}　{book.author}</span>
          {!readOnly && <button type="button" className="desk-secondary" onClick={() => setAction("恢复历史版本")}>恢复</button>}
        </div>
      </>}
      {action === "恢复历史版本" && <p>将使用版本 {book.version - 1} 的内容生成新版本，保留当前历史记录。</p>}
      {action === "下载副本" && <p>Excel 工作簿（.xlsx） · {categories[book.category]}</p>}
      {action === "核对修改" && <dl className="desk-summary">{changes.map(([address, value]) => (
        <div key={address}><dt>{address}</dt><dd>{value || "清空内容"}</dd></div>
      ))}</dl>}
    </Preview>}
  </>;
}

function Library({ category }: { category: Book["category"] }) {
  const [query, setQuery] = useState("");
  const [recycle, setRecycle] = useState(false);
  const [action, setAction] = useState<{ title: string; book?: Book }>();
  const results = books.filter(item => item.category === category && !!item.deleted === recycle && item.name.includes(query.trim()));
  const close = () => setAction(undefined);
  return <>
    <div className="work-toolbar settings-library">
      <nav className="work-tabs" aria-label="工作簿分类">
        {Object.entries(categories).map(([key, label]) => <Link key={key} href={entryHref("workbook", { category: key })}
          aria-current={key === category ? "page" : undefined}>{label}</Link>)}
      </nav>
      <ListSearch value={query} change={setQuery} placeholder="搜索工作簿名称" />
      {!recycle && <>
        <button className="work-tool" type="button" onClick={() => setAction({ title: "导入 Excel" })}><Upload size={16} />导入 Excel</button>
        <button className="button button-primary work-action" type="button" onClick={() => setAction({ title: "新建工作簿" })}><Plus size={16} />新建文档</button>
      </>}
    </div>
    <ul className="settings-list settings-books">{results.map(book => (
      <li key={book.id}>
        <FileSpreadsheet size={23} aria-hidden="true" />
        <div>
          <strong>{recycle ? book.name : <IntentLink href={entryHref("workbook", { workbook: book.id })}>{book.name}</IntentLink>}</strong>
          <small>版本 {book.version}　{book.author}　{book.time}</small>
        </div>
        <div className="desk-actions">
          {!recycle && <span className="desk-note">{(book.lock || book.readOnly) && <LockKeyhole size={14} />}{accessText(book)}</span>}
          {!recycle && !book.readOnly && !book.lock && <button type="button" className="work-tool" onClick={() => setAction({ title: "重命名工作簿", book })}>重命名</button>}
          {recycle ? <button type="button" className="desk-secondary" onClick={() => setAction({ title: "恢复工作簿", book })}>恢复</button>
            : <button type="button" className="work-tool" aria-label={`将${book.name}移入回收站`} onClick={() => setAction({ title: "移入回收站", book })}>
              <Trash2 size={16} />
            </button>}
        </div>
      </li>
    ))}</ul>
    {!results.length && <p className="work-empty" role="status">{query ? "没有匹配的工作簿" : "回收站为空"}
      {query && <button type="button" onClick={() => setQuery("")}>清空筛选</button>}
    </p>}
    <div className="settings-bar work-count">
      <span>{recycle ? "已移入回收站" : categories[category]}　{results.length} 份</span>
      <button type="button" className="work-tool" onClick={() => { setQuery(""); setRecycle(!recycle); }}>
        {recycle ? <><ArrowLeft size={15} />返回工作簿</> : <><Trash2 size={15} />回收站</>}
      </button>
    </div>
    {action && (action.title === "移入回收站" || action.title === "恢复工作簿" ? <Preview title={action.title} onClose={close}>
      <p>{action.book?.name}　版本 {action.book?.version}</p><p>文档与历史版本将一并保留。</p>
    </Preview> : <ActionReview title={action.title} onClose={close}>
      <label className="desk-wide">分类<input name="分类" readOnly value={categories[category]} /></label>
      {action.title === "导入 Excel" ? <label className="desk-wide">示例文件
        <Choice label="示例文件" name="示例文件" options={[`${categories[category]}.xlsx`, "设备交接记录.xlsx"]} defaultValue={`${categories[category]}.xlsx`} />
      </label> : <label className="desk-wide">文档名称<input name="文档名称" placeholder="填写工作簿名称" defaultValue={action.book?.name} /></label>}
    </ActionReview>)}
  </>;
}

export function Workbooks() {
  const params = useSearchParams();
  const id = params.get("workbook");
  const category = params.get("category") === "after-sales" ? "after-sales" : "daily";
  if (id === null) return <Library key={category} category={category} />;
  const book = books.find(item => item.id === id && !item.deleted);
  if (book) return <Sheet key={id} book={book} />;
  return <div className="work-empty" role="status">未找到对应工作簿　<Link href={entryHref("workbook", { category })}>返回工作簿</Link></div>;
}
