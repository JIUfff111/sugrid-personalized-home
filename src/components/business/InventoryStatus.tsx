import { useState } from "react";
import { DeviceNumbers } from "./CopyValue";
import type { StatusDefinition, StatusMachine, StatusPreview, StatusReceipt } from "@/modules/inventory/action-types";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { DateField } from "./DateField";
import { ActionDialog, Choice } from "./WorkControls";
import { IdChoice, RequestState, Submit, useInventoryWrite, usePreview, WriteError } from "./InventoryRequest";
import {
  canRestore, capabilities, capabilityKeys, sameDevices, statusIssue, statusPayload, stockPermissions, type StatusDraft,
} from "./inventory-operations";
import { places } from "./inventory-view";

const definitionPath = "/api/inventory/status-definitions";
const batchPath = "/api/inventory/status-records/batch";
const colors = ["#597793", "#247569", "#996129", "#99524D", "#695990", "#565F6B"];
type Directory = { items: StatusDefinition[] };
type Dismiss = { close: () => void };

function DefinitionEditor({ original, close, saved }: Dismiss & {
  original?: StatusDefinition; saved: (row: StatusDefinition) => void;
}) {
  const [base, setBase] = useState(original);
  const [name, setName] = useState(base?.name || "");
  const [color, setColor] = useState(base?.color || colors[0]);
  const [active, setActive] = useState(base?.isActive ?? true);
  const [allow, setAllow] = useState(base?.allowStockOperations ?? false);
  const write = useInventoryWrite<StatusDefinition>(definitionPath, base ? "PATCH" : "POST");
  const latest = useWorkspaceData<Directory>(write.error?.conflict && original ? definitionPath : null);
  const fresh = latest.data?.items.find(row => row.id === original?.id);
  const problem = !name.trim() ? "请填写状态名称" : !/^#[a-f\d]{6}$/i.test(color) ? "请使用六位色值，如 #597793" : "";
  async function submit() {
    const result = await write.submit({
      name: name.trim(), color, isActive: active, allowStockOperations: allow, id: base?.id, expectedRevision: base?.revision,
    }, row => !!row.id && !!row.revision && (!base || row.id === base.id));
    if (result) saved(result);
  }
  return <ActionDialog title={base ? "编辑状态定义" : "新增状态定义"} onClose={() => !write.locked && close()} footer={<>
    {problem && <span className="stock-warning" role="status">{problem}</span>}
    <button className="desk-secondary" disabled={write.locked} onClick={close}>取消</button>
    <Submit write={write} label="保存状态" disabled={!!problem} confirm={submit} />
  </>}>
    <WriteError error={write.error} label="重新核对" retry={() => {
      if (original && !fresh) return latest.retry();
      if (fresh) setBase(fresh);
      write.clear();
    }} />
    {write.error?.conflict && original && <p className="desk-note" role="status">{fresh
      ? `最新定义为 ${fresh.name} · ${fresh.color} · ${fresh.isActive ? "启用" : "停用"} · 默认${fresh.allowStockOperations ? "开放" : "暂停"}业务。核对后可保留本次填写再保存。`
      : latest.error || (latest.loading ? "正在核对最新定义…" : "此状态已不可用")}</p>}
    <fieldset className="desk-fields inventory-editor" disabled={write.locked}>
      <label>名称<input value={name} maxLength={30} onChange={event => setName(event.target.value)} /></label>
      <label>启用状态<Choice label="启用状态" options={["启用", "停用"]} value={active ? "启用" : "停用"} onChange={value => setActive(value === "启用")} /></label>
      <label>标记颜色<input value={color} maxLength={7} onChange={event => setColor(event.target.value)} /></label>
      <div className="inventory-colors" role="group" aria-label="常用色">{colors.map(value => <button key={value} type="button"
        aria-label={`颜色 ${value}`} aria-pressed={color.toUpperCase() === value} style={{ backgroundColor: value }} onClick={() => setColor(value)} />)}</div>
      <label className="desk-wide">新登记设备的默认业务资格<Choice value={allow ? "全部开放" : "全部暂停"} label="默认业务资格"
        options={["全部开放", "全部暂停"]} onChange={value => setAllow(value === "全部开放")} /></label>
    </fieldset>
    {base && <p className="desk-note">当前使用 {base.machineCount} 台，已有登记沿用各自的业务资格。</p>}
  </ActionDialog>;
}

export function StatusDirectory({ close, onEditing }: Dismiss & { onEditing?: (editing: boolean) => void }) {
  const [edit, setEdit] = useState<StatusDefinition | "new">();
  const [notice, setNotice] = useState("");
  const query = useWorkspaceData<Directory>(definitionPath);
  function select(row?: StatusDefinition | "new") {
    setEdit(row);
    onEditing?.(!!row);
  }
  if (edit) return <DefinitionEditor original={edit === "new" ? undefined : edit} close={() => select()} saved={row => {
    setNotice(`已保存「${row.name}」`);
    select();
    query.retry();
  }} />;
  return <ActionDialog title="库存状态管理" onClose={close} footer={<>
    <button className="desk-secondary" onClick={close}>返回</button>
    <button className="button button-primary work-action" onClick={() => select("new")}>新增状态</button>
  </>}>
    {notice && <p role="status" className="desk-note">{notice}</p>}
    {!query.data ? <RequestState {...query} /> : !query.data.items.length ? <p className="desk-note">暂无自定义状态</p> : query.data.items.map(row =>
      <button className="stock-definition" key={row.id} onClick={() => select(row)}>
        <i className="inventory-color" style={{ backgroundColor: row.color }} />
        <strong>{row.name}</strong><span>{row.isActive ? row.allowStockOperations ? "默认开放" : "默认暂停" : "停用"} · {row.machineCount} 台</span>编辑
      </button>)}
  </ActionDialog>;
}

const emptyStatus: StatusDraft = {
  targetType: "custom", definitionId: "", locationType: "warehouse", location: "", responsiblePerson: "",
  businessCapabilities: stockPermissions(false), expectedReturnDate: "", reason: "", remark: "", resultNote: "", confirmedReturned: false,
};

function rights(row: Pick<StatusMachine, "businessCapabilities">) {
  return capabilityKeys.filter(key => row.businessCapabilities[key]).map(key => capabilities[key]).join("、") || "全部暂停";
}

function MachineSummary({ rows }: { rows: StatusMachine[] }) {
  return <div className="inventory-machine-list">{rows.map(row => <div key={row.id} className="stock-selection-line">
    <span>{row.model}<small><DeviceNumbers code={row.itemNumber} sn={row.sn} /></small></span>
    <span>{[row.warehouseName, places[row.destination], row.customStatusName].filter(Boolean).join(" · ")}
      <small>{[row.location, row.responsiblePerson, rights(row)].filter(Boolean).join(" · ")}</small></span>
  </div>)}</div>;
}

function StatusFields({ preview, undo, draft, update, manage }: {
  preview: StatusPreview; undo: boolean; draft: StatusDraft; update: (patch: Partial<StatusDraft>) => void; manage: () => void;
}) {
  const definitions = preview.definitions.filter(row => row.isActive);
  const external = draft.locationType === "external";
  const all = capabilityKeys.every(key => draft.businessCapabilities[key]);
  return <div className="desk-fields">
    {!undo && canRestore(preview.eligible) && <div className="work-tabs desk-wide" role="group" aria-label="处理方式">
      <button aria-pressed={draft.targetType === "custom"} onClick={() => update({ targetType: "custom", confirmedReturned: false })}>转状态</button>
      <button aria-pressed={draft.targetType === "warehouse"} onClick={() => update({ targetType: "warehouse" })}>恢复普通在库</button>
    </div>}
    {(undo || preview.eligible.some(row => row.currentStatusRecordId)) && <label className="desk-wide">{undo ? "撤销原因" : "原状态处理结果"}
      <input required value={draft.resultNote} maxLength={500} onChange={event => update({ resultNote: event.target.value })} /></label>}
    {!undo && (draft.targetType === "warehouse" ? <fieldset className="inventory-checks desk-wide"><label>
      <input type="checkbox" className="desk-check" checked={draft.confirmedReturned} onChange={event => update({ confirmedReturned: event.target.checked })} />
      确认设备已回到各自的管理仓，恢复四项业务资格</label></fieldset> : <>
      <label>目标状态<IdChoice label="目标状态" items={definitions} value={draft.definitionId} select={id => {
        const definition = definitions.find(row => row.id === id);
        if (definition) update({ definitionId: id, businessCapabilities: stockPermissions(definition.allowStockOperations) });
      }} /></label>
      <label>实际位置<Choice label="实际位置" options={["仓内", "外部保管"]} value={external ? "外部保管" : "仓内"}
        onChange={value => update({ locationType: value === "仓内" ? "warehouse" : "external" })} /></label>
      {!definitions.length && <div className="desk-wide desk-actions"><button className="desk-secondary" onClick={manage}>管理库存状态</button></div>}
      <label>存放地点<input required={external} maxLength={500} placeholder={external ? "必填" : "库位或区域（选填）"} value={draft.location}
        onChange={event => update({ location: event.target.value })} /></label>
      <label>{external ? "保管方" : "负责人"}<input required={external} maxLength={500} placeholder={external ? "必填" : "选填"} value={draft.responsiblePerson}
        onChange={event => update({ responsiblePerson: event.target.value })} /></label>
      <fieldset className="inventory-checks desk-wide"><legend>可办理业务</legend>
        {capabilityKeys.map(key => <label key={key}><input type="checkbox" className="desk-check" checked={draft.businessCapabilities[key]}
          onChange={event => update({ businessCapabilities: { ...draft.businessCapabilities, [key]: event.target.checked } })} />{capabilities[key]}</label>)}
        <button onClick={() => update({ businessCapabilities: stockPermissions(!all) })}>{all ? "全部暂停" : "全部开放"}</button>
      </fieldset>
      <label>登记原因<input maxLength={500} placeholder="选填" value={draft.reason} onChange={event => update({ reason: event.target.value })} /></label>
      <label>预计归还日<DateField label="预计归还日" value={draft.expectedReturnDate} onChange={value => update({ expectedReturnDate: value })} /></label>
      <label className="desk-wide">备注<textarea rows={2} placeholder="选填" maxLength={500} value={draft.remark} onChange={event => update({ remark: event.target.value })} /></label>
    </>)}
  </div>;
}

function StatusReview({ draft, preview, undo }: { draft: StatusDraft; preview: StatusPreview; undo: boolean }) {
  const definition = preview.definitions.find(row => row.id === draft.definitionId);
  const restore = draft.targetType === "warehouse";
  return <dl className="desk-summary">
    <div><dt>处理方式</dt><dd>{undo ? "撤销本人最后一次状态操作" : restore ? "恢复普通在库" : definition?.name}</dd></div>
    {!undo && <><div><dt>可办理业务</dt><dd>{restore ? "全部开放" : rights(draft)}</dd></div>
      {!restore && <><div><dt>实际位置 / 保管方</dt><dd>{[draft.locationType === "external" ? "外部保管" : "仓内", draft.location, draft.responsiblePerson].filter(Boolean).join(" · ")}</dd></div>
        <div><dt>预计归还日</dt><dd>{draft.expectedReturnDate || "—"}</dd></div>
        {draft.reason && <div><dt>登记原因</dt><dd>{draft.reason}</dd></div>}
        {draft.remark && <div><dt>备注</dt><dd>{draft.remark}</dd></div>}</>}
    </>}
    {draft.resultNote && <div><dt>{undo ? "撤销原因" : "原状态处理结果"}</dt><dd>{draft.resultNote}</dd></div>}
  </dl>;
}

export function InventoryStatus({ ids, undo, close, done }: Dismiss & { ids: string[]; undo: boolean; done: (ids: string[]) => void }) {
  const [draft, setDraft] = useState(emptyStatus);
  const [review, setReview] = useState(false);
  const [partial, setPartial] = useState(false);
  const [directory, setDirectory] = useState(false);
  const [validation, setValidation] = useState("");
  const preview = usePreview<StatusPreview>(batchPath, ids.length <= 100 ? { operation: undo ? "undo" : "apply", inventoryIds: ids } : null);
  const write = useInventoryWrite<StatusReceipt>(batchPath);
  const data = preview.data;
  const title = undo ? "撤销状态登记" : "登记状态";
  function refresh() {
    setPartial(false);
    setReview(false);
    setValidation("");
    setDraft(current => ({ ...current, confirmedReturned: false, targetType: "custom",
      definitionId: write.error?.definitionChanged ? "" : current.definitionId }));
    write.clear();
    preview.retry();
  }
  if (directory) return <StatusDirectory close={() => { setDirectory(false); refresh(); }} />;
  if (write.receipt) return <ActionDialog title="状态操作已完成" onClose={close} footer={<button className="desk-secondary" onClick={close}>完成</button>}>
    <p role="status" className="desk-note">已处理 {write.receipt.count} 台{data?.blocked.length ? `，另有 ${data.blocked.length} 台受限设备保留在已选清单` : ""}。</p>
    <MachineSummary rows={write.receipt.items} />
  </ActionDialog>;
  if (ids.length > 100) return <ActionDialog title={title} onClose={close} footer={<button className="desk-secondary" onClick={close}>返回选择</button>}>
    <p role="alert" className="stock-warning">已选 {ids.length} 台，每次最多处理 100 台，请减少选择。</p>
  </ActionDialog>;
  if (!data || !sameDevices(ids, [...data.eligible, ...data.blocked].map(row => row.id))) return <ActionDialog title={title} onClose={close} wide loading={preview.loading}>
    <RequestState message="正在逐台核查状态和占用…" error={data ? "设备预检结果不完整" : preview.error} retry={preview.retry} />
  </ActionDialog>;
  const { eligible, blocked } = data;
  if (!eligible.length || (blocked.length && !partial)) return <ActionDialog title="核对可处理设备" wide onClose={close} footer={<>
    <button className="desk-secondary" onClick={close}>返回选择</button>
    <button className="desk-secondary" onClick={refresh}>重新预检</button>
    {!!eligible.length && <button className="button button-primary work-action" onClick={() => setPartial(true)}>仅处理 {eligible.length} 台</button>}
  </>}>
    <div className="desk-caption"><strong>受限 {blocked.length} 台</strong><small>已选 {ids.length} 台</small></div>
    {blocked.map(row => <p className="stock-warning" key={row.id}>{row.sn || row.id} · {row.reason}</p>)}
    {!!eligible.length && <><h3 className="desk-lead inventory-subheading">可处理 {eligible.length} 台</h3><MachineSummary rows={eligible} /></>}
  </ActionDialog>;
  const mode = !undo && canRestore(eligible) ? draft.targetType === "warehouse" ? "恢复普通在库" : "转状态" : title;
  const back = () => {
    if (write.locked) return;
    if (review) setReview(false);
    else close();
  };
  const reviewDraft = () => {
    const issue = statusIssue(data, draft, undo);
    setValidation(issue);
    if (!issue) setReview(true);
  };
  const submit = async () => {
    const payload = statusPayload(data, draft, undo);
    const receipt = await write.submit(payload, result => result.count === eligible.length && sameDevices(payload.inventoryIds, result.inventoryIds)
      && sameDevices(payload.inventoryIds, result.items.map(item => item.id)));
    if (receipt) done(receipt.inventoryIds);
  };
  return <ActionDialog wide title={`${review ? "核对 · " : ""}${mode} · ${eligible.length} 台`} onClose={back} footer={<>
    {validation && <span role="alert" className="stock-warning">{validation}</span>}
    <button className="desk-secondary" disabled={write.locked} onClick={back}>{review ? "继续编辑" : "取消"}</button>
    {review ? <Submit write={write} label={`确认${mode}`} confirm={submit} />
      : <button className="button button-primary work-action" disabled={write.error?.conflict} onClick={reviewDraft}>核对信息</button>}
  </>}>
    <WriteError error={write.error} retry={refresh} />
    {!!blocked.length && <p className="stock-warning">本次仅处理 {eligible.length} 台，跳过 {blocked.length} 台受限设备。</p>}
    <MachineSummary rows={eligible} />
    {review ? <StatusReview draft={draft} preview={data} undo={undo} /> : <StatusFields draft={draft} preview={data} undo={undo}
      update={patch => { setDraft({ ...draft, ...patch }); setValidation(""); }} manage={() => setDirectory(true)} />}
  </ActionDialog>;
}
