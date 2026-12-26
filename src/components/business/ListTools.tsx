import Link from "next/link";
import { Plus, Search, X } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { entryHref } from "../original-home/home-entries";

// A second input event can arrive before the router has rendered the last change.
type InventoryFilter = "warehouseId" | "productType" | "search" | "destination" | "dimension" | "metric" | "group";

export function updateInventoryFilters(changes: Partial<Record<InventoryFilter, string>>) {
  const url = new URL(window.location.href);
  url.searchParams.delete("inventoryId");
  if ("warehouseId" in changes || "dimension" in changes) url.searchParams.delete("group");
  for (const [name, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  if (url.href !== window.location.href) window.history.replaceState(null, "", url);
}

export function ListSearch({ value, placeholder, change }: {
  value: string; placeholder: string; change: (text: string) => void;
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
          if (event.key === "Escape" && !event.nativeEvent.isComposing) edit("");
        }} />
      {displayed && <button type="button" className="search-clear" aria-label="清空筛选" onClick={() => {
        edit("");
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
