import { useState } from "react";
import type { SessionUser, UserRole } from "@/lib/auth";
import type { WorkbookPermissions } from "@/lib/workbook-access";
import { AccountDialog, PasswordFields, passwordValue, type AccountResult } from "./AccountDialog";
import { Choice } from "./WorkControls";

export const roleLabels = { viewer: "普通用户", warehouse_manager: "分仓管", admin: "管理员" };
export const statusLabels = { active: "正常", pending: "待审核", rejected: "已拒绝", disabled: "已停用", deleted: "已删除" };
const grants = { none: "无权限", read: "只读", edit: "可编辑" };
const categories = { daily: "每日工单", "after-sales": "售后工单" };
const actions = {
  create: "创建账号", profile: "编辑资料", access: "分配权限", approve: "审核注册申请", reset: "重置密码", remove: "删除账号",
};
export type MemberPanel = ({ action: "create" } | { action: Exclude<keyof typeof actions, "create">; user: SessionUser }) & {
  warehouses: SessionUser["warehouses"];
};

function selected<T extends string>(labels: Record<T, string>, label: string) {
  return (Object.keys(labels) as T[]).find(key => labels[key] === label)!;
}

export function MemberDialog({ panel, close, saved, reload }: {
  panel: MemberPanel; close: () => void; saved: (result: AccountResult) => void; reload: () => void;
}) {
  const { action, warehouses } = panel;
  const member = panel.action === "create" ? undefined : panel.user;
  const [role, setRole] = useState<UserRole>(member?.role ?? "viewer");
  const [enabled, setEnabled] = useState(action !== "access" || member?.status === "active");
  const [view, setView] = useState(member?.canViewInventory ?? true);
  const [edit, setEdit] = useState(member?.canEditInventory ?? false);
  const [permissions, setPermissions] = useState<WorkbookPermissions>(member?.workbookPermissions ?? {
    daily: { access: "none", canDownload: false }, "after-sales": { access: "none", canDownload: false },
  });
  const sites = warehouses.filter(row => row.status === "active");
  const [ids, setIds] = useState(member?.warehouses.filter(row => row.status === "active").map(row => row.id) ?? []);
  const approval = action === "approve";
  const access = action === "access" || action === "create" || approval && enabled;
  const title = actions[action];
  const submit = approval ? enabled ? "通过申请" : "拒绝申请" : action === "remove" ? "确认删除" : action === "create" ? "创建账号" : "确认保存";
  function fields(form: FormData) {
    const identity = { id: member?.id, expectedRevision: member?.updatedAt };
    if (action === "reset") return { ...identity, newPassword: passwordValue(form) };
    if (action === "profile") return { ...identity, realName: form.get("realName") };
    if (approval && !enabled) return { ...identity, status: "rejected" };
    if (role === "warehouse_manager" && enabled && !ids.length) throw new Error("请至少选择一个启用仓库");
    const rights = { role, status: enabled ? "active" : "disabled", warehouseIds: role === "warehouse_manager" ? ids : [],
      canViewInventory: role === "viewer" || view, canEditInventory: role !== "viewer" && edit,
      workbookPermissions: role === "admin" ? undefined : permissions };
    if (!member) return { ...rights, username: form.get("username"), realName: form.get("realName"), password: passwordValue(form) };
    return { ...identity, ...rights };
  }
  return <AccountDialog title={title} submit={submit} wide={access} close={close} saved={saved} reload={member && reload}
    request={form => {
      if (action === "remove" && member) {
        const query = new URLSearchParams({ id: member.id, expectedRevision: member.updatedAt || "" });
        return { path: `/api/users?${query}`, method: "DELETE" };
      }
      return { path: "/api/users", method: member ? "PATCH" : "POST", fields: fields(form) };
    }}>
    {member ? <div className="desk-wide member-identity"><strong>{member.realName || member.username}</strong>
      <small>{member.username} · {roleLabels[member.role]} · {statusLabels[member.status]}</small></div>
      : <label>登录账号<input name="username" autoComplete="off" maxLength={64} placeholder="字母、数字或 ._-" /></label>}
    {(!member || action === "profile") && <label className={member ? "desk-wide" : ""}>姓名
      <input name="realName" maxLength={80} defaultValue={member?.realName || ""} placeholder="输入姓名" /></label>}
    {approval && <label>审核结果<Choice label="审核结果" value={enabled ? "通过" : "拒绝"} options={["通过", "拒绝"]}
      onChange={value => setEnabled(value === "通过")} /></label>}
    {action === "access" && <label>账号状态<Choice label="账号状态" value={enabled ? "正常" : "已停用"} options={["正常", "已停用"]}
      onChange={value => setEnabled(value === "正常")} /></label>}
    {access && <>
      <label className={member ? "" : "desk-wide"}>账号角色<Choice label="账号角色" options={Object.values(roleLabels)} value={roleLabels[role]}
        onChange={label => setRole(selected(roleLabels, label))} /></label>
      {role === "warehouse_manager" && <fieldset className="desk-wide settings-access"><legend>可管理仓库</legend>
        {sites.map(site => <label key={site.id}><input type="checkbox" className="desk-check" checked={ids.includes(site.id)}
          onChange={event => setIds(event.target.checked ? [...ids, site.id] : ids.filter(id => id !== site.id))} />{site.name}</label>)}
        {!sites.length && <p className="stock-warning">请先启用仓库</p>}
      </fieldset>}
      {role === "viewer" ? <p className="desk-wide desk-note">全部仓库库存只读，可查看采购价和成本合计。</p> : <fieldset className="desk-wide settings-access">
        <legend>库存权限{role === "admin" ? " · 全部仓库" : " · 所选仓库"}</legend>
        <label><input type="checkbox" className="desk-check" checked={view} onChange={event => {
          setView(event.target.checked);
          if (!event.target.checked) setEdit(false);
        }} />查看库存</label>
        <label><input type="checkbox" className="desk-check" checked={edit} onChange={event => {
          setEdit(event.target.checked);
          if (event.target.checked) setView(true);
        }} />编辑机器资料</label>
      </fieldset>}
      {role === "admin" ? <p className="desk-wide desk-note">管理员可编辑和下载全部工作簿。</p>
        : (["daily", "after-sales"] as const).map(category => {
          const label = categories[category];
          const grant = permissions[category];
          return <div key={category} className="settings-grant desk-wide"><span>{label}</span>
            <Choice label={`${label}访问权限`} value={grants[grant.access]} options={Object.values(grants)} onChange={value => {
              const access = selected(grants, value);
              setPermissions({ ...permissions, [category]: { access, canDownload: access !== "none" && grant.canDownload } });
            }} />
            <label><input type="checkbox" className="desk-check" aria-label={`${label}允许下载`} disabled={grant.access === "none"}
              checked={grant.canDownload} onChange={event => setPermissions({ ...permissions,
                [category]: { ...grant, canDownload: event.target.checked } })} />允许下载</label>
          </div>;
        })}
    </>}
    {(!member || action === "reset") && <PasswordFields create={!member} />}
    {action === "remove" && <p className="desk-wide">删除后该账号将退出所有设备，历史单据继续保留经办信息。</p>}
    {action === "reset" && <p className="desk-note desk-wide">密码更新后，该账号需要重新登录。</p>}
    {action === "access" && <p className="desk-note desk-wide">变更角色、状态、仓库或库存权限后需重新登录。仅调整工作簿授权会即时生效。</p>}
  </AccountDialog>;
}
