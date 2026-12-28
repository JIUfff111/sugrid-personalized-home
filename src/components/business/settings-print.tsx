import Link from "next/link";
import { usePageRoute } from "../original-home/page-route";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Copy, Plus, Printer } from "lucide-react";
import { entryHref, labelPages } from "../original-home/home-entries";
import { archives, type Device } from "../original-home/inventory-totals";
import { useInventoryPreview } from "./use-inventory-preview";
import { inbound } from "./DeviceActions";
import { Choice } from "./WorkControls";
import { ActionReview, Preview } from "./settings-actions";

const sizes = ["60 × 40 mm", "80 × 50 mm"];
const templates = [
  { ...labelPages.device, size: sizes[0], fields: ["品牌型号", "配置摘要", "条码", "SN / IMEI", "编号"] },
  { ...labelPages.serial, size: sizes[1], fields: ["编号", "条码", "SN / IMEI"] },
];
const fieldNames = ["品牌型号", "配置摘要", "条码", "SN / IMEI", "编号", "采购价", "供应商", "入库日期"];
type Template = (typeof templates)[number];

function LabelPaper({ device, fields, size, portrait = false }: {
  device: Device; fields: string[]; size: string; portrait?: boolean;
}) {
  const { date, supplier } = inbound(device);
  const values: Record<string, string> = {
    品牌型号: device.model, 配置摘要: device.spec, "SN / IMEI": device.sn, 编号: device.code,
    采购价: `¥${device.cost.toLocaleString("zh-CN")}`, 供应商: supplier, 入库日期: date,
  };
  return <div className="settings-paper" data-large={size === sizes[1]} data-portrait={portrait}>
    <div aria-label={`${device.code} 标签`} role="group">
      {fields.map(name => name === "条码" ? <div className="settings-bars" key={name} role="img" aria-label="条码示意" />
        : <span key={name} data-field={name}>{values[name]}</span>)}
      {!fields.length && <span>请选择标签字段</span>}
    </div>
  </div>;
}

function PrintPreview({ ids, template, templateId }: { ids: string[]; template?: Template; templateId: string }) {
  const { resume } = useWorkPages();
  const inventory = useInventoryPreview();
  const list = ids.map(code => inventory.find(item => item.code === code));
  const missing = ids.filter((_, index) => !list[index]);
  return <>
    <div className="work-toolbar settings-bar">
      <h2>{template ? `${template.name} · ${template.size}` : "标签预览"}</h2>
      <div className="desk-actions">
        <Link href={entryHref("print", { templateId: template?.id || "" })} className="work-tool"><ArrowLeft size={16} />返回设计</Link>
        <Link href={resume("inventory")} scroll={false} className="desk-secondary">在库清单</Link>
      </div>
    </div>
    {!template && <p className="work-count" role="status">未找到模板 {templateId}，请返回设计选择可用模板。</p>}
    {!ids.length && <p className="work-count" role="status">尚未选择设备，请从在库清单选择设备。</p>}
    {!!missing.length && <p className="work-count settings-missing" role="status">未找到设备 {missing.join("、")}，请核对编号。</p>}
    {template && !missing.length && list.some(Boolean) && <div className="settings-print-run">
      {list.map(device => device && <figure key={device.code}>
        <LabelPaper device={device} fields={template.fields} size={template.size} />
        <figcaption>{device.code}　{device.warehouse}</figcaption>
      </figure>)}
    </div>}
  </>;
}

function Designer({ template }: {template: Template}) {
  const [size, setSize] = useState(template.size);
  const [direction, setDirection] = useState("横向");
  const [fields, setFields] = useState(template.fields);
  usePageChanges(size !== template.size || direction !== "横向" || fields.join() !== template.fields.join());
  const [action, setAction] = useState("");
  const close = () => setAction("");
  const sample = archives[0];
  const paper = <LabelPaper device={sample} fields={fields} size={size} portrait={direction === "纵向"} />;
  const fieldList = [...fields, ...fieldNames.filter(name => !fields.includes(name))];

  function move(index: number, offset: number) {
    const next = fields.slice();
    next.splice(index + offset, 0, next.splice(index, 1)[0]);
    setFields(next);
  }

  return <>
    <div className="work-toolbar settings-bar">
      <nav className="work-tabs" aria-label="标签模板">{templates.map(item => (
        <Link key={item.id} href={entryHref("print", { templateId: item.id })} aria-current={template === item ? "page" : undefined}>
          {item.name}
        </Link>
      ))}</nav>
      <div className="desk-actions">
        <button type="button" className="work-tool" onClick={() => setAction("新建模板")}><Plus size={15} />新建模板</button>
        <button type="button" className="work-tool" onClick={() => setAction("复制模板")}><Copy size={15} />复制模板</button>
        <button type="button" className="button button-primary work-action" onClick={() => setAction("保存模板")}>保存模板</button>
      </div>
    </div>
    <div className="settings-designer">
      <div className="settings-format">
        <div className="desk-fields">
          <label>纸张尺寸<Choice label="纸张尺寸" options={sizes} value={size} onChange={setSize} /></label>
          <label>打印方向<Choice label="打印方向" options={["横向", "纵向"]} value={direction} onChange={setDirection} /></label>
        </div>
        <h3>标签字段 <small>{fields.length} 项显示</small></h3>
        <ul>{fieldList.map((name, index) => <li key={name}>
          <label><input type="checkbox" className="desk-check" checked={fields.includes(name)} onChange={event => {
            setFields(event.target.checked ? [...fields, name] : fields.filter(field => field !== name));
          }} />{name}</label>
          {index < fields.length && <>
            <button type="button" aria-label={`上移${name}`} disabled={!index} onClick={() => move(index, -1)}><ArrowUp size={15} /></button>
            <button type="button" aria-label={`下移${name}`} disabled={index === fields.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15} /></button>
          </>}
        </li>)}</ul>
      </div>
      <div className="settings-proof">
        <div className="settings-bar"><h2>实时预览</h2>
          <button type="button" className="desk-secondary" onClick={() => setAction("测试打印")}><Printer size={16} />测试打印</button>
        </div>
        <div className="settings-board">{paper}</div>
        <div className="settings-bar desk-note"><span>{sample.code}　{sample.model}</span><span>{size}　{direction}</span></div>
      </div>
    </div>
    {(action === "新建模板" || action === "复制模板") ? <ActionReview title={action} onClose={close}>
      <label className="desk-wide">模板名称<input name="模板名称" placeholder="输入模板名称" defaultValue={action === "复制模板" ? `${template.name} 副本` : ""} /></label>
      <label>纸张尺寸<Choice label="纸张尺寸" options={sizes} name="纸张尺寸" defaultValue={size} /></label>
      <label>方向<Choice label="方向" options={["横向", "纵向"]} name="方向" defaultValue={direction} /></label>
    </ActionReview> : action && <Preview title={action} onClose={close}>
      <p>{template.name}　{size}　{direction}</p>
      <div className="settings-board">{paper}</div>
    </Preview>}
  </>;
}

export function LabelDesigner() {
  const { page, params } = usePageRoute();
  const templateId = params.get("templateId") || templates[0].id;
  const template = templates.find(item => item.id === templateId);
  if (page.id === "print-preview") {
    const ids = new Set(params.get("ids")?.split(",").map(code => code.trim()).filter(Boolean));
    return <PrintPreview ids={[...ids]} template={template} templateId={templateId} />;
  }
  return <Designer key={templateId} template={template ?? templates[0]} />;
}
