import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Bell, ChevronRight, Search, X } from "lucide-react";
import { alerts, allApps, entries, groups, purchaseOrders, returnCount, type EntryKey, type HomeAction } from "./home-entries";
import { findDevices, inventoryTotal, stockCost, warehouseOptions } from "./inventory-totals";

const related: Partial<Record<EntryKey, EntryKey[]>> = {
  orders: ["purchase", "pending", "returns"],
  sale: ["inventory", "records"],
  service: ["serviceStock", "records"],
  transfer: ["inventory", "history"],
  rental: ["devices", "history"],
  records: ["sale", "service"],
  returns: ["suppliers", "orders"],
};

const panels = {
  apps: { label: allApps.label, icon: null },
  search: { label: "搜索设备", icon: null },
  alerts: { label: "业务提醒", icon: Bell },
  ...entries,
};

function DeviceLookup({ warehouse, history }: { warehouse: string; history: boolean }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const results = findDevices(query, warehouse);

  function update(text: string) {
    setQuery(text);
    setSelected("");
  }

  return (
    <>
      <form className="lookup-field" role="search" onSubmit={event => {
        event.preventDefault();
        if (results.length) setSelected(results[0].code);
      }}>
        <Search size={18} aria-hidden="true" />
        <input ref={field} value={query} onChange={event => update(event.target.value)}
          aria-label="搜索型号、序列号或编号" placeholder="搜型号、编号或 SN" autoComplete="off" />
        {query && <button type="button" className="search-clear" aria-label="清空搜索" onClick={() => {
          update("");
          field.current?.focus();
        }}><X size={16} /></button>}
      </form>
      <div className="device-results">
        {results.length === 0 && <p role="status">没有匹配的演示设备，请换个型号、编号或 SN。</p>}
        {results.map(item => (
          <div key={item.code}>
            <button className="entry-line" type="button" aria-expanded={item.code === selected}
              data-destination={`/inventory?status=all&inventoryId=${item.code}`}
              onClick={() => setSelected(item.code === selected ? "" : item.code)}>
              <item.icon size={21} aria-hidden="true" />
              <span>{item.model}<small>{item.code} · SN {item.sn}</small></span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            {item.code === selected && (
              <div className="device-summary">
                <strong>{history ? "最近流转" : "在库设备"}</strong>
                <span>{item.source} · {item.warehouse}</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function EntryPreview({ entry, warehouse, orderNumber, visit }: {
  entry: EntryKey; warehouse: string; orderNumber?: string; visit: (key: EntryKey) => void;
}) {
  const { path, hint } = entries[entry];
  const scoped = entry === "inventory" || entry === "analysis";
  return (
    <div className="entry-preview" data-destination={path} data-action={entry}>
      <p className="entry-intro">{hint}</p>
      {scoped && (
        <dl className="stock-summary">
          <div><dt>{warehouse || "全部仓库"}</dt><dd>{inventoryTotal(warehouse).toLocaleString("zh-CN")} <small>台</small></dd></div>
          <div><dt>在库采购成本</dt><dd><small>¥</small>{stockCost[warehouse]}</dd></div>
        </dl>
      )}
      {entry === "analysis" && !warehouse && (
        <dl className="preview-data">
          {warehouseOptions.map(name => (
            <div key={name}><dt>{name}</dt><dd>{inventoryTotal(name)} 台</dd></div>
          ))}
        </dl>
      )}
      {(entry === "inventory" || entry === "devices" || entry === "history") &&
        <DeviceLookup warehouse={scoped ? warehouse : ""} history={entry === "history"} />}
      {entry === "purchase" && (
        <dl className="preview-data">
          <div><dt>采购信息</dt><dd>供应商、入库仓库、采购日期、采购人</dd></div>
          <div><dt>设备明细</dt><dd>产品类型、品牌、型号和配置</dd></div>
          <div><dt>入库核对</dt><dd>设备 SN、采购价</dd></div>
        </dl>
      )}
      {entry === "pending" && purchaseOrders.filter(order => !orderNumber || order.number === orderNumber).map(order => (
        <dl className="order-preview" key={order.number}>
          <dt>{order.supplier}<small>{order.number} · {order.date}</small></dt>
          <dd>{order.quantity} 台<small>¥{order.amount}</small></dd>
        </dl>
      ))}
      {entry === "returns" && <p className="return-quantity">正在退供的单据共 {returnCount} 张</p>}
      {related[entry]?.map(key => {
        const { icon: RelatedIcon, label } = entries[key];
        return (
          <button key={key} className="entry-line" type="button" onClick={() => visit(key)}>
            <RelatedIcon size={19} aria-hidden="true" />{label}<ChevronRight size={16} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

export function EntryDialog({ initial, orderNumber, warehouse, onClose }: {
  initial: HomeAction; orderNumber?: string; warehouse: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [trail, setTrail] = useState<HomeAction[]>([initial]);
  const current = trail[trail.length - 1];
  const { label, icon: PanelIcon } = panels[current];

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useLayoutEffect(() => {
    const element = dialog.current!;
    const input = element.querySelector("input");
    element.style.removeProperty("--lookup-height");
    if (input) element.style.setProperty("--lookup-height", `${element.offsetHeight}px`);
    const target = input ?? element.querySelector("h2");
    target?.focus({ preventScroll: true });
  }, [current]);

  function visit(key: EntryKey) {
    const previous = trail.indexOf(key);
    setTrail(previous === -1 ? [...trail, key] : trail.slice(0, previous + 1));
  }

  async function dismiss() {
    const element = dialog.current!;
    if (element.dataset.closing) return;
    element.dataset.closing = "true";
    // Keep native focus containment until the surface and backdrop have faded together.
    await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
    if (element.open) onClose();
  }

  return (
    <dialog ref={dialog} className="home-dialog" aria-labelledby="entry-title" data-panel={current}
      onCancel={event => { event.preventDefault(); dismiss(); }}
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
      <div className="entry-heading">
        {trail.length > 1 ? (
          <button className="icon-button" type="button" aria-label="返回上一级"
            onClick={() => setTrail(trail.slice(0, -1))}><ArrowLeft size={19} /></button>
        ) : PanelIcon && <PanelIcon size={23} aria-hidden="true" />}
        <h2 id="entry-title" tabIndex={-1}>{label}</h2>
        <small>{current in entries ? "入口预览" : "演示数据"}</small>
        <button type="button" className="icon-button" aria-label="关闭" onClick={dismiss}><X size={19} /></button>
      </div>
      <div className="dialog-content" key={current}>
        {current === "apps" ? (
          <div className="application-directory">
            {groups.map(({ title, icon: Icon, items }) => (
              <section key={title} className="application-group">
                <h3><Icon size={19} aria-hidden="true" />{title}</h3>
                <div>
                  {items.map(key => (
                    <button type="button" key={key} onClick={() => visit(key)}>
                      {entries[key].label}<ChevronRight size={15} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : current === "search" ? (
          <DeviceLookup warehouse="" history={false} />
        ) : current === "alerts" ? alerts.map(({ icon: Icon, title, detail, target }) => (
          <button type="button" className="entry-line" key={title} onClick={() => visit(target)}>
            <Icon size={20} aria-hidden="true" /><span>{title}<small>{detail}</small></span><ChevronRight size={16} aria-hidden="true" />
          </button>
        )) : (
          <EntryPreview entry={current} orderNumber={orderNumber} warehouse={warehouse} visit={visit} />
        )}
      </div>
    </dialog>
  );
}
