import Link from "next/link";
import { Plus, Search, X } from "lucide-react";
import { useRef } from "react";
import { entryHref } from "../original-home/home-entries";

// A second input event can arrive before the router has rendered the last change.
export function updateInventoryFilters(changes: { warehouseId?: string; productType?: string; search?: string }) {
  const url = new URL(window.location.href);
  url.searchParams.delete("inventoryId");
  for (const [name, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  window.history.replaceState(null, "", url);
}

export function ListSearch({ value, placeholder, change }: {
  value: string; placeholder: string; change: (text: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div role="search" className="lookup-field list-search">
      <Search size={17} aria-hidden="true" />
      <input ref={input} value={value} placeholder={placeholder} aria-label={placeholder}
        onChange={event => change(event.target.value)} onKeyDown={event => {
          if (event.key === "Escape") change("");
        }} />
      {value && <button type="button" className="search-clear" aria-label="清空筛选" onClick={() => {
        change("");
        input.current?.focus();
      }}><X size={16} /></button>}
    </div>
  );
}

export function NewOrder() {
  return <Link className="button button-primary work-action" href={entryHref("purchase")}>
    <Plus size={17} aria-hidden="true" />新增采购单
  </Link>;
}
