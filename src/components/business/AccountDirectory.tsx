import Link from "next/link";
import { useState } from "react";
import { Plus, RefreshCw, SlidersHorizontal, Trash2 } from "lucide-react";
import type { SessionUser } from "@/lib/auth";
import type { userDirectory } from "@/modules/auth/directory";
import { entryHref } from "../original-home/home-entries";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import { usePageChanges } from "../original-home/WorkPages";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { accountsChanged } from "../original-home/workspace-updates";
import { IdChoice, RequestState } from "./InventoryRequest";
import { ListPages, ListSearch } from "./ListTools";
import { MemberDialog, roleLabels, statusLabels, type MemberPanel } from "./MemberDialog";

function scope(member: SessionUser) {
  if (member.role !== "warehouse_manager") return "全部仓库";
  return member.warehouses.filter(row => row.status === "active").map(row => row.name).join("、") || "未分配启用仓";
}

const roles = [{ id: "", name: "全部角色" }, ...Object.entries(roleLabels).map(([id, name]) => ({ id, name }))];
const statuses = [{ id: "", name: "全部状态" }, ...Object.entries(statusLabels).filter(([id]) => id !== "deleted").map(([id, name]) => ({ id, name }))];

export function AccountDirectory() {
  const { user } = useSession();
  const { params } = usePageRoute();
  const query = { search: params.get("search") || "", status: params.get("status") || "", role: params.get("role") || "",
    warehouseId: params.get("warehouseId") || "", page: params.get("page") || "1", pageSize: "20" };
  const { data, error, retry } = useWorkspaceData<ReturnType<typeof userDirectory>>(`/api/users?${new URLSearchParams(query)}`);
  const [panel, setPanel] = useState<MemberPanel>();
  const [notice, setNotice] = useState("");
  const pending = query.status === "pending";
  const count = [query.role, query.warehouseId, pending ? "" : query.status].filter(Boolean).length;
  const [expanded, setExpanded] = useState(!!count);
  usePageChanges(!!panel);
  function change(values: Record<string, string>) {
    setNotice("");
    window.history.replaceState(null, "", entryHref("users", { ...query, page: "", ...values }));
  }
  function actions(member: SessionUser) {
    if (!data) return null;
    if (member.id === user?.id) return <Link href={entryHref("account")} className="work-tool">个人账号</Link>;
    if (member.isSystemAccount) return <span className="desk-note">内置账号</span>;
    const base = { user: member, warehouses: data.warehouses };
    const title = member.realName || member.username;
    const needsReview = member.status === "pending" || member.status === "rejected";
    return <div className="desk-actions">
      <button type="button" className="work-tool" aria-label={`${title} · 编辑资料`}
        onClick={() => setPanel({ ...base, action: "profile" })}>编辑资料</button>
      {needsReview ? <button type="button" className="work-tool" aria-label={`${title} · 审核注册申请`}
        onClick={() => setPanel({ ...base, action: "approve" })}>{member.status === "pending" ? "审核申请" : "重新审核"}</button>
        : <button type="button" className="work-tool" aria-label={`${title} · 分配权限`}
          onClick={() => setPanel({ ...base, action: "access" })}>分配权限</button>}
      <button type="button" className="work-tool" aria-label={`${title} · 重置密码`}
        onClick={() => setPanel({ ...base, action: "reset" })}>重置密码</button>
      {user?.isSystemAccount && <button type="button" className="work-tool" aria-label={`删除账号 ${member.username}`} title="删除账号"
        onClick={() => setPanel({ ...base, action: "remove" })}><Trash2 size={16} /></button>}
    </div>;
  }
  return <>
    <div className="work-toolbar settings-users">
      <nav className="work-tabs" aria-label="账号状态">
        <button type="button" aria-pressed={!query.status} onClick={() => change({ status: "" })}>全部账号</button>
        <button type="button" aria-pressed={pending} onClick={() => change({ status: "pending" })}>待审核 {data?.pending ?? ""}</button>
      </nav>
      <ListSearch placeholder="搜索账号、姓名或仓库" value={query.search} change={search => change({ search })} />
      <button type="button" className="work-tool" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <SlidersHorizontal size={15} />筛选{count ? ` · ${count}` : ""}</button>
      <button type="button" className="button button-primary work-action" disabled={!data}
        onClick={() => data && setPanel({ action: "create", warehouses: data.warehouses })}><Plus size={16} />创建账号</button>
    </div>
    {expanded && <div className="account-filters">
      <IdChoice label="筛选角色" items={roles} value={query.role} select={role => change({ role })} />
      <IdChoice label="筛选状态" items={statuses} value={query.status} select={status => change({ status })} />
      <IdChoice label="筛选授权仓" items={[{ id: "", name: "全部授权仓" }, ...data?.warehouses ?? []]}
        value={query.warehouseId} select={warehouseId => change({ warehouseId })} />
      <button type="button" className="work-tool" onClick={() => change({ warehouseId: "", status: "", role: "", search: "" })}>清空筛选</button>
    </div>}
    {notice && <p className="settings-notice" role="status">{notice}</p>}
    {!data ? <div className="work-empty"><RequestState message="正在读取账号…" error={error} retry={retry} /></div> : <>
      <table className="work-table settings-roles">
        <thead><tr><th>账号</th><th>角色</th><th>仓库与库存权限</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>{data.users.map(member => {
          const permissions = member.canEditInventory ? "可编辑" : member.canViewInventory ? "只读" : "无查看权限";
          return <tr key={member.id}>
            <td><strong>{member.realName || member.username}</strong><small>{member.username}{member.id === user?.id && " · 本人"}</small>
              <small className="narrow-value">{roleLabels[member.role]} · {scope(member)} · {permissions}</small></td>
            <td>{roleLabels[member.role]}</td><td>{scope(member)}<small>{permissions}</small></td>
            <td className={member.status === "pending" ? "stock-warning" : ""}>{statusLabels[member.status]}</td>
            <td>{actions(member)}</td>
          </tr>;
        })}</tbody>
      </table>
      {!data.users.length && <div className="work-empty" role="status">{pending && !data.pending ? "暂时没有待审核账号" : "没有符合条件的账号"}
        <button type="button" onClick={() => change({ warehouseId: "", status: "", role: "", search: "" })}>查看全部</button></div>}
      <div className="settings-bar work-count">
        <button type="button" className="work-tool" onClick={retry}><RefreshCw size={15} />刷新</button>
        <ListPages data={data.pagination} turn={value => change({ page: String(value) })} />
      </div>
    </>}
    {panel && <MemberDialog panel={panel} close={() => setPanel(undefined)} reload={() => { setPanel(undefined); retry(); }}
      saved={result => { setPanel(undefined); setNotice(result.message); accountsChanged(); }} />}
  </>;
}
