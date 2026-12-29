import { useState } from "react";
import { downloadCsv, RequestError } from "@/lib/workspace-api";
import { columnDefinitions, columnGroups, visibleColumns, type ColumnKey } from "@/modules/inventory/columns";
import { beijingDate } from "./business-time";
import { RequestState, usePreview } from "./InventoryRequest";
import { useStockPreferences } from "./stock-preferences";
import { ActionDialog } from "./WorkControls";

const path = "/api/inventory/export";
const available = Object.keys(columnDefinitions) as ColumnKey[];
const details = columnGroups.flatMap(group => group.details.length ? group.details : [group.summary]);
type Props = { query: string; total: number; ids?: string[]; label: string; close: () => void };
type Preview = { total: number; revision: string };

export function InventoryExport({ query, total, ids = [], label, close }: Props) {
  const { readSettings } = useStockPreferences();
  const [table] = useState(() => visibleColumns(readSettings().columns).map(row => row.key));
  const [columns, setColumns] = useState(table);
  const [selected, setSelected] = useState(!!ids.length);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const payload = selected ? { mode: "selected", ids, columns } : { mode: "filtered", query, columns };
  const preview = usePreview<Preview>(path, review ? payload : null);
  const count = selected ? ids.length : total;
  const tooMany = selected && count > 5000;
  function back() {
    if (busy) return;
    if (!review) return close();
    setError("");
    setReview(false);
    preview.retry();
  }
  async function download() {
    if (!preview.data?.total || busy) return;
    setBusy(true);
    setError("");
    try {
      await downloadCsv(path, `库存导出-${beijingDate()}.csv`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, action: "download", expectedRevision: preview.data.revision }) });
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "导出失败，请重试");
      if (reason instanceof RequestError && reason.status === 409) preview.retry();
    } finally {
      setBusy(false);
    }
  }
  return <ActionDialog title={review ? "核对导出范围" : "导出库存"} wide={!review} onClose={back} footer={<>
    {error && <p role="alert" className="svc-error">{error}</p>}
    <button className="desk-secondary" onClick={back} disabled={busy}>{review ? "修改范围" : "取消"}</button>
    {review ? <button type="button" className="button button-primary work-action" disabled={!preview.data?.total || busy} onClick={download}>
      {busy ? "正在导出…" : "下载 CSV"}</button> : <button type="button" className="button button-primary work-action" disabled={!columns.length || !count || tooMany}
        onClick={() => setReview(true)}>核对导出范围</button>}
  </>}>
    {review ? !preview.data ? <RequestState error={preview.error} retry={preview.retry} message="正在核对可导出设备…" /> : <>
      <div className="desk-caption"><strong>可导出 {preview.data.total} 台</strong><small>共 {columns.length} 个字段</small></div>
      <dl className="desk-summary">
        <div className="desk-wide"><dt>导出范围</dt><dd>{selected ? `跨页已选 · ${count} 台` : label + " · 全部匹配"}</dd></div>
        <div className="desk-wide"><dt>CSV 字段顺序</dt><dd>{columns.map(key => columnDefinitions[key].label).join("、")}</dd></div>
      </dl>
      {preview.data.total !== count && <p className="stock-warning" role="alert">当前权限及库存状态下，原 {count} 台中可导出 {preview.data.total} 台。请核对数量。</p>}
    </> : <>
      <div className="work-tabs" role="group" aria-label="导出范围">
        <button type="button" aria-pressed={!selected} disabled={!total} onClick={() => setSelected(false)}>全部匹配 · {total} 台</button>
        {!!ids.length && <button type="button" aria-pressed={selected} onClick={() => setSelected(true)}>已选设备 · {ids.length} 台</button>}
      </div>
      <p className="desk-note">{selected ? "按跨页勾选的设备核对，包含当前筛选之外的设备。" : label + " · 包含全部分页"}</p>
      {tooMany && <p className="stock-warning" role="alert">所选设备一次最多导出 5000 台，请减少勾选。</p>}
      <div className="svc-line"><strong>导出字段 · {columns.length}</strong>
        <button type="button" className="svc-link" onClick={() => setColumns(table)}>当前表格</button>
        <button type="button" className="svc-link" onClick={() => setColumns(details)}>明细字段</button>
        <button type="button" className="svc-link" onClick={() => setColumns(columns.length === available.length ? [] : available)}>{columns.length === available.length ? "清空" : "全选"}</button>
      </div>
      <fieldset className="inventory-checks export-fields"><legend className="sr-only">导出字段</legend>
        {available.map(key => <label key={key}><input type="checkbox" className="desk-check" checked={columns.includes(key)}
          onChange={event => setColumns(event.target.checked ? [...columns,key] : columns.filter(item => item !== key))} />{columnDefinitions[key].label}</label>)}
      </fieldset>
    </>}
  </ActionDialog>;
}
