import { useState } from "react";
import { productName } from "@/lib/product";
import type { EditFields, EditReceipt, InventoryEditData } from "@/modules/inventory/action-types";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { ActionDialog, Choice } from "./WorkControls";
import { DeviceNumbers } from "./CopyValue";
import { RequestState, Submit, useInventoryWrite, WriteError } from "./InventoryRequest";
import {
  assetKeys, displayValue, editChanges, editIssue, editKeys, editLabels, editPayload, type EditDraft, type EditKey,
} from "./inventory-operations";

const productTypes = ["笔记本电脑", "平板电脑", "手机", "显卡"];
const titles = { edit: "编辑资料", asset: "资产变更", history: "修改记录" };

function Changes({ before, after }: { before: Partial<EditFields>; after: Partial<EditFields> }) {
  return <dl className="inventory-changes">{editKeys.filter(key => key in after && before[key] !== after[key]).map(key =>
    <div key={key}><dt>{editLabels[key]}</dt><dd>{displayValue(before[key]) || "未填写"}</dd>
      <dd>{displayValue(after[key]) || "清空"}</dd></div>)}</dl>;
}

function EditField({ name, value, disabled, brands, asset, change }: {
  name: EditKey; value: string; disabled: boolean; brands: string[]; asset: boolean; change: (value: string) => void;
}) {
  const options = name === "brand" ? brands : name === "productType" ? productTypes : name === "touchScreen" ? ["", "是", "否"] : null;
  const label = editLabels[name];
  const max = asset ? 64 : name === "sn" || name === "itemNumber" ? 120 : name === "year" ? 4 : 160;
  const inputMode = name === "year" ? "numeric" : name === "purchasePrice" ? "decimal" : "text";
  if (name === "remark") return <label className="desk-wide">{label}<textarea maxLength={500} rows={2} disabled={disabled}
    value={value} onChange={event => change(event.target.value)} /></label>;
  return <label>{label}{options ? <Choice label={label} options={options} value={value} disabled={disabled}
    placeholder={name === "touchScreen" ? "未指定" : `选择${label}`} onChange={change} />
    : <input disabled={disabled} value={value} maxLength={max} inputMode={inputMode} onChange={event => change(event.target.value)} />}</label>;
}

export function InventoryEdit({ id, mode, close, done }: { id: string; mode: keyof typeof titles; close: () => void; done: () => void }) {
  const [snapshot, setSnapshot] = useState<InventoryEditData>();
  const [draft, setDraft] = useState<EditDraft>({});
  const [message, setMessage] = useState("");
  const [review, setReview] = useState(false);
  const asset = mode === "asset";
  const title = titles[mode];
  const query = useWorkspaceData<InventoryEditData>(snapshot ? null : `/api/inventory/edit?${new URLSearchParams({ inventoryId: id })}`);
  const write = useInventoryWrite<EditReceipt>(asset ? "/api/inventory/asset-change" : "/api/inventory/edit");
  if (!snapshot) {
    if (query.data?.inventoryId === id) {
      setSnapshot(query.data);
      return null;
    }
    return <ActionDialog title={title} onClose={close} wide loading={query.loading}>
      <RequestState error={query.data ? "读取到的设备与所选设备不符" : query.error} retry={query.retry} />
    </ActionDialog>;
  }
  const { fields, history, canEdit, canChangeAsset, assetBlockedReason, lockedFields } = snapshot;
  const subject = <div className="desk-caption"><strong>{productName({ brand: fields.brand, model: fields.model })}</strong>
    <small><DeviceNumbers code={fields.itemNumber} sn={fields.sn} /></small>
    <small>{[fields.ram, fields.storage].filter(Boolean).join(" · ")}</small></div>;
  if (mode === "history") return <ActionDialog title={title} onClose={close} wide>{subject}
    {!history.length && <p className="desk-note">暂无资料修改记录</p>}
    {history.map(row => <section className="inventory-history" key={row.id}>
      <h3 className="desk-note">{row.createdAt} · {row.actorName}</h3><Changes before={row.beforeData} after={row.afterData} />
    </section>)}
  </ActionDialog>;
  const changes = editChanges(snapshot, draft, asset);
  const blocked = !canEdit || (asset && !canChangeAsset);
  const keys = asset ? assetKeys : editKeys.filter(key => key !== "purchasePrice" || fields.purchasePrice !== undefined);
  const changed = editKeys.filter(key => key in changes);
  const reload = () => {
    query.retry();
    setSnapshot(undefined);
    setReview(false);
    setMessage("已读取最新资料，保留了本次修改。请再次核对变更前后的内容。");
    write.clear();
  };
  const back = () => {
    if (write.locked) return;
    if (review && !write.receipt) setReview(false);
    else close();
  };
  const startReview = () => {
    const issue = editIssue(snapshot, changes, asset);
    setMessage(issue);
    if (!issue) setReview(true);
  };
  const submit = async () => {
    const receipt = await write.submit(editPayload(snapshot, changes, asset), row => row.inventoryId === id && !!row.revision);
    if (receipt) done();
  };
  const heading = write.receipt ? (write.receipt.changed ? "修改已保存" : "资料与现有记录一致") : review ? `核对 · ${title}` : title;
  return <ActionDialog title={heading} onClose={back} wide focusFirstField={!review && !blocked && !write.receipt} footer={write.receipt || blocked
    ? <button className="desk-secondary" onClick={close}>返回设备详情</button> : <>
      {message && <span className="stock-warning" role="alert">{message}</span>}
      <button className="desk-secondary" disabled={write.locked} onClick={back}>{review ? "继续编辑" : "取消"}</button>
      {review ? <Submit write={write} label="确认保存" confirm={submit} />
        : <button className="button button-primary work-action" disabled={write.error?.conflict} onClick={startReview}>核对修改</button>}
    </>}>
    {subject}
    <WriteError error={write.error} label="读取最新资料" retry={reload} />
    {blocked && <p role="alert" className="stock-warning">{!canEdit ? "当前账号无编辑权限" : assetBlockedReason || "此设备暂时不能变更资产"}</p>}
    {review ? <Changes before={fields} after={changes} /> : <>
      {!!lockedFields.length && !blocked && <p className="desk-note inventory-locks">设备已占用，受限字段暂时锁定。</p>}
      <div className={asset ? "desk-fields" : "desk-fields inventory-edit-fields"}>
        {keys.map(key => <EditField key={key} name={key} asset={asset} value={draft[key] ?? displayValue(fields[key])}
          brands={snapshot.brands} disabled={blocked || lockedFields.includes(key)} change={value => {
            const next = { ...draft, [key]: value };
            if (value === displayValue(fields[key])) delete next[key];
            setDraft(next);
            setMessage("");
          }} />)}
      </div>
      {changed.filter(key => lockedFields.includes(key)).map(key => <button key={key} className="desk-secondary" onClick={() => {
        const next = { ...draft };
        delete next[key];
        setDraft(next);
        setMessage("");
      }}>移除「{editLabels[key]}」的修改</button>)}
    </>}
  </ActionDialog>;
}
