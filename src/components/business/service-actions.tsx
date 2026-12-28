import { useId, useState, type ReactNode } from "react";
import { usePageRoute } from "../original-home/page-route";
import { Plus, RotateCcw } from "lucide-react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { ActionDialog, Choice } from "./WorkControls";
import { DateField } from "./DateField";
import { ListSearch } from "./ListTools";

type DeskEntry = "rental" | "service" | "serviceStock";
type Values = Record<string, string>;

export function useDesk(entry: DeskEntry) {
  const { params } = usePageRoute();
  const search = params.get("search") || "";
  const detail = entry === "rental" ? "orderKey" : "recordId";
  const selected = params.get(detail)?.replace(/^(order|legacy):/, "");

  function update(changes: Values, push = false) {
    const url = new URL(window.location.href);
    if ("search" in changes) url.searchParams.delete("page");
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href === window.location.href) return;
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }

  function href(number: string, extra: Values = {}) {
    const options = Object.fromEntries(params);
    const key = entry === "rental" ? `order:${number}` : number;
    return entryHref(entry, { ...options, [detail]: key, ...extra });
  }

  const close = () => update({ [detail]: "", sn: "", inventoryId: "", saleId: "", action: "", panel: "" });
  const matches = (...values: (string | undefined)[]) => findText(search, ...values);
  return { entry, params, search, selected, update, href, close, matches };
}

export function findText(query: string, ...values: (string | undefined)[]) {
  const term = query.trim().toLowerCase();
  return values.some(value => value?.toLowerCase().includes(term));
}

export function Filter({ label, value, options, change }: {
  label: string; value: string; options: Values; change: (value: string) => void;
}) {
  const labels = Object.values(options);
  return <Choice label={label} value={options[value] || labels[0]} options={labels}
    onChange={choice => change(Object.keys(options)[labels.indexOf(choice)])} />;
}

export function Toolbar({ desk, tabs, current, change, placeholder, create, children, clear }: {
  desk: ReturnType<typeof useDesk>; tabs: Values; current: string; change: (tab: string) => void;
  placeholder: string; create?: () => void; children: ReactNode; clear: () => void;
}) {
  const rental = desk.entry === "rental";
  return <div className="svc-toolbar">
    <div className="svc-tools">
      <div className="work-tabs" role="group" aria-label={rental ? "显示方式" : "工单范围"}>
        {Object.entries(tabs).map(([key, label]) => <button key={key} type="button" aria-pressed={current === key}
          onClick={() => change(key)}>{label}</button>)}
      </div>
      <ListSearch value={desk.search} change={search => desk.update({ search })} placeholder={placeholder} />
      {create && <button type="button" className="button button-primary work-action" onClick={create}><Plus size={16} />{rental ? "新增租赁" : "新增售后"}</button>}
    </div>
    <div className="svc-filters">{children}<button type="button" className="svc-link" onClick={clear}><RotateCcw size={14} />重置</button></div>
  </div>;
}

export function Results({ count, unit, clear }: { count: number; unit: string; clear: () => void }) {
  if (count) return <p className="work-count" aria-live="polite">共 {count} {unit}</p>;
  return <div className="work-empty" role="status">没有符合条件的记录<button type="button" onClick={clear}>清空筛选</button></div>;
}

export function MissingRecord({ entry }: { entry: DeskEntry }) {
  return <div className="work-empty" role="status">未找到关联单据。 <IntentLink className="svc-link" href={entryHref(entry)}>返回清单</IntentLink></div>;
}

export function Field({ label, name = label, value, kind = "text", wide = false, placeholder }: {
  label: string; name?: string; value?: string; kind?: "money" | "date" | "text" | "note" | "fixed"; wide?: boolean; placeholder?: string;
}) {
  let control: ReactNode;
  if (kind === "date") control = <DateField name={name} label={name} defaultValue={value} />;
  else if (kind === "note") control = <textarea rows={2} name={name} defaultValue={value} placeholder={placeholder} />;
  else control = <input name={name} aria-label={name} defaultValue={value} readOnly={kind === "fixed"}
    inputMode={kind === "money" ? "decimal" : undefined} placeholder={placeholder || (kind === "money" ? "0.00" : "")} />;
  return <label className={wide || kind === "note" ? "desk-wide" : undefined}>{label}{kind === "money" && "（元）"}{control}</label>;
}

export function Pick({ label, options, value, change }: {
  label: string; options: readonly string[]; value?: string; change?: (value: string) => void;
}) {
  return <label>{label}<Choice name={label} label={label} options={options} defaultValue={value ?? options[0]} onChange={change} /></label>;
}

export function useSelection(initial: string[]) {
  const [selected, setSelected] = useState(initial);
  function toggle(id: string) {
    setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  }
  return { selected, toggle, setSelected };
}

export function ServiceReview({ title, summary, wide, onClose, children, check, result, onFinish }: {
  title: string; summary: ReactNode; wide?: boolean; onClose: () => void; children: ReactNode;
  check?: (data: FormData) => string; result?: (data: FormData) => ReactNode;
  onFinish?: (data: FormData) => void;
}) {
  const id = useId();
  const [error, setError] = useState("");
  const [review, setReview] = useState<FormData>();
  return <ActionDialog title={review ? `核对信息 · ${title}` : title} onClose={onClose} wide={wide} footer={review ? <>
    <button type="button" className="desk-secondary" onClick={() => setReview(undefined)}>继续编辑</button>
    <button type="button" className="button button-primary work-action" onClick={() => onFinish ? onFinish(review) : onClose()}>{onFinish ? "确认演示" : "结束预览"}</button>
  </> : <>
    {error && <p role="alert" className="svc-error">{error}</p>}
    <button type="button" className="desk-secondary" onClick={onClose}>取消</button>
    <button type="submit" form={id} className="button button-primary work-action">核对信息</button>
  </>}>
    {summary}
    <form id={id} hidden={!!review} autoComplete="off" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const message = check?.(data) || "";
      setError(message);
      if (!message) setReview(data);
    }}>
      {children}
    </form>
    {review && <>
      {result?.(review)}
      <dl className="desk-summary">{Array.from(review).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value).trim() || "未填写"}</dd></div>)}</dl>
      <p className="desk-note" role="status">{onFinish ? "演示结果保留到刷新页面。" : "仅供核对，结束预览后返回。"}</p>
    </>}
  </ActionDialog>;
}
