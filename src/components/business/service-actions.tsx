import { type ReactNode } from "react";
import { usePageRoute } from "../original-home/page-route";
import { Plus, RotateCcw } from "lucide-react";
import { entryHref } from "../original-home/home-entries";
import { Choice } from "./WorkControls";
import { DateField } from "./DateField";
import { ListSearch } from "./ListTools";

type DeskEntry = "rental" | "service" | "serviceStock";
type Values = Record<string, string>;

export function useDesk(entry: DeskEntry) {
  const { params } = usePageRoute();
  const search = params.get("search") || "";
  const detail = entry === "rental" ? "orderKey" : "recordId";
  const selected = params.get(detail);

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
    return entryHref(entry, { ...options, [detail]: number, ...extra });
  }

  const close = () => update({ [detail]: "", sn: "", inventoryId: "", rentalId: "", saleId: "", action: "", panel: "" });
  return { entry, params, search, selected, update, href, close };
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
