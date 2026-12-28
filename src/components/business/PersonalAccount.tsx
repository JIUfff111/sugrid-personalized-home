import { useState } from "react";
import { ChevronLeft, ChevronRight, KeyRound, Laptop, Monitor, Smartphone } from "lucide-react";
import type { SessionUser } from "@/lib/auth";
import type { accountSessions, loginHistory } from "@/modules/auth/sessions";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";

type Activity = { sessions: ReturnType<typeof accountSessions> } | ReturnType<typeof loginHistory>;
const roles = { admin: "管理员", warehouse_manager: "分仓管", viewer: "普通用户" };
const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium" });

function inventoryScope(user: SessionUser) {
  if (!user.canViewInventory) return "无库存查看权限";
  const scope = user.role === "warehouse_manager"
    ? user.warehouses.filter(warehouse => warehouse.status === "active").map(warehouse => warehouse.name).join("、")
    : "全部仓库";
  if (!scope) return "未分配启用仓库";
  return `${scope} · 库存${user.canEditInventory ? "可编辑" : "只读"}`;
}

function activityTime(value: string | null) {
  if (!value) return "未记录";
  // Legacy local timestamps already use Beijing wall time.
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)) return value;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? clock.format(instant) : "未记录";
}

function ActivityList({ data, changePage }: { data: Activity; changePage: (page: number) => void }) {
  const rows = "sessions" in data ? data.sessions : data.records;
  const pages = "pagination" in data ? data.pagination : null;
  if (!rows.length) return <div className="work-empty" role="status">{pages ? "暂无登录记录" : "暂无在线设备"}</div>;
  return <>
    <ul className="settings-list">{rows.map(row => {
      const Icon = ["Android", "iOS"].includes(row.os) ? Smartphone : row.os === "macOS" ? Laptop : Monitor;
      const device = `${row.os} · ${row.browser}`;
      return <li key={row.id}>
        <Icon size={22} aria-hidden="true" />
        <div><strong>{device}</strong><small>{"lastSeenAt" in row
          ? `最近活跃　${activityTime(row.lastSeenAt)}` : `登录时间　${activityTime(row.createdAt)}`}</small></div>
        {"message" in row ? <span>{row.message}</span> : <div className="desk-actions">
          {row.current && <span className="desk-note">当前设备</span>}
          <button className="work-tool" type="button" disabled={!row.current}
            title={row.current ? undefined : "暂未开放其他设备管理"}
            aria-label={row.current ? "退出当前设备" : `退出 ${device}`}
            onClick={() => window.dispatchEvent(new Event("workspace-logout"))}>退出</button>
        </div>}
      </li>;
    })}</ul>
    {pages && pages.totalPages > 1 && <nav className="stock-pages" aria-label="登录记录分页">
      <span>共 {pages.total} 条记录</span>
      <button type="button" className="icon-button" aria-label="上一页" disabled={pages.page <= 1}
        onClick={() => changePage(pages.page - 1)}><ChevronLeft size={16} /></button>
      <span>{pages.page} / {pages.totalPages}</span>
      <button type="button" className="icon-button" aria-label="下一页" disabled={pages.page >= pages.totalPages}
        onClick={() => changePage(pages.page + 1)}><ChevronRight size={16} /></button>
    </nav>}
  </>;
}

export function PersonalAccount() {
  const { user } = useSession();
  const [history, setHistory] = useState(false);
  const [page, setPage] = useState(1);
  const path = history ? `/api/account/login-history?page=${page}&pageSize=10` : "/api/account/sessions";
  const { data, error, loading, retry } = useWorkspaceData<Activity>(user ? path : null);
  if (!user) return null;
  const name = user.realName?.trim() || user.username;
  return <>
    <div className="settings-account work-toolbar">
      <span className="settings-monogram" aria-hidden="true">{Array.from(name)[0]}</span>
      <div className="settings-missing"><h2>{name}</h2>{name !== user.username && <p>{user.username}</p>}</div>
      <div className="settings-missing"><span>{user.isSystemAccount ? "系统管理员" : roles[user.role]}</span><p>{inventoryScope(user)}</p></div>
      <div className="desk-actions">
        <button type="button" className="desk-secondary" disabled title="暂未开放姓名修改">修改姓名</button>
        <button type="button" className="desk-secondary" disabled title="暂未开放密码修改"><KeyRound size={15} />修改密码</button>
      </div>
    </div>
    <div className="work-toolbar settings-bar">
      <div className="work-tabs">
        <button type="button" aria-pressed={!history} onClick={() => setHistory(false)}>在线设备</button>
        <button type="button" aria-pressed={history} onClick={() => setHistory(true)}>登录记录</button>
      </div>
      {!history && <button type="button" className="work-tool" disabled title="暂未开放其他设备管理">退出其他设备</button>}
    </div>
    {loading && <div className="work-empty" role="status">正在读取{history ? "登录记录" : "在线设备"}…</div>}
    {error && <div className="work-empty" role="alert">{error}<button type="button" onClick={retry}>重试</button></div>}
    {data && <ActivityList data={data} changePage={setPage} />}
  </>;
}
