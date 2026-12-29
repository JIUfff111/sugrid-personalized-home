import { useState } from "react";
import type { Row, Resource, Reference } from "@/modules/data-management/resources";
import { useWorkspaceData } from "../../original-home/use-workspace-data";
import { IdChoice, RequestState } from "../InventoryRequest";
import { ActionDialog } from "../WorkControls";
import { choices, display, endpoint, fieldName, type Catalog } from "./fields";
import { DataReceipt, useDataWrite, type Close } from "./DataWrite";

type Detail = { item: Row; revision: string; references: Reference[]; deletionBlock: string };
type Props = { resource: Resource; catalog: Catalog; close: Close };

export function RecordDialog({ id, ...props }: Props & { id?: string }) {
  const path = `${endpoint}${props.resource.key}?includeDeleted=1&id=${encodeURIComponent(id ?? "")}`;
  const { data, error, retry } = useWorkspaceData<Detail>(id ? path : null);
  if (id && !data) return <ActionDialog title="记录详情" onClose={() => props.close()}><RequestState error={error} retry={retry} /></ActionDialog>;
  return <RecordForm {...props} detail={data} />;
}

function RecordForm({ resource, catalog, detail, close }: Props & { detail?: Detail }) {
  const item = detail?.item;
  const [mode, setMode] = useState<"view" | "edit" | "delete">(item ? "view" : "edit");
  const [draft, setDraft] = useState<Row>((): Row => {
    if (item) return {};
    if (resource.key === "users") return { status: "pending", role: "warehouse_manager" };
    return resource.required.includes("status") ? { status: "active" } : {};
  });
  const write = useDataWrite(mode === "edit" && Object.keys(draft).length > 0, close);
  if (write.receipt) return <DataReceipt title={mode === "delete" ? "删除完成" : "记录已保存"} receipt={write.receipt} close={close} />;
  const editing = mode === "edit";
  const removing = mode === "delete";
  const title = removing ? "删除前核对" : editing ? item ? "编辑" : "新增" : "详情";
  const canEdit = !!resource.writable.length && !item?.deleted && !item?.isSystemAccount && item?.status !== "deleted";
  const keys = item ? resource.writable : [...new Set([...resource.required, ...resource.writable])];
  function submit() {
    const identity = { id: item?.id, expectedRevision: detail?.revision };
    if (removing) return write.submit(`${resource.key}?id=${encodeURIComponent(String(item?.id))}`, "DELETE", identity);
    return write.submit(resource.key, item ? "PATCH" : "POST", { ...identity, data: draft });
  }
  function edit(key: string, value: string) {
    write.clear();
    const next = { ...draft, [key]: value };
    if (item && String(item[key] ?? "") === value) delete next[key];
    setDraft(next);
  }
  function field(key: string) {
    const value = String(Object.hasOwn(draft, key) ? draft[key] : item?.[key] ?? "");
    const label = fieldName(key);
    const values = choices(resource, key);
    const sites = key === "warehouseId";
    const multiline = key === "fields" || key.endsWith("Options") || ["remark", "note", "resolutionNote", "skuRemark"].includes(key);
    const items = sites ? catalog.warehouses.filter(site => site.status === "active") : values.map(id => ({ id, name: display(key, id, catalog, resource) }));
    const disabled = !item && key === "status" && resource.key === "users" || !!item?.isDefault && resource.key === "warehouses" && ["status", "name"].includes(key);
    return <label key={key} className={multiline ? "desk-wide" : undefined}>{label}{resource.required.includes(key) && " *"}
      {disabled ? <input readOnly value={display(key, value, catalog, resource)} /> : sites || values.length ?
        <IdChoice label={label} value={value} items={items} select={option => edit(key, option)} /> : multiline ?
        <textarea value={value} rows={key === "fields" ? 6 : 2} placeholder={key.endsWith("Options") ? '["选项一", "选项二"]' : undefined}
          onChange={event => edit(key, event.target.value)} /> :
        <input value={value} onChange={event => edit(key, event.target.value)} placeholder={key === "color" ? "#2563eb" : undefined} />}
    </label>;
  }
  return <>
    <ActionDialog title={`${resource.label} · ${title}`} onClose={write.dismiss} wide footer={<>
      {write.error && <span className="stock-warning" role="alert">{write.error}</span>}
      {mode === "view" ? <>
        {resource.deletable && !detail?.deletionBlock && <button className="work-tool data-remove" onClick={() => setMode("delete")}>删除</button>}
        <button className="desk-secondary" onClick={write.dismiss}>关闭</button>
        {canEdit && <button className="button button-primary work-action" onClick={() => setMode("edit")}>编辑</button>}
      </> : <>
        <button className="desk-secondary" disabled={write.locked} onClick={() => {
          if (removing) { setMode("view"); write.clear(); } else write.dismiss();
        }}>{removing ? "返回详情" : "取消"}</button>
        <button className="button button-primary work-action" disabled={write.busy || editing && !Object.keys(draft).length} onClick={submit}>
          {write.busy ? "正在处理…" : write.pending ? "重试原请求" : removing ? "备份并删除" : "保存"}
        </button>
      </>}
    </>}>
      {editing ? <>
        {item && <p className="desk-note data-record-id">{display(resource.columns[0], item[resource.columns[0]], catalog, resource)} · {item.id}</p>}
        {!item && resource.key === "users" && <p className="desk-note">新账号需在用户管理中审核并重置密码。</p>}
        <fieldset className="desk-fields" disabled={write.locked}>{keys.map(field)}</fieldset>
      </> : item && detail && <>
        {removing && <p className="stock-warning">请核对以下记录。{resource.key === "purchase_orders" && "该草稿的采购明细将一并删除。"}删除前将自动备份数据库。</p>}
        {detail.references.length > 0 && <p className="desk-note">关联记录　{detail.references.map(ref => `${ref.label} ${ref.count} 条`).join("　")}</p>}
        {resource.deletable && detail.deletionBlock && <p className="stock-warning">{detail.deletionBlock}</p>}
        <dl className="data-detail">{[...new Set([...resource.columns, ...resource.fields])].map(key => <div key={key}>
          <dt title={key}>{fieldName(key)}</dt><dd>{display(key, item[key], catalog, resource)}</dd>
        </div>)}</dl>
      </>}
    </ActionDialog>
    {write.confirmation}
  </>;
}
