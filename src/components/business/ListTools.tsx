import Link from "next/link";
import { ChevronLeft, ChevronRight, Plus, Search, X } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { resolveEntry } from "../original-home/home-entries";
import { useWorkPages } from "../original-home/WorkPages";
import { inventoryScope, type InventoryChange } from "./inventory-view";

// A second input event can arrive before the router has rendered the last change.
export function updateInventoryFilters(changes: InventoryChange) {
  const url = new URL(window.location.href);
  if (url.pathname === "/inventory" && !url.searchParams.has("status")) {
    url.searchParams.set("status", inventoryScope(url.searchParams).status);
  }
  // In the movement report the device is a filter, not a transient detail.
  if ("machineId" in changes || resolveEntry(url.pathname, url.searchParams) !== "history") {
    url.searchParams.delete("inventoryId");
  }
  if ("warehouseId" in changes || "dimension" in changes) url.searchParams.delete("group");
  if ("warehouseId" in changes || "dimension" in changes || "group" in changes) url.searchParams.delete("reportPage");
  if ("warehouseId" in changes || "brand" in changes) url.searchParams.delete("model");
  if (!("page" in changes || "reportPage" in changes || "dimension" in changes || "metric" in changes || "group" in changes)) url.searchParams.delete("page");
  for (const [name, value] of Object.entries(changes)) {
    url.searchParams.delete(name);
    if (Array.isArray(value)) value.forEach(option => url.searchParams.append(name, option));
    else if (value) url.searchParams.set(name, value);
  }
  if (url.href !== window.location.href) window.history.replaceState(null, "", url);
}

export function ListPages({ data, turn }: { data: { page: number; totalPages: number; total: number }; turn: (value: number) => void }) {
  return <div className="stock-pages">
    <span>共 {data.total} 条</span>
    <button type="button" className="icon-button" aria-label="上一页" disabled={data.page <= 1} onClick={() => turn(data.page - 1)}><ChevronLeft size={16} /></button>
    <span>{data.page} / {data.totalPages || 1}</span>
    <button type="button" className="icon-button" aria-label="下一页" disabled={data.page >= data.totalPages} onClick={() => turn(data.page + 1)}><ChevronRight size={16} /></button>
  </div>;
}

export function ListSearch({ value, placeholder, change, pasteBatch, clearLabel = "清空筛选" }: {
  value: string; placeholder: string; change: (text: string) => void; pasteBatch?: (text: string) => void; clearLabel?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(value);
  const [pending, startTransition] = useTransition();
  const [composing, setComposing] = useState(false);
  // Echo keystrokes immediately. Restore the URL value on back/forward and external resets.
  const displayed = pending || composing ? draft : value;

  function edit(text: string) {
    setDraft(text);
    startTransition(() => change(text));
  }

  return (
    <div role="search" className="lookup-field list-search">
      <Search size={17} aria-hidden="true" />
      <input ref={input} value={displayed} placeholder={placeholder} aria-label={placeholder}
        onPaste={event => {
          const text = event.clipboardData.getData("text/plain");
          if (!pasteBatch || !/[\n\r\t,，;；、]/.test(text.trim())) return;
          event.preventDefault();
          pasteBatch(text);
        }}
        onCompositionStart={event => {
          setDraft(event.currentTarget.value);
          setComposing(true);
        }}
        onCompositionEnd={event => {
          setComposing(false);
          edit(event.currentTarget.value);
        }}
        onChange={event => {
          if (composing) setDraft(event.target.value);
          else edit(event.target.value);
        }} onKeyDown={event => {
          if (event.key === "Escape" && displayed && !event.nativeEvent.isComposing) {
            event.preventDefault();
            edit("");
          }
        }} />
      {displayed && <button type="button" className="search-clear" aria-label={clearLabel} onClick={() => {
        edit("");
        input.current?.focus();
      }}><X size={16} /></button>}
    </div>
  );
}

export function NewOrder() {
  const { resume } = useWorkPages();
  return <Link className="button button-primary work-action" href={resume("purchase")} scroll={false}>
    <Plus size={17} aria-hidden="true" />新增采购单
  </Link>;
}
