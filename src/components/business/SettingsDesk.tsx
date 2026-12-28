import Link from "next/link";
import { usePageRoute } from "../original-home/page-route";
import { useId, useState } from "react";
import { KeyRound, Laptop, Monitor, Plus, Smartphone } from "lucide-react";
import { entryHref } from "../original-home/home-entries";
import { warehouseOptions } from "../original-home/inventory-totals";
import { ListSearch } from "./ListTools";
import { Choice } from "./WorkControls";
import { ActionReview, Preview } from "./settings-actions";
import { LabelDesigner } from "./settings-print";
import { Workbooks } from "./settings-workbooks";
import { DataManager } from "./settings-data";

const staff = [
  { name: "陈晓", id: "chenxiao", role: "分仓管", scope: warehouseOptions[0], status: "正常" },
  { name: "李宁", id: "lining", role: "分仓管", scope: "未授权", status: "待审核" },
  { name: "周诚", id: "zhoucheng", role: "分仓管", scope: "未授权", status: "待审核" },
  { name: "许晴", id: "xuqing", role: "普通用户", scope: "全部仓库（只读）", status: "正常" },
  { name: "系统管理员", id: "admin", role: "管理员", scope: "全部仓库", status: "正常" },
];

const sessions = [
  { icon: Monitor, device: "Windows · Edge", last: "2026-12-26 14:22:08", current: true },
  { icon: Smartphone, device: "iOS · Safari", last: "2026-12-26 11:06:35", current: false },
  { icon: Laptop, device: "macOS · Chrome", last: "2026-12-25 17:08:42", current: false },
];

function PasswordInputs({ labels }: { labels: string[] }) {
  const noteId = useId();
  return <>{labels.map(label => <label className="desk-wide" key={label}>{label}
    <input type="password" placeholder="••••••••" readOnly aria-describedby={noteId} />
  </label>)}<p id={noteId} className="desk-note desk-wide">演示使用密码占位符，实际变更后需重新登录。</p></>;
}

function PersonalAccount() {
  const [history, setHistory] = useState(false);
  const [action, setAction] = useState("");
  const close = () => setAction("");
  const me = staff[0];
  return <>
    <div className="settings-account work-toolbar">
      <span className="settings-monogram" aria-hidden="true">陈</span>
      <div><h2>{me.name}</h2><p>{me.id}</p></div>
      <div><span>{me.role}</span><p>{me.scope}</p></div>
      <div className="desk-actions">
        <button type="button" className="desk-secondary" onClick={() => setAction("修改姓名")}>修改姓名</button>
        <button type="button" className="desk-secondary" onClick={() => setAction("修改密码")}><KeyRound size={15} />修改密码</button>
      </div>
    </div>
    <div className="work-toolbar settings-bar">
      <div className="work-tabs">
        <button type="button" aria-pressed={!history} onClick={() => setHistory(false)}>在线设备</button>
        <button type="button" aria-pressed={history} onClick={() => setHistory(true)}>登录记录</button>
      </div>
      {!history && <button type="button" className="work-tool" onClick={() => setAction("其他 2 台设备")}>退出其他设备</button>}
    </div>
    <ul className="settings-list">{sessions.map(({ device, last, current, icon: Icon }) => (
      <li key={device}>
        <Icon size={22} aria-hidden="true" />
        <div><strong>{device}</strong><small>{history ? "登录时间" : "最近活跃"}　{last}</small></div>
        {history ? <span>登录成功</span> : <div className="desk-actions">
          {current && <span className="desk-note">当前设备</span>}
          <button className="work-tool" type="button" aria-label={`退出 ${device}`} onClick={() => setAction(device)}>退出</button>
        </div>}
      </li>
    ))}</ul>
    {action === "修改姓名" ? <ActionReview title={action} onClose={close}>
      <label className="desk-wide">姓名<input name="姓名" defaultValue={me.name} /></label>
    </ActionReview> : action === "修改密码" ? <ActionReview title={action} onClose={close}>
      <input type="hidden" name="登录账号" value={me.id} />
      <PasswordInputs labels={["当前密码", "新密码", "确认新密码"]} />
    </ActionReview> : action && <Preview title="退出登录" onClose={close}>
      <p>将退出 {action} 上的登录会话，再次使用时需重新登录。</p>
    </Preview>}
  </>;
}

type Member = typeof staff[number];
type MemberAction = { member?: Member; title: string };

function MemberDialog({ action: { member, title }, close }: { action: MemberAction; close: () => void }) {
  const review = title === "审核注册申请";
  const [decision, setDecision] = useState("通过");
  const [role, setRole] = useState(!member || review ? "分仓管" : member.role);
  const [access, setAccess] = useState(["只读", "可编辑"]);
  const permissions = (!member || review || title === "分配权限") && decision === "通过";
  return <ActionReview title={title} onClose={close} wide={permissions}>
    <label>用户名<input name="用户名" defaultValue={member?.id} readOnly={!!member} placeholder="输入登录账号" /></label>
    <label>姓名<input name="姓名" defaultValue={member?.name} readOnly={!!member && title !== "编辑资料"} placeholder="输入姓名" /></label>
    {review && <label>审核结果<Choice label="审核结果" name="审核结果" value={decision} options={["通过", "拒绝"]} onChange={setDecision} /></label>}
    {title === "分配权限" && <label>账号状态<Choice label="账号状态" name="账号状态" defaultValue={member?.status} options={["正常", "已停用"]} /></label>}
    {permissions && <>
      <label>账号角色<Choice label="账号角色" name="账号角色" options={["普通用户", "分仓管", "管理员"]} value={role} onChange={setRole} /></label>
      {role === "分仓管" && <fieldset className="desk-wide settings-access">
        <legend>可管理仓库</legend>
        {warehouseOptions.map(name => <label key={name}>
          <input className="desk-check" name="仓库范围" type="checkbox" value={name} defaultChecked={member?.scope === name} />{name}
        </label>)}
      </fieldset>}
      {role !== "普通用户" && <fieldset className="desk-wide settings-access">
        <legend>库存机器权限</legend>
        <label><input className="desk-check" name="库存机器权限" type="checkbox" value="可查看" defaultChecked />可查看</label>
        <label><input className="desk-check" name="库存机器权限" type="checkbox" value="可编辑" />可编辑</label>
      </fieldset>}
      {role === "管理员" ? <p className="desk-wide desk-note">管理员可管理全部仓库，查看、编辑和下载两类工作簿。</p> : <>
        <p className="desk-wide desk-note">{role === "普通用户" ? "全部仓库的库存只读。" : "可查看授权仓的库存、分析和移动记录，申请调拨。"}</p>
        {["售后工单", "每日工单"].map((category, index) => <div key={category} className="settings-grant">
          <span>{category}</span>
          <Choice label={`${category}访问权限`} name={category} value={access[index]} options={["无权限", "只读", "可编辑"]}
            onChange={next => setAccess(access.map((value, slot) => index === slot ? next : value))} />
          {access[index] !== "无权限" && <label><input className="desk-check" name="允许下载" value={category} type="checkbox" />允许下载</label>}
        </div>)}
      </>}
    </>}
    {(!member || title === "重置密码") && <PasswordInputs labels={[member ? "新密码" : "初始密码", "确认密码"]} />}
  </ActionReview>;
}

function Users() {
  const pending = usePageRoute().params.get("status") === "pending";
  const [search, setSearch] = useState("");
  const [action, setAction] = useState<MemberAction | null>(null);
  const term = search.trim().toLowerCase();
  const results = staff.filter(member => (!pending || member.status === "待审核") &&
    [member.id, member.name, member.scope, member.role].some(field => field.includes(term)));
  return <>
    <div className="work-toolbar settings-users">
      <nav className="work-tabs" aria-label="账号状态">
        <Link href={entryHref("users")} aria-current={pending ? undefined : "page"}>全部账号</Link>
        <Link href={entryHref("users", { status: "pending" })} aria-current={pending ? "page" : undefined}>待审核 2</Link>
      </nav>
      <ListSearch placeholder="搜索账号、姓名或仓库" value={search} change={setSearch} />
      <button type="button" className="button button-primary work-action" onClick={() => setAction({ title: "创建账号" })}><Plus size={16} />创建账号</button>
    </div>
    <table className="work-table settings-roles">
      <thead><tr><th>账号</th><th>角色</th><th>仓库范围</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>{results.map(member => {
        const actions = member.status === "待审核" ? ["审核注册申请"] : ["编辑资料", "分配权限", "重置密码"];
        return <tr key={member.id}>
          <td><strong>{member.name}</strong><small>{member.id}</small><small className="narrow-value">{member.role} · {member.scope}</small></td>
          <td>{member.role}</td><td>{member.scope}</td><td>{member.status}</td>
          <td>{member.id === "admin" ? <span className="desk-note">内置账号</span> : <div className="desk-actions">
            {actions.map(title => <button key={title} type="button" className="work-tool" aria-label={`${member.name} · ${title}`}
              onClick={() => setAction({ title, member })}>{title}</button>)}
          </div>}</td>
        </tr>;
      })}</tbody>
    </table>
    {!results.length && <div className="work-empty" role="status">没有符合条件的账号<button type="button" onClick={() => setSearch("")}>清空筛选</button></div>}
    {action && <MemberDialog action={action} close={() => setAction(null)} />}
  </>;
}

export function SettingsDesk({ entry }: { entry: "account" | "users" | "print" | "data" | "workbook" }) {
  switch (entry) {
    case "account": return <PersonalAccount />;
    case "users": return <Users />;
    case "print": return <LabelDesigner />;
    case "data": return <DataManager />;
    case "workbook": return <Workbooks />;
  }
}
