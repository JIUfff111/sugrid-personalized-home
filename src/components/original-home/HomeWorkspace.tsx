import { Bell, ChevronRight, PackageCheck, Undo2 } from "lucide-react";
import type { DashboardData } from "@/modules/dashboard/overview";
import { BusinessOverview, type Period } from "./BusinessOverview";
import { allApps, entries, shortcuts, type OpenEntry } from "./home-entries";
import { useSession } from "./SessionProvider";

function PendingWork({ open, data, alertCount }: { open: OpenEntry; data: DashboardData; alertCount?: number }) {
  const { pendingOrderCount, pendingReturnCount: returnCount } = data.stats;
  return (
    <section className="pending-panel" aria-labelledby="pending-title">
      <div className="card-head">
        <h2 id="pending-title">待处理事项 <span>{pendingOrderCount + returnCount} <small>单</small></span></h2>
        <button className="alert-link" type="button" onClick={() => open("alerts")} aria-label={alertCount === undefined ? "业务提醒" : `业务提醒，${alertCount} 条`}>
          <Bell size={16} aria-hidden="true" />业务提醒{alertCount ? ` · ${alertCount}` : ""}
        </button>
      </div>
      <div className="pending-body">
        <button className="task-row" type="button" onClick={() => open("pending")}>
          <PackageCheck size={19} strokeWidth={1.65} aria-hidden="true" />采购待入库
          <span className="task-count">{pendingOrderCount} <small>单</small></span><ChevronRight size={16} aria-hidden="true" />
        </button>
        <div className="order-lines">
          {!data.pendingOrders.length && <p className="dashboard-empty">暂无待入库采购单</p>}
          {data.pendingOrders.map(order => (
            <button type="button" key={order.id} onClick={() => open("pending", order.id)}>
              <span>{order.supplierName}<small>{order.purchaseNo}</small></span>
              <span>{order.totalQuantity} 台<small>¥{order.totalAmount.toLocaleString("zh-CN")}</small></span>
            </button>
          ))}
        </div>
        {data.canViewInventory && <button className="task-row" type="button" onClick={() => open("returns")}>
          <Undo2 size={19} strokeWidth={1.65} aria-hidden="true" />供应商退货
          <span className="task-count">{returnCount} <small>单</small></span><ChevronRight size={16} aria-hidden="true" />
        </button>}
      </div>
    </section>
  );
}

export function HomeWorkspace({ open, data, alertCount, period, setPeriod, error, retry }: {
  open: OpenEntry; data?: DashboardData; alertCount?: number; period: Period;
  setPeriod: (value: Period) => void; error: string; retry: () => void;
}) {
  const { canOpen, testMode } = useSession();
  return (
    <div className="page page-flush workspace">
      <nav className="quick-actions" aria-label="常用业务">
        {shortcuts.filter(key => key === "apps" || canOpen(key)).map(key => {
          const { label, icon: Icon } = key === "apps" ? allApps : entries[key];
          return (
            <button key={key} type="button" onClick={() => open(key)}>
              <Icon size={21} strokeWidth={1.65} aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </nav>
      {error && <p className="dashboard-error" role="alert">{error}<button onClick={retry}>重新加载</button></p>}
      <div className="home-panels" aria-busy={!data && !error}>
        <BusinessOverview open={open} data={data} period={period} setPeriod={setPeriod} />
        {data && <PendingWork open={open} data={data} alertCount={alertCount} />}
      </div>
      {testMode && <p className="sample-caption">测试环境</p>}
    </div>
  );
}
