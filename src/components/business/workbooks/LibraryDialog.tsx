import { useId, useRef, useState, type FormEvent } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { categories, limits, type Book } from "@/modules/workbooks/model";
import { RequestError } from "@/lib/workspace-api";
import { ActionDialog } from "../WorkControls";
import { requestId } from "../inventory-operations";
import { bookPath, explain, uncertain, writeBook } from "./client";

const titles = { create: "新建工作簿", import: "导入 Excel", rename: "重命名工作簿", recycle: "移入回收站", restore: "恢复工作簿" };
const buttons = { create: "创建并打开", import: "导入", rename: "确认保存", recycle: "移入回收站", restore: "确认恢复" };
export type LibraryAction = { action: "create" | "import"; book?: undefined } | { action: "rename" | "recycle" | "restore"; book: Book };

type Props = {
  category: Book["category"]; dialog: LibraryAction; cancel: () => void; refresh: () => void;
  saved: (record: Book, warnings: string[]) => void;
};

export function LibraryDialog({ category, dialog, cancel, refresh, saved }: Props) {
  const { book, action } = dialog;
  const form = useId();
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [file, setFile] = useState<File>();
  const [name, setName] = useState(book?.name ?? "");
  const [pending, setPending] = useState("");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const naming = !book || action === "rename";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (running.current || stale) return;
    if (action === "import" && (!file || !/\.xlsx$/i.test(file.name) || !file.size || file.size > limits.file)) {
      return setError("请选择 15 MB 以内的 .xlsx 文件");
    }
    if (naming && !name.trim()) return setError("请填写工作簿名称");
    const operationId = pending || requestId();
    setError("");
    running.current = true;
    setBusy(true);
    try {
      if (action === "import" && file) {
        const body = new FormData();
        body.set("category", category);
        body.set("file", file);
        body.set("name", name.trim());
        body.set("operationId", operationId);
        const result = await writeBook<{ workbook: Book; warnings: string[] }>("/api/workbooks", body);
        saved(result.workbook, result.warnings);
      } else {
        const path = book ? bookPath(book.id) + (action === "restore" ? "/restore" : "") : "/api/workbooks";
        const method = action === "recycle" ? "DELETE" : action === "rename" ? "PATCH" : "POST";
        const result = await writeBook<Book>(path, { category, name: name.trim(), expectedVersion: book?.version,
          expectedRevision: book?.updatedAt, operationId }, method);
        saved(result, []);
      }
    } catch (reason) {
      setPending(uncertain(reason) ? operationId : "");
      setError(uncertain(reason) ? "未收到处理结果，请重试原请求核对回执" : explain(reason));
      setStale(reason instanceof RequestError && [403, 404, 409].includes(reason.status));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <ActionDialog title={titles[action]} onClose={() => !busy && cancel()} footer={<>
    {error && <p role="alert" className="svc-error">{error}</p>}
    <button type="button" className="desk-secondary" disabled={busy} onClick={cancel}>取消</button>
    {stale ? <button type="button" className="button button-primary work-action" onClick={refresh}>刷新列表</button>
      : <button type="submit" form={form} disabled={busy} className="button button-primary work-action">
        {busy ? "正在处理…" : pending ? "重试原请求" : buttons[action]}</button>}
  </>}>
    <form id={form} onSubmit={submit} noValidate>
      <fieldset disabled={busy || !!pending || stale} className="desk-fields">
        <p className="desk-wide desk-note">{categories[category]}{book && " · 版本 " + book.version}</p>
        {action === "import" && <div className="desk-wide">
          <input type="file" hidden ref={input} accept=".xlsx" aria-label="导入文件" onChange={event => {
            const selected = event.target.files?.[0];
            if (!selected) return;
            setFile(selected);
            setName(selected.name.replace(/\.xlsx$/i, "").slice(0, 120));
            setError("");
          }} />
          <button type="button" className="book-file" onClick={() => input.current?.click()}>
            {file ? <FileSpreadsheet size={20} /> : <Upload size={20} />}
            <span>{file?.name ?? "选择 .xlsx 文件"}<small>{file ? "点击重新选择" : "文件大小不超过 15 MB"}</small></span>
          </button>
        </div>}
        {naming ? <label className="desk-wide">工作簿名称
          <input maxLength={120} value={name} onChange={event => { setError(""); setName(event.target.value); }} placeholder="填写工作簿名称" />
        </label> : <div className="desk-wide settings-review"><strong>{book.name}</strong>
          <p className="desk-note">{action === "restore" ? "恢复后，原有成员可按当前分类授权访问。" : "文档和历史版本会一并保留，可从回收站恢复。"}</p>
        </div>}
      </fieldset>
    </form>
  </ActionDialog>;
}
