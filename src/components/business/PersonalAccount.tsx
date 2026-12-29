import { useState } from "react";
import { ChevronLeft, ChevronRight, KeyRound, Laptop, Monitor, Smartphone } from "lucide-react";
import type { SessionUser } from "@/lib/auth";
import type { accountSessions, loginHistory } from "@/modules/auth/sessions";
import { AccountDialog, PasswordFields, passwordValue } from "./AccountDialog";
import { roleLabels } from "./MemberDialog";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { accountsChanged } from "../original-home/workspace-updates";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";

type Activity = { sessions: ReturnType<typeof accountSessions> } | ReturnType<typeof loginHistory>;
type Device = ReturnType<typeof accountSessions>[number];
type AccountAction = "修改姓名" | "修改密码" | "退出其他设备" | "退出全部设备" | Device;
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

function ActivityList({ data, changePage, remove }: { data: Activity; changePage: (page: number) => void; remove: (row: Device) => void }) {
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
          <button className="work-tool" type="button"
            aria-label={row.current ? "退出当前设备" : `退出 ${device}`}
            onClick={() => row.current ? window.dispatchEvent(new Event("workspace-logout")) : remove(row)}>退出</button>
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
  const { state } = useWorkPages();
  const [action, setAction] = useState<AccountAction>();
  const [notice, setNotice] = useState("");
  usePageChanges(action === "修改姓名" || action === "修改密码");
  const [history, setHistory] = useState(false);
  const [page, setPage] = useState(1);
  const path = history ? `/api/account/login-history?page=${page}&pageSize=10` : "/api/account/sessions";
  const { data, error, loading, retry } = useWorkspaceData<Activity>(user ? path : null);
  if (!user) return null;
  const name = user.realName?.trim() || user.username;
  const online = data && "sessions" in data ? data.sessions : [];
  const device = typeof action === "object" ? action : undefined;
  const title = typeof action === "string" ? action : "退出指定设备";
  const disconnects = action === "修改密码" || action === "退出全部设备";
  const drafts = state.pages.filter(page => page.id !== "account" && (page.dirty || page.paused));
  function close() { setAction(undefined); }
  function refresh() {
    close();
    window.dispatchEvent(new Event("account-updated"));
    accountsChanged();
  }
  return <>
    <div className="settings-account work-toolbar">
      <span className="settings-monogram" aria-hidden="true">{Array.from(name)[0]}</span>
      <div className="settings-missing"><h2>{name}</h2>{name !== user.username && <p>{user.username}</p>}</div>
      <div className="settings-missing"><span>{user.isSystemAccount ? "系统管理员" : roleLabels[user.role]}</span><p>{inventoryScope(user)}</p></div>
      <div className="desk-actions">
        <button type="button" className="desk-secondary" onClick={() => setAction("修改姓名")}>修改姓名</button>
        <button type="button" className="desk-secondary" onClick={() => setAction("修改密码")}><KeyRound size={15} />修改密码</button>
      </div>
    </div>
    {notice && <p className="settings-notice" role="status">{notice}</p>}
    <div className="work-toolbar settings-bar">
      <div className="work-tabs">
        <button type="button" aria-pressed={!history} onClick={() => setHistory(false)}>在线设备</button>
        <button type="button" aria-pressed={history} onClick={() => setHistory(true)}>登录记录</button>
      </div>
      {!history && <div className="desk-actions">
        <button type="button" className="work-tool" onClick={retry}>刷新</button>
        {online.some(row => !row.current) && <button type="button" className="work-tool" onClick={() => setAction("退出其他设备")}>退出其他设备</button>}
        <button type="button" className="work-tool" disabled={!online.length} onClick={() => setAction("退出全部设备")}>退出全部设备</button>
      </div>}
    </div>
    {loading && <div className="work-empty" role="status">正在读取{history ? "登录记录" : "在线设备"}…</div>}
    {error && <div className="work-empty" role="alert">{error}<button type="button" onClick={retry}>重试</button></div>}
    {data && <ActivityList data={data} changePage={setPage} remove={setAction} />}
    {action && <AccountDialog title={title} close={close} reload={refresh}
      submit={title.startsWith("退出") ? "确认退出" : disconnects ? "修改并重新登录" : "保存姓名"}
      saved={result => {
        setNotice(result.message);
        refresh();
      }}
      request={form => {
        if (title === "修改姓名") return { path: "/api/account", method: "PATCH",
          fields: { realName: form.get("realName"), expectedRevision: user.updatedAt } };
        if (title === "修改密码") return { path: "/api/account", method: "PATCH",
          fields: { oldPassword: form.get("oldPassword"), newPassword: passwordValue(form) } };
        const scope = device ? { id: device.id } : title === "退出其他设备" ? { allOthers: true } : { all: true };
        return { path: "/api/account/sessions", method: "DELETE", fields: scope };
      }}>
      {title === "修改姓名" && <label className="desk-wide">姓名<input name="realName" defaultValue={user.realName || ""}
        maxLength={80} autoComplete="name" placeholder="输入姓名" /></label>}
      {title === "修改密码" && <>
        <label className="desk-wide">当前密码<input name="oldPassword" type="password" autoComplete="current-password" maxLength={200} /></label>
        <PasswordFields />
      </>}
      {device && <p className="desk-wide">确认退出 {device.os} · {device.browser}？最近活跃于 {activityTime(device.lastSeenAt)}。</p>}
      {title === "退出其他设备" && <p className="desk-wide">其他已登录设备将退出，当前设备可继续操作。</p>}
      {disconnects && <p className="desk-wide desk-note">所有设备都将退出，需重新登录。
        {!!drafts.length && `「${drafts.map(row => row.title).join("」、「")}」中的未保存内容将丢失。`}</p>}
    </AccountDialog>}
  </>;
}
