import { Bell, ChevronRight, PackageCheck, Undo2 } from "lucide-react";
import { BusinessOverview } from "./BusinessOverview";
import { alerts, allApps, entries, pendingOrderCount, purchaseOrders, returnCount, shortcuts, type OpenEntry } from "./home-entries";

function PendingWork({ open }: { open: OpenEntry }) {
  return (
    <section className="pending-panel" aria-labelledby="pending-title">
      <div className="card-head">
        <h2 id="pending-title">待处理事项 <span>{pendingOrderCount + returnCount} <small>单</small></span></h2>
        <button className="alert-link" type="button" onClick={() => open("alerts")} aria-label={`业务提醒，${alerts.length} 条`}>
          <Bell size={16} aria-hidden="true" />业务提醒
        </button>
      </div>
      <div className="pending-body">
        <button className="task-row" type="button" onClick={() => open("pending")}>
          <PackageCheck size={19} strokeWidth={1.65} aria-hidden="true" />采购待入库
          <span className="task-count">{pendingOrderCount} <small>单</small></span><ChevronRight size={16} aria-hidden="true" />
        </button>
        <div className="order-lines">
          {purchaseOrders.map(order => (
            <button type="button" key={order.number} onClick={() => open("pending", order.number)}>
              <span>{order.supplier}<small>{order.number}</small></span>
              <span>{order.quantity} 台<small>¥{order.amount}</small></span>
            </button>
          ))}
        </div>
        <button className="task-row" type="button" onClick={() => open("returns")}>
          <Undo2 size={19} strokeWidth={1.65} aria-hidden="true" />供应商退货
          <span className="task-count">{returnCount} <small>单</small></span><ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

export function HomeWorkspace({ open }: { open: OpenEntry }) {
  return (
    <div className="page page-flush workspace">
      <nav className="quick-actions" aria-label="常用业务">
        {shortcuts.map(key => {
          const { label, icon: Icon } = key === "apps" ? allApps : entries[key];
          return (
            <button key={key} type="button" onClick={() => open(key)}>
              <Icon size={21} strokeWidth={1.65} aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </nav>
      <div className="home-panels">
        <BusinessOverview open={open} />
        <PendingWork open={open} />
      </div>
      <p className="sample-caption">演示数据</p>
    </div>
  );
}
