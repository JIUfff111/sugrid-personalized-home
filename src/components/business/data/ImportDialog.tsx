import { useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { requestData } from "@/lib/workspace-api";
import type { Review } from "@/modules/data-management/import";
import type { Resource } from "@/modules/data-management/resources";
import { IdChoice } from "../InventoryRequest";
import { ActionDialog, Choice } from "../WorkControls";
import { DataReceipt, useDataWrite, type Close } from "./DataWrite";
import { endpoint } from "./fields";

function Results({ review, resources }: { review: Review; resources: Resource[] }) {
  return <div className="data-review">
    <dl className="desk-summary" role="status">
      <div><dt>预计新增</dt><dd>{review.inserted} 条</dd></div><div><dt>预计更新</dt><dd>{review.updated} 条</dd></div>
      <div><dt>跳过</dt><dd>{review.skipped} 条</dd></div><div><dt>错误</dt><dd>{review.errors} 条</dd></div>
    </dl>
    {review.reports.map(report => {
      const notes = [
        ...report.errors.map(row => `第 ${row.index + 1} 条 · 错误 · ${row.message}`),
        ...report.conflictDetails.map(row => `第 ${row.index + 1} 条 · 跳过 · ${row.message}`), ...report.warnings,
      ];
      return <section key={report.resource}>
        <h3>{resources.find(row => row.key === report.resource)?.label} · {report.total} 条</h3>
        <p>新增 {report.inserted}　更新 {report.updated}　冲突 {report.conflicts}　错误 {report.errors.length}</p>
        {notes.length > 0 && <ReportNotes notes={notes} />}
      </section>;
    })}
    <p className={review.canApply ? "desk-note" : "stock-warning"}>{review.canApply ? "确认后会先备份数据库，再写入通过校验的记录。" :
      review.errors ? "本批次存在错误，请修正文件后重新预检。" : "没有需要写入的记录。"}</p>
  </div>;
}

function ReportNotes({ notes }: { notes: string[] }) {
  const [limit, setLimit] = useState(30);
  return <div className="data-notes">
    {notes.slice(0, limit).map((note, index) => <p key={index}>{note}</p>)}
    {limit < notes.length && <button className="work-tool" onClick={() => setLimit(limit + 30)}>继续查看（剩余 {notes.length - limit} 条）</button>}
  </div>;
}

type Source = { resource: string; mode: string; fileName: string; content: string };

export function ImportDialog({ resource, resources, close }: { resource: Resource; resources: Resource[]; close: Close }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [scope, setScope] = useState(resource.importable ? resource.key : "all");
  const [mode, setMode] = useState("仅新增");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState<{ source: Source; review: Review }>();
  const write = useDataWrite(!!file, close);
  const choices = [{ id: "all", name: "多资源 JSON 数据包" }, ...resources.filter(row => row.importable).map(row => ({ id: row.key, name: row.label }))];
  const label = choices.find(row => row.id === scope)?.name;
  async function inspect() {
    if (!file || checking) return;
    setError("");
    setChecking(true);
    try {
      const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      const source = { resource: scope, mode: mode === "仅新增" ? "insert" : "upsert", fileName: file.name, content };
      const review = await requestData<Review>(endpoint + "import/preview", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(source), signal: AbortSignal.timeout(90_000) });
      setChecked({ source, review });
    } catch (reason) {
      setError(reason instanceof TypeError ? "请使用 UTF-8 编码的 JSON 或 CSV 文件" : reason instanceof Error ? reason.message : "预检失败，请重试");
    } finally { setChecking(false); }
  }
  if (write.receipt) return <DataReceipt title="导入完成" receipt={write.receipt} close={close} />;
  return <>
    <ActionDialog title={checked ? "核对导入结果" : "导入数据"} onClose={write.dismiss} wide={!!checked} footer={<>
      {(error || write.error) && <span role="alert" className="stock-warning">{error || write.error}</span>}
      {checked ? <>
        <button className="desk-secondary" disabled={write.locked} onClick={() => { setChecked(undefined); write.clear(); }}>返回修改</button>
        <button className="button button-primary work-action" disabled={!checked.review.canApply || write.busy}
          onClick={() => write.submit("import", "POST", { ...checked.source, reviewId: checked.review.reviewId })}>
          {write.busy ? "正在备份并导入…" : write.pending ? "重试原请求" : `确认导入 ${checked.review.inserted + checked.review.updated} 条`}
        </button>
      </> : <>
        <button className="desk-secondary" onClick={write.dismiss}>取消</button>
        <button className="button button-primary work-action" disabled={!file || checking} onClick={inspect}>{checking ? "正在校验…" : "预览校验"}</button>
      </>}
    </>}>
      {checked ? <>
        <p className="desk-note data-record-id">{checked.source.fileName} · {label} · {mode}</p>
        <Results review={checked.review} resources={resources} />
      </> : <fieldset className="desk-fields" disabled={checking}>
        <label className="desk-wide">导入资源<IdChoice items={choices} label="导入资源" value={scope} select={value => { setScope(value); setError(""); }} /></label>
        <label className="desk-wide">导入方式<Choice label="导入方式" value={mode} options={["仅新增", "按 ID 更新或新增"]} onChange={setMode} /></label>
        <input ref={input} hidden type="file" accept=".json,.csv" onChange={event => {
          const selected = event.target.files?.[0];
          event.target.value = "";
          if (!selected) return;
          const tooLarge = selected.size > 64 * 1024 * 1024;
          setFile(tooLarge ? undefined : selected);
          setError(tooLarge ? "文件超过 64 MB，请拆分后导入" : "");
        }} />
        <button type="button" className="desk-wide data-file" onClick={() => input.current?.click()}>
          <FileUp size={18} />{file ? file.name : "选择文件"}
        </button>
        <p className="desk-note desk-wide">{scope === "all" ? "请选择包含资源名称的 JSON 数据包。" : "支持 JSON 和 UTF-8 CSV，首行使用字段名。"}
          {mode === "仅新增" ? "已有记录将跳过。" : "仅更新允许编辑的字段。"}</p>
      </fieldset>}
    </ActionDialog>
    {write.confirmation}
  </>;
}
