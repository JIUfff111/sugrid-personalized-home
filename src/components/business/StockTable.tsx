import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, ChevronUp, CircuitBoard, Laptop, Smartphone, Tablet } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { InventoryItem } from "@/modules/inventory/read";
import { useSession } from "../original-home/SessionProvider";
import { inventoryCapability } from "./inventory-view";
import { ActionDialog, Choice } from "./WorkControls";
import {
  checkWidth, clampWidth, columnDefinitions, columnGroups, columnLayout, defaultSettings, detailWidth, restoreColumns,
  maxFrozen, maxWidth, minWidth, swapColumns, toggleColumn, visibleColumns,
  type ColumnKey, type StockColumn, type StockTableSettings,
} from "./stock-columns";

type SortKey = "cost" | "date";
export type StockTableProps = {
  rows: InventoryItem[];
  selected: string[];
  onSelect: (id: string) => void;
  onSelectAll: (checked: boolean) => void;
  onOpen: (item: InventoryItem) => void;
  settingsOpen: boolean;
  closeSettings: () => void;
  sort: { key?: SortKey; ascending: boolean };
  sortBy: (key: SortKey) => void;
};

const densityNames = { compact: "紧凑", normal: "常规", comfortable: "宽松" };
const freezeNames = { none: "不冻结", left: "左侧", right: "右侧" };
const sortKeys: Partial<Record<ColumnKey, SortKey>> = { purchasePrice: "cost", inbound: "date", inboundDate: "date" };
const summaryKeys = visibleColumns(defaultSettings.columns).map(column => column.key);
const typeIcons: Record<string, typeof Laptop> = { 手机: Smartphone, 平板电脑: Tablet, 显卡: CircuitBoard };

function ColumnDialog({ settings, onClose, onApply }: {
  settings: StockTableSettings;
  onClose: () => void;
  onApply: (draft: StockTableSettings) => void;
}) {
  const [draft, setDraft] = useState(settings);
  const visible = visibleColumns(draft.columns);
  const frozen = visible.filter(column => column.freeze !== "none").length;
  const showCost = settings.columns.some(column => column.key === "purchasePrice");

  function update(key: ColumnKey, patch: Partial<Pick<StockColumn, "freeze" | "width">>) {
    setDraft(current => ({ ...current, columns: current.columns.map(column => column.key === key ? { ...column, ...patch } : column) }));
  }

  function field(key: ColumnKey) {
    const checked = visible.some(column => column.key === key);
    return <label key={key}>
      <input type="checkbox" className="desk-check" checked={checked} disabled={checked && visible.length === 1}
        onChange={() => setDraft({ ...draft, columns: toggleColumn(draft.columns, key) })} />
      {columnDefinitions[key].label}
    </label>;
  }

  return <ActionDialog title="表格设置" wide onClose={onClose} footer={<>
    <button type="button" className="work-tool ledger-reset" onClick={() => setDraft(restoreColumns(null, showCost))}>恢复默认</button>
    <button type="button" className="desk-secondary" onClick={onClose}>取消</button>
    <button type="button" className="button button-primary work-action" onClick={() => onApply(draft)}>应用设置</button>
  </>}>
    <div className="ledger-density" role="group" aria-label="行高">
      <strong>行高</strong>
      {(Object.keys(densityNames) as StockTableSettings["density"][]).map(density =>
        <button key={density} type="button" aria-pressed={draft.density === density}
          onClick={() => setDraft({ ...draft, density })}>{densityNames[density]}</button>)}
    </div>
    <div className="ledger-config">
      <section className="ledger-fields">
        <h3>显示字段</h3>
        <p className="desk-note">选明细可替换同组汇总，至少保留一列。</p>
        {columnGroups.filter(group => showCost || group.summary !== "purchasePrice").map(({ summary, details }) => <div key={summary}>
          {field(summary)}
          {details.length > 0 && <div>{details.map(field)}</div>}
        </div>)}
      </section>
      <section className="ledger-order">
        <h3>列顺序与冻结 <small>已选 {visible.length} 列</small></h3>
        <p className="desk-note">列宽 {minWidth}–{maxWidth} px，左右共可冻结 {maxFrozen} 列，已冻结 {frozen} 列。</p>
        <div className="ledger-pref-row ledger-pref-head"><span>字段</span><span>宽度</span><span>冻结位置</span><span>顺序</span></div>
        {visible.map(({ key, width, freeze }, index) => {
          const label = columnDefinitions[key].label;
          function moveButton(step: number) {
            const target = visible[index + step];
            const Icon = step < 0 ? ChevronUp : ChevronDown;
            return <button type="button" aria-label={`${step < 0 ? "上移" : "下移"}${label}`} disabled={target?.freeze !== freeze}
              onClick={() => setDraft({ ...draft, columns: swapColumns(draft.columns, key, target.key) })}>
              <Icon size={16} aria-hidden />
            </button>;
          }
          return <div key={key} className="ledger-pref-row">
            <span>{label}</span>
            <input aria-label={`${label}列宽`} type="text" inputMode="numeric" maxLength={3} value={width || ""}
              onChange={event => update(key, { width: Number(event.target.value.replace(/\D/g, "")) })}
              onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
              onBlur={() => update(key, { width: clampWidth(width || columnDefinitions[key].width) })} />
            <Choice label={`${label}冻结位置`} value={freezeNames[freeze]} options={Object.values(freezeNames)}
              disabled={freeze === "none" && frozen >= maxFrozen}
              onChange={value => update(key, { freeze: value === "左侧" ? "left" : value === "右侧" ? "right" : "none" })} />
            <span>{moveButton(-1)}{moveButton(1)}</span>
          </div>;
        })}
      </section>
    </div>
  </ActionDialog>;
}

function cellText(item: InventoryItem, key: ColumnKey): [string, string?, string?] {
  switch (key) {
    case "machine": {
      const identity = [item.brand, item.year].filter(Boolean).join(" · ");
      return [item.model, identity, [item.model, identity, item.type].filter(Boolean).join(" · ")];
    }
    case "productType": return [item.type];
    case "serial": return [item.sn, item.code];
    case "itemNumber": return [item.code];
    case "configuration": {
      const [primary, ...specifications] = item.spec.split(" · ");
      return [primary, specifications.join(" · "), item.spec];
    }
    case "touchScreen": return [item.touchScreen === "" ? "未记录" : item.touchScreen === "1" ? "是" : "否"];
    case "warehouse": {
      const [city, warehouse] = item.warehouse.split(" · ");
      return [warehouse || city, warehouse && city, item.warehouse];
    }
    case "status":
    case "statusOnly": {
      const allowed = inventoryCapability(item);
      if (item.reservation) {
        const details = [key === "status" && item.destination, item.reservation].filter(Boolean).join(" · ");
        return [allowed, details, [allowed, item.reservation, item.destination, item.customStatusName].filter(Boolean).join(" · ")];
      }
      const status = item.customStatusName || item.destination;
      const place = key === "status" && item.customStatusName ? `${item.destination} · ` : "";
      return [status, place + (item.business.length === 4 ? "4 项可办" : allowed), `${status} · ${place}${allowed}`];
    }
    case "purchasePrice": return [item.cost === undefined ? "" : `¥${item.cost.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`];
    case "inboundDate": return [item.inbound.date];
    case "inboundDays":
    case "inbound": {
      const elapsed = item.inboundDays === null ? "入库日期待核实" : `入库 ${item.inboundDays} 天`;
      const age = item.days === null ? elapsed : `在仓 ${item.days} 天`;
      if (item.days === null && key === "inboundDays") return [age];
      if (key === "inboundDays") return [age, elapsed];
      const history = item.days === null ? age : `${age} · ${elapsed}`;
      return [item.inbound.date, age, `首次入库 ${item.inbound.date} · ${history}`];
    }
    case "machineRemark": return [item.remarks];
    case "skuRemark": return [item.skuNote || ""];
    case "source": return [item.inbound.supplier, item.inbound.purchaseNo];
    case "supplier": return [item.inbound.supplier];
    case "purchaseNo": return [item.inbound.purchaseNo];
    default: return [item[key]];
  }
}

function ResizeHandle({ column, resize }: { column: StockColumn; resize: (width: number) => void }) {
  const drag = useRef<{ start: number; width: number } | null>(null);
  return <span role="separator" aria-orientation="vertical" tabIndex={0} className="ledger-resize"
    aria-label={`调整${columnDefinitions[column.key].label}列宽`} aria-valuenow={column.width} aria-valuemin={minWidth} aria-valuemax={maxWidth}
    onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      resize(column.width + (event.key === "ArrowLeft" ? -10 : 10));
    }}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { start: event.clientX, width: column.width };
    }}
    onPointerMove={event => {
      if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
        resize(drag.current.width + event.clientX - drag.current.start);
      }
    }}
    onLostPointerCapture={() => { drag.current = null; }} />;
}

export function StockTable({ rows, selected, onSelect, onSelectAll, onOpen, settingsOpen, closeSettings, sort, sortBy }: StockTableProps) {
  const { user, testMode } = useSession();
  const viewer = user?.role === "viewer";
  const preferenceKey = `sugrid.inventory.columns.v1.${testMode}.${user?.id}.${user?.role}`;
  const [settings, setSettings] = useState(() => {
    try {
      return restoreColumns(JSON.parse(localStorage.getItem(preferenceKey) || "null"), !viewer);
    } catch {
      return restoreColumns(null, !viewer);
    }
  });
  useEffect(() => {
    try { localStorage.setItem(preferenceKey, JSON.stringify(settings)); } catch { /* Storage may be disabled. */ }
  }, [preferenceKey, settings]);
  const [viewport, setViewport] = useState(0);
  const region = useRef<HTMLDivElement>(null);
  const checkbox = useRef<HTMLInputElement>(null);
  const pageChecked = rows.filter(item => selected.includes(item.id)).length;
  const layout = columnLayout(settings.columns, viewport, !viewer);
  const { scrollPaddingLeft, scrollPaddingRight } = layout.scrollPadding;
  const defaults = summaryKeys.filter(key => !viewer || key !== "purchasePrice");
  const summary = layout.columns.length === defaults.length && layout.columns.every((column, index) => column.key === defaults[index]);

  useLayoutEffect(() => {
    const element = region.current!;
    // A vertical scrollbar in a wide layout must not keep a narrower layout in overflow mode.
    const measure = () => setViewport(Math.floor(element.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (checkbox.current) checkbox.current.indeterminate = pageChecked > 0 && pageChecked < rows.length;
  }, [pageChecked, rows.length]);

  useLayoutEffect(() => {
    // A resized handle can still be inside the viewport but behind a pinned column.
    const scroller = region.current!;
    const handle = scroller.querySelector("th:not([data-pinned]) .ledger-resize:focus-visible");
    if (!handle) return;
    const bounds = handle.getBoundingClientRect();
    const origin = scroller.getBoundingClientRect().left;
    const left = origin + scrollPaddingLeft;
    const right = origin + scroller.clientWidth - scrollPaddingRight;
    if (bounds.right > right) scroller.scrollLeft += Math.ceil(bounds.right - right);
    else if (bounds.left < left) scroller.scrollLeft -= Math.ceil(left - bounds.left);
  }, [settings.columns, viewport, scrollPaddingLeft, scrollPaddingRight]);

  function resize(key: ColumnKey, width: number) {
    setSettings(current => ({ ...current, columns: current.columns.map(column =>
      column.key === key ? { ...column, width: clampWidth(width) } : column) }));
  }

  function sortButton(key: SortKey, label: string) {
    const Icon = sort.key !== key ? ArrowUpDown : sort.ascending ? ArrowUp : ArrowDown;
    const direction = sort.key === key ? (sort.ascending ? "升序" : "降序") : undefined;
    return <button type="button" className="ledger-sort" data-active={!!direction}
      title={`按${label}排序${direction ? `，当前${direction}` : ""}`} onClick={() => sortBy(key)}>
      <span>{label}</span><Icon size={13} aria-hidden />
    </button>;
  }

  return <>
    <div ref={region} className="ledger-window" data-density={settings.density}
      data-overflow={layout.total > viewport} style={layout.scrollPadding}>
      {rows.length > 0 && <table className="ledger-table" aria-label="库存设备清单" style={{ width: layout.total }}>
        <colgroup>
          {!viewer && <col style={{ width: checkWidth }} />}
          {layout.columns.map(column => <col key={column.key} style={{ width: column.size }} />)}
          <col style={{ width: detailWidth }} />
        </colgroup>
        <thead><tr>
          {!viewer && <th className="ledger-select" scope="col"><label>
            <input ref={checkbox} type="checkbox" className="desk-check" aria-label="全选当前页" checked={pageChecked === rows.length}
              onChange={event => onSelectAll(event.target.checked)} /><span aria-hidden>全选当前页</span>
          </label></th>}
          {layout.columns.map(column => {
            const key = column.key;
            const sortKey = sortKeys[key];
            const label = columnDefinitions[key].label;
            return <th key={key} scope="col" data-column={key} data-pinned={column.offset && column.freeze} style={column.offset}
              aria-sort={sortKey && sortKey === sort.key ? sort.ascending ? "ascending" : "descending" : undefined}>
              {sortKey ? sortButton(sortKey, label) : <span className="ledger-label" title={label}>{label}</span>}
              <ResizeHandle column={column} resize={width => resize(key, width)} />
            </th>;
          })}
          <th scope="col" className="ledger-open">
            <span className="sr-only">查看详情</span>
            <div>{sortButton("date", "首次入库")}{!viewer && sortButton("cost", "采购价")}</div>
          </th>
        </tr></thead>
        <tbody>{rows.map(item => {
          const checked = selected.includes(item.id);
          const Icon = typeIcons[item.type] ?? Laptop;
          const restricted = !!item.reservation || item.business.includes("paused") || item.destination === "待核实";
          return <tr key={item.id} data-checked={checked} data-summary={summary} data-restricted={restricted} onClick={() => {
            if (!window.getSelection()?.toString()) onOpen(item);
          }}>
            {!viewer && <td className="ledger-select" onClick={event => event.stopPropagation()}><label>
              <input type="checkbox" className="desk-check" aria-label={`选择 ${item.code || item.sn}`} checked={checked} onChange={() => onSelect(item.id)} />
            </label></td>}
            {layout.columns.map(({ key, offset, freeze, size }) => {
              const [primary, secondary, title] = cellText(item, key);
              return <td key={key} data-column={key} data-label={columnDefinitions[key].label} data-pinned={offset && freeze}
                data-empty={!primary && !secondary || undefined} style={offset}
                title={title || [primary, secondary].filter(Boolean).join(" · ")}>
                {key === "machine" && size >= 148 && <Icon className="ledger-kind" size={19} strokeWidth={1.6} aria-label={item.type} role="img" />}
                <span>{primary || "—"}</span>
                {secondary && <small>{secondary}{key === "machine" && size >= 206 && ` · ${item.type}`}</small>}
              </td>;
            })}
            <td className="ledger-open"><button type="button" aria-label={`查看 ${item.code || item.sn} 详情`}
              onClick={event => { event.stopPropagation(); onOpen(item); }}><ChevronRight size={16} aria-hidden /></button></td>
          </tr>;
        })}</tbody>
      </table>}
    </div>
    {settingsOpen && <ColumnDialog settings={settings} onClose={closeSettings} onApply={draft => { setSettings(draft); closeSettings(); }} />}
  </>;
}
