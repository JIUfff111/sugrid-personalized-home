"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Check, Copy, Plus, Printer, Settings2, Trash2 } from "lucide-react";
import { requestData } from "@/lib/workspace-api";
import type { LabelItem } from "@/modules/labels/read";
import {
  builtIn, designFrom, fieldKeys, printTemplate, type LabelDesign, type LabelElement, type LabelField, type LabelKey,
} from "@/modules/labels/templates";
import { entryHref } from "../original-home/home-entries";
import { usePageRoute } from "../original-home/page-route";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { InventoryLabels, labelMeasure, Tag } from "./InventoryLabels";
import { ActionDialog, Choice } from "./WorkControls";
import styles from "./settings-print.module.css";

const api = "/api/label-templates";
const sizes = ["60 × 40 mm", "80 × 50 mm"];
const fieldNames: Record<LabelKey, string> = {
  product: "品牌型号", config: "配置摘要", sn: "SN / IMEI", itemNumber: "设备编号",
  purchasePrice: "采购价", supplier: "供应商", inboundDate: "入库日期",
};
const alignments = { left: "左对齐", center: "居中", right: "右对齐" };
const lineStyles = { solid: "实线", dashed: "虚线", dotted: "点线" };
type Change = (changes: Partial<LabelDesign>) => void;
type Operation = "新建模板" | "复制模板" | "设为默认" | "删除模板" | "放弃修改";

function linkTo(template: LabelDesign) {
  return entryHref("print", { templateId: template.id, templateName: template.templateName });
}

function Paper({ design, change }: { design: LabelDesign; change: Change }) {
  return <>
    <label>纸张尺寸<Choice label="纸张尺寸" options={sizes} value={sizes[design.width === 60 ? 0 : 1]}
      onChange={value => change(value === sizes[0] ? { width: 60, height: 40 } : { width: 80, height: 50 })} /></label>
    <label>打印方向<Choice label="打印方向" options={["横向", "纵向"]} value={design.orientation === "portrait" ? "纵向" : "横向"}
      onChange={value => change({ orientation: value === "纵向" ? "portrait" : "landscape" })} /></label>
  </>;
}

function Numeric({ label, value, min = 0, max = 100, change }: {
  label: string; value: number; min?: number; max?: number; change: (value: number) => void;
}) {
  return <label>{label}<input type="number" step="any" required min={min} max={max} inputMode="decimal"
    value={Number.isFinite(value) ? value : ""} onChange={event => change(event.currentTarget.valueAsNumber)} /></label>;
}

function Properties({ initial, free, onClose, apply }: {
  initial: LabelField | LabelElement; free: boolean; onClose: () => void; apply: (next: LabelField | LabelElement) => void;
}) {
  const [item, set] = useState(initial);
  const [error, setError] = useState("");
  const field = "key" in item;
  const title = field ? fieldNames[item.key] : item.type === "line" ? "分隔线" : "条码";
  const x = item.x ?? 4;
  const y = item.y ?? (field ? Math.min(92, 4 + item.order * 15) : 0);
  function save() {
    const validPosition = x >= 0 && y >= 0 && x <= 100 && y <= 100;
    if (!validPosition || (!field && !(item.width >= 0.1 && item.height >= 0.1 && x + item.width <= 100 && y + item.height <= 100))) {
      setError("位置与尺寸按纸张百分比填写，请保持在纸张范围内");
      return;
    }
    const font = field ? item.fontSize : item.style.fontSize ?? 7;
    if (!(font >= 6 && font <= 24) || (field && !Number.isInteger(font))) return setError(field ? "字号须为 6 至 24 的整数" : "字号须在 6 至 24 之间");
    if (!field && item.type === "line") {
      const thickness = item.style.strokeWidth ?? 1;
      if (!(thickness >= 0.25 && thickness <= 12)) return setError("线宽须在 0.25 至 12 之间");
    }
    apply(item);
    onClose();
  }
  return <ActionDialog title={title} onClose={onClose} footer={<>
    <button className="desk-secondary" onClick={onClose}>取消</button>
    <button className="button button-primary work-action" onClick={save}>应用</button>
  </>}>
    <div className="desk-fields">
      {free && <>
        <Numeric label="左边距 (%)" value={x} change={value => set({ ...item, x: value, y })} />
        <Numeric label="上边距 (%)" value={y} change={value => set({ ...item, x, y: value })} />
      </>}
      {field ? <>
        <Numeric label="字号" min={6} max={24} value={item.fontSize} change={fontSize => set({ ...item, fontSize })} />
        <label>对齐方式<Choice label="对齐方式" options={Object.values(alignments)} value={alignments[item.align]}
          onChange={value => set({ ...item, align: value === "居中" ? "center" : value === "左对齐" ? "left" : "right" })} /></label>
      </> : <>
        <Numeric label="宽度 (%)" min={0.1} value={item.width} change={width => set({ ...item, width })} />
        <Numeric label="高度 (%)" min={0.1} value={item.height} change={height => set({ ...item, height })} />
        {item.type === "line" ? <>
          <label>线型<Choice label="线型" options={Object.values(lineStyles)} value={lineStyles[item.style.lineStyle ?? "solid"]}
            onChange={value => set({ ...item, style: { ...item.style, lineStyle: value === "实线" ? "solid" : value === "虚线" ? "dashed" : "dotted" } })} /></label>
          <Numeric label="线宽" min={0.25} max={12} value={item.style.strokeWidth ?? 1}
            change={strokeWidth => set({ ...item, style: { ...item.style, strokeWidth } })} />
        </> : <>
          <label>绑定字段<Choice label="绑定字段" options={fieldKeys.map(key => fieldNames[key])} value={fieldNames[item.contentKey]}
            onChange={value => set({ ...item, contentKey: fieldKeys.find(key => fieldNames[key] === value)! })} /></label>
          <Numeric label="条码下方字号" min={6} max={24} value={item.style.fontSize ?? 7}
            change={fontSize => set({ ...item, style: { ...item.style, fontSize } })} />
          <div className="desk-wide settings-access"><label><input className="desk-check" type="checkbox" checked={item.style.showText !== false}
            onChange={event => set({ ...item, style: { ...item.style, showText: event.target.checked } })} />显示条码原文</label></div>
        </>}
      </>}
    </div>
    {error && <p role="alert" className="stock-warning">{error}</p>}
  </ActionDialog>;
}

function Format({ design, change }: { design: LabelDesign; change: Change }) {
  const [selection, select] = useState<LabelField | LabelElement>();
  const { fields, elements, layoutMode } = design;
  const free = layoutMode === "free";
  function move(index: number, offset: number) {
    const next = fields.slice();
    next.splice(index + offset, 0, next.splice(index, 1)[0]);
    change({ fields: next.map((field, order) => ({ ...field, order })) });
  }
  function update(item: LabelField | LabelElement) {
    if ("key" in item) change({ fields: fields.map(field => field.key === item.key ? item : field) });
    else if (elements.some(shape => shape.id === item.id)) change({ elements: elements.map(shape => shape.id === item.id ? item : shape) });
    else change({ elements: [...elements, item] });
  }
  function add(element: LabelElement) {
    let index = elements.length + 1;
    while (elements.some(shape => shape.id === `element-${index}`)) index++;
    select({ ...element, id: `element-${index}` });
  }
  return <div className="settings-format">
    <div className="desk-fields">
      <label className="desk-wide">模板名称<input value={design.templateName} maxLength={40} onChange={event => change({ templateName: event.target.value })} /></label>
      <Paper design={design} change={change} />
      <label>排版方式<Choice label="排版方式" options={["自由定位", "按顺序排列"]} value={free ? "自由定位" : "按顺序排列"}
        onChange={value => change({ layoutMode: value === "自由定位" ? "free" : "flow" })} /></label>
      {!free && <Numeric label="行距 (mm)" value={design.fieldGap} max={8} change={fieldGap => change({ fieldGap })} />}
    </div>
    <h3>标签字段 <small>{fields.filter(item => item.visible).length} 项显示</small></h3>
    <ul>{fields.map((field, index) => {
      const name = fieldNames[field.key];
      return <li key={field.key}>
        <label><input type="checkbox" className="desk-check" checked={field.visible}
          onChange={event => update({ ...field, visible: event.target.checked })} />{name}</label>
        <button type="button" aria-label={`设置${name}`} onClick={() => select(field)}><Settings2 size={15} /></button>
        {!free && <>
          <button type="button" aria-label={`上移${name}`} disabled={!index} onClick={() => move(index, -1)}><ArrowUp size={15} /></button>
          <button type="button" aria-label={`下移${name}`} disabled={index === fields.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15} /></button>
        </>}
      </li>;
    })}</ul>
    {free && <>
      <h3>条码与线条</h3>
      <ul>{elements.map(element => {
        const name = element.type === "line" ? "分隔线" : `条码 · ${fieldNames[element.contentKey]}`;
        return <li key={element.id}><span className={styles.shape}>{name}</span>
          <button type="button" aria-label={`设置${name}`} onClick={() => select(element)}><Settings2 size={15} /></button>
          <button type="button" aria-label={`移除${name}`} onClick={() => change({ elements: elements.filter(shape => shape.id !== element.id) })}><Trash2 size={15} /></button>
        </li>;
      })}</ul>
      <div className={styles.add}>
        <button className="work-tool" disabled={elements.length >= 100} onClick={() => add(builtIn.elements[1])}><Plus size={15} />条码</button>
        <button className="work-tool" disabled={elements.length >= 100} onClick={() => add(builtIn.elements[0])}><Plus size={15} />分隔线</button>
      </div>
    </>}
    {selection && <Properties initial={selection} free={free} onClose={() => select(undefined)} apply={update} />}
  </div>;
}

function Proof({ design, dirty }: { design: LabelDesign; dirty: boolean }) {
  const { data, error, retry } = useWorkspaceData<LabelItem>(`${api}?sample=1`);
  const [measure, setMeasure] = useState<Awaited<ReturnType<typeof labelMeasure>>>();
  const [failure, setFailure] = useState("");
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!data) return;
    let active = true;
    labelMeasure([data]).then(next => {
      if (active) { setMeasure(() => next); setFailure(""); }
    }).catch(() => { if (active) setFailure("无法加载标签字体"); });
    return () => { active = false; };
  }, [data]);
  const template = printTemplate(design);
  const invalidCode = template.elements.some(shape => shape.type === "barcode" && !data?.barcodes[shape.key]);
  const disabled = dirty || !data?.id || !!failure || !measure;
  return <div className="settings-proof">
    <div className={styles.proof}>
      <div className="settings-bar"><h2>实时预览</h2>
        <button className="desk-secondary" disabled={disabled} onClick={() => setPrinting(true)}><Printer size={16} />测试打印</button>
      </div>
      <div className="settings-board">
        {error || failure ? <div className="work-empty" role="alert">{error || failure}<button onClick={retry}>重新读取</button></div>
          : !data || !measure ? <p role="status">正在准备版面…</p>
          : <div className={`settings-paper ${styles.paper}`} data-large={design.width === 80} data-portrait={design.orientation === "portrait"}>
            <Tag item={data} template={template} measure={measure} />
          </div>}
      </div>
      <div className="settings-bar desk-note"><span>{data?.id ? data.values.sn : "版式校样"}</span><span>{template.width} × {template.height} mm</span></div>
      {data && <div className="desk-note" role="status">
        {!data.id ? "暂无可用于试打的库存设备。" : dirty ? "保存模板后可用当前设备试打。" : data.values.product}
      </div>}
      {data && invalidCode && <p className="stock-warning">当前设备的条码字段为空或无法编码，请检查绑定字段。</p>}
      {printing && data?.id && <InventoryLabels ids={[data.id]} templateId={design.id} onClose={() => setPrinting(false)} />}
    </div>
  </div>;
}

function Designer({ templateId }: { templateId?: string }) {
  const router = useRouter();
  const { page } = usePageRoute();
  const { finish } = useWorkPages();
  const { data = [], error, retry, loading } = useWorkspaceData<LabelDesign[]>(api);
  const [edit, setEdit] = useState<LabelDesign>();
  const [pending, setPending] = useState<{ action: Operation; target?: LabelDesign }>();
  const action = pending?.action;
  const [copy, setCopy] = useState<LabelDesign>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [message, setMessage] = useState("");
  const saved = templateId ? data.find(row => row.id === templateId) : data[0];
  const design = edit ?? saved;
  const dirty = !!edit && JSON.stringify(edit) !== JSON.stringify(saved);
  const stale = dirty && !loading && !error && (saved?.id !== edit?.id || saved?.updatedAt !== edit?.updatedAt);
  usePageChanges(dirty || !!copy || busy);

  function change(patch: Partial<LabelDesign>) {
    if (!design) return;
    setEdit({ ...design, ...patch });
    setFailure("");
    setMessage("");
  }
  function open(operation?: Operation) {
    if (busy) return;
    setFailure("");
    setMessage("");
    setPending(operation ? { action: operation, target: design } : undefined);
    if (operation === "新建模板") setCopy({ ...builtIn, templateName: "", isDefault: false });
    else if (operation === "复制模板" && design) setCopy({ ...design, templateName: `${design.templateName.slice(0, 37)} 副本`, isDefault: false });
    else setCopy(undefined);
  }
  async function save() {
    if (busy) return;
    if (action === "放弃修改") {
      setEdit(undefined);
      open();
      retry();
      return;
    }
    const source = copy ?? pending?.target ?? design;
    if (!source) return;
    if (!source.templateName.trim()) return setFailure("请输入模板名称");
    if (!designFrom(source)) return setFailure("请检查行距、字段和条码，至少保留一项可打印内容");
    const remove = action === "删除模板";
    const method = remove ? "DELETE" : copy ? "POST" : "PATCH";
    const params = new URLSearchParams({ id: source.id, updatedAt: source.updatedAt });
    const body = action === "设为默认" ? { id: source.id, updatedAt: source.updatedAt, action: "setDefault" } : source;
    setBusy(true);
    setFailure("");
    setMessage("");
    try {
      const result = await requestData<LabelDesign>(remove ? `${api}?${params}` : api, {
        method, headers: { "Content-Type": "application/json" }, body: remove ? undefined : JSON.stringify(body),
      });
      setPending(undefined);
      setCopy(undefined);
      if (!copy) setEdit(undefined);
      if (remove) return finish(page.id, entryHref("print"));
      setMessage(`已保存「${result.templateName}」`);
      retry();
      if (window.location.pathname + window.location.search !== page.href) return;
      if (copy) router.push(linkTo(result), { scroll: false });
      else if (templateId && result.templateName !== saved?.templateName) router.replace(linkTo(result), { scroll: false });
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : "模板保存失败，请重试");
    } finally { setBusy(false); }
  }
  return <>
    <div className="work-toolbar settings-bar">
      <nav className={`work-tabs ${styles.tabs}`} aria-label="标签模板">
        {data.map(row => <Link key={row.id} href={row.isDefault && !templateId ? entryHref("print") : linkTo(row)}
          scroll={false} aria-current={design?.id === row.id ? "page" : undefined}>{row.templateName}{row.isDefault && <small>默认</small>}</Link>)}
      </nav>
      <div className="desk-actions">
        <button className="work-tool" disabled={busy || loading} onClick={() => open("新建模板")}><Plus size={15} />新建模板</button>
        {design && <>
          <button className="work-tool" disabled={busy} onClick={() => open("复制模板")}><Copy size={15} />复制模板</button>
          <button className="button button-primary work-action" disabled={busy || !dirty || stale} onClick={save}>{busy ? "处理中…" : "保存模板"}</button>
        </>}
      </div>
    </div>
    {message && <p className={`work-count ${styles.message}`} role="status"><Check size={15} />{message}</p>}
    {error && <div className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button></div>}
    {loading && !design && <p className="work-count" role="status">正在读取标签模板…</p>}
    {!loading && !error && !design && <div className="work-empty" role="alert">{templateId ? "所选模板不存在或格式无效。" : "暂无有效模板，请新建模板。"}
      {templateId && <Link href={entryHref("print")}>返回默认模板</Link>}</div>}
    {!action && (failure || stale) && <p className="work-count stock-warning" role="alert">{failure || "模板已变化，可复制当前修改或放弃修改后重新读取。"}</p>}
    {design && <>
      <div className="settings-designer" inert={busy}>
        <Format design={design} change={change} />
        <Proof design={design} dirty={dirty} />
      </div>
      <div className={`settings-bar ${styles.footer}`}>
        <span className="desk-note">{dirty ? "有未保存的修改" : design.isDefault ? "当前默认模板" : design.templateName}</span>
        <div className="desk-actions">
          {dirty ? <button className="work-tool" disabled={busy} onClick={() => open("放弃修改")}>放弃修改</button>
            : !design.isDefault && <>
              <button className="work-tool" disabled={busy} onClick={() => open("设为默认")}>设为默认</button>
              <button className="work-tool" disabled={busy} onClick={() => open("删除模板")}><Trash2 size={15} />删除模板</button>
            </>}
        </div>
      </div>
    </>}
    {action && <ActionDialog title={action} onClose={() => open()} footer={<>
      <button className="desk-secondary" disabled={busy} onClick={() => open()}>取消</button>
      <button className="button button-primary work-action" disabled={busy} onClick={save}>{busy ? "处理中…" : copy ? "创建并打开" : action}</button>
    </>}>
      {copy ? <div className="desk-fields" inert={busy}>
        <label className="desk-wide">模板名称<input value={copy.templateName} maxLength={40} placeholder="输入模板名称"
          onChange={event => setCopy({ ...copy, templateName: event.target.value })} /></label>
        <Paper design={copy} change={patch => setCopy({ ...copy, ...patch })} />
        <div className="settings-access desk-wide"><label><input className="desk-check" type="checkbox" checked={copy.isDefault}
          onChange={event => setCopy({ ...copy, isDefault: event.target.checked })} />设为默认模板</label></div>
      </div> : <p>{action === "设为默认" ? `今后打印库存标签时优先使用「${pending?.target?.templateName}」。`
        : action === "删除模板" ? `确认删除「${pending?.target?.templateName}」？` : "放弃这次修改并重新读取已保存的模板？"}</p>}
      {failure && <p className="stock-warning" role="alert">{failure}</p>}
    </ActionDialog>}
  </>;
}

export function LabelDesigner() {
  const { page, params } = usePageRoute();
  const { finish, resume, state } = useWorkPages();
  const templateId = params.get("templateId") || undefined;
  if (page.id === "print-preview") {
    const ids = new Set(params.get("ids")?.split(",").map(id => id.trim()).filter(Boolean));
    const previous = state.pages.find(other => other.id !== page.id);
    return <InventoryLabels ids={[...ids]} templateId={templateId} autoPrint={params.get("autoPrint") === "1"}
      onClose={() => finish(page.id, previous?.href ?? resume("inventory"))} />;
  }
  return <Designer key={templateId} templateId={templateId} />;
}
