import { Ellipsis } from "lucide-react";
import { useRef, useState } from "react";
import type { InventoryData } from "@/modules/inventory/read";
import { entries, groups, type EntryKey, type WorkTarget } from "../original-home/home-entries";
import { warehouseOptions } from "../original-home/inventory-totals";
import { IntentLink } from "../original-home/IntentLink";
import { WarehousePicker } from "../original-home/WarehousePicker";
import { useWorkPages } from "../original-home/WorkPages";
import { useSession } from "../original-home/SessionProvider";
import { useWarehouses, useWorkspaceData } from "../original-home/use-workspace-data";
import { updateInventoryFilters } from "./ListTools";
import { useInventoryPreview } from "./use-inventory-preview";

function PreviewWarehousePicker({ value }: { value: string }) {
  const rows = useInventoryPreview();
  const count = (warehouse: string) => rows.filter(item => item.destination === "在库" && (!warehouse || item.warehouse === warehouse)).length;
  return <WarehousePicker value={value} count={count} onChange={warehouseId => updateInventoryFilters({ warehouseId })} />;
}

function StockWarehousePicker({ value }: { value: string }) {
  const warehouses = useWarehouses();
  const { data } = useWorkspaceData<InventoryData>("/api/inventory?status=current_stock&pageSize=1");
  function count(id: string) {
    if (!data) return;
    return id ? data.warehouseStock.find(row => row.warehouseId === id)?.count ?? 0 : data.allWarehouseStock;
  }
  return <WarehousePicker warehouses={warehouses} value={value} count={count}
    onChange={warehouseId => updateInventoryFilters({ warehouseId })} />;
}

// The toolbar and form already link to these destinations.
const inlineLinks: Partial<Record<EntryKey, EntryKey[]>> = {
  inventory: ["analysis", "devices"],
  devices: ["analysis", "inventory"],
  analysis: ["inventory", "devices"],
  purchase: ["orders"],
  sale: ["records"],
  orders: ["purchase", "pending"],
  pending: ["purchase", "orders"],
};

export function WorkTools({ page }: { page: WorkTarget }) {
  const { resume } = useWorkPages();
  const { canOpen, user, testMode } = useSession();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const { entry } = page;
  const params = new URLSearchParams(page.href.split("?")[1]);
  const warehouse = warehouseOptions.find(name => name === params.get("warehouseId")) || "";
  const inventory = entry === "inventory" || entry === "devices";
  const preview = testMode && user?.role === "admin" && (entry === "history" || entry === "analysis");
  const group = groups.find(group => group.items.some(key => entry === key))!;
  const related = group.items.filter(key => key !== entry && canOpen(key) && !inlineLinks[entry]?.includes(key));
  return <>
    {inventory && <StockWarehousePicker value={params.get("warehouseId") || ""} />}
    {preview && <PreviewWarehousePicker value={warehouse} />}
    {!!related.length && <nav className="work-related" aria-label={`${group.title}相关入口`}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => {
        if (open && event.key === "Escape") {
          setOpen(false);
          toggle.current?.focus();
        }
      }}>
      <button ref={toggle} type="button" className="work-more" aria-expanded={open} aria-label="相关入口" title="相关入口"
        onClick={() => setOpen(!open)}><Ellipsis size={18} /></button>
      <div className="work-links" data-open={open}>
        {related.map(key => <IntentLink key={key} href={resume(key, preview && key === "history" ? warehouse : "")}
          onNavigate={() => setOpen(false)}>{entries[key].label}</IntentLink>)}
      </div>
    </nav>}
  </>;
}
