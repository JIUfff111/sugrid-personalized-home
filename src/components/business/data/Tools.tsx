import { useState } from "react";
import { downloadFile } from "@/lib/workspace-api";
import type { Resource, Row } from "@/modules/data-management/resources";
import { useWorkspaceData } from "../../original-home/use-workspace-data";
import { RequestState } from "../InventoryRequest";
import { ActionDialog, Choice } from "../WorkControls";
import type { Close } from "./DataWrite";
import { display, endpoint, type Catalog } from "./fields";

export function ExportDialog({ resource, params, total, close }: { resource: Resource; params: URLSearchParams; total: number; close: Close }) {
  const [scope, setScope] = useState("当前筛选结果");
  const [format, setFormat] = useState("JSON");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const all = scope === "全部资源";
  async function run() {
    setError("");
    setBusy(true);
    try {
      const query = all ? new URLSearchParams() : new URLSearchParams(params);
      query.delete("page");
      const key = all ? "all" : resource.key;
      const type = all ? "json" : format.toLowerCase();
      query.set("resource", key);
      query.set("format", type);
      await downloadFile(`${endpoint}export?${query}`, `sugrid-${key}-${Date.now()}.${type}`, type === "csv" ? "text/csv" : "application/json");
      close(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "导出失败");
      setBusy(false);
    }
  }
  return <ActionDialog title="导出数据" onClose={() => { if (!busy) close(); }} footer={<>
    {error && <span className="stock-warning" role="alert">{error}</span>}
    <button className="desk-secondary" disabled={busy} onClick={() => close()}>取消</button>
    <button className="button button-primary work-action" disabled={busy || !all && !total} onClick={run}>{busy ? "正在导出…" : "下载文件"}</button>
  </>}>
    <div className="desk-fields">
      <label>导出范围<Choice label="导出范围" options={["当前筛选结果", "全部资源"]} value={scope} onChange={setScope} disabled={busy} /></label>
      <label>格式<Choice label="格式" options={["JSON", "CSV"]} value={all ? "JSON" : format} onChange={setFormat} disabled={busy || all} /></label>
      <p className="desk-note desk-wide">{all ? "导出全部资源及已删除记录。工作簿文件和登录凭据不在导出范围内。" : `${resource.label} · 全部匹配 ${total} 条`}</p>
    </div>
  </ActionDialog>;
}

type History = { sn: string; canUse: boolean; inventory: Row[]; purchases: Row[] };

export function SerialDialog({ catalog, close }: { catalog: Catalog; close: Close }) {
  const [sn, setSn] = useState("");
  const [query, setQuery] = useState("");
  const { data, error, retry } = useWorkspaceData<History>(query ? `${endpoint}conflicts?sn=${encodeURIComponent(query)}` : null);
  const stock = catalog.resources.find(row => row.key === "inventory")!;
  return <ActionDialog title="SN 冲突排查" onClose={() => close()}>
    <form className="data-serial desk-fields" onSubmit={event => {
      event.preventDefault();
      if (sn.trim() === query) retry();
      else setQuery(sn.trim());
    }}>
      <label>序列号 SN<input value={sn} placeholder="输入完整序列号" onChange={event => { setSn(event.target.value); setQuery(""); }} /></label>
      <button className="button button-primary work-action" disabled={!sn.trim()}>查询</button>
    </form>
    {query && !data && <RequestState error={error} retry={retry} />}
    {data && <div className="data-review">
      <p role="status" className={data.canUse ? "desk-note" : "stock-warning"}>{data.canUse ? "未发现有效占用" : "序列号已被占用"}</p>
      <section><h3>库存档案 · {data.inventory.length} 条</h3>{data.inventory.map(row => <p key={row.id}>
        {row.brand} {row.model} · {row.itemNumber || "无编号"} · {row.warehouse} · {row.deleted ? "已删除" : display("status", row.status, catalog, stock)} · {row.purchaseNo}
      </p>)}</section>
      <section><h3>采购明细 · {data.purchases.length} 条</h3>{data.purchases.map((row, index) => <p key={index}>
        {row.purchaseNo} · {row.supplierName} · {row.purchaseDate} · {row.deleted ? "已删除" : row.isInbounded ? "已入库" : "待入库"}
      </p>)}</section>
    </div>}
  </ActionDialog>;
}
