import { USER_ROLES, type AuthUser, type UserRole } from "@/lib/auth";
import db from "@/lib/db";
import { invalid, object, text, type Data } from "@/lib/trade";
import { WORKBOOK_CATEGORIES, type WorkbookPermissions } from "@/lib/workbook-access";
import { releaseEdits } from "./sessions";

export const userStatuses = ["active", "pending", "disabled", "rejected"] as const;

function flag(value: unknown, fallback: boolean) {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") invalid("库存权限格式不正确");
  return value;
}

function grantedWarehouses(input: Data, previous: string[], role: UserRole, active: boolean) {
  const raw = input.warehouseIds ?? input.warehouses ?? (input.warehouseId ? [input.warehouseId] : undefined);
  if (role !== "warehouse_manager") return [];
  const values = raw === undefined ? previous : raw;
  if (!Array.isArray(values) || values.some(value => !text(value))) invalid("仓库列表格式不正确");
  const ids = [...new Set(values.map(text))].sort();
  if (ids.length > 100) invalid("最多分配 100 个仓库");
  const available = db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND status = 'active'");
  const enabled = ids.filter(id => available.get(id));
  if (raw !== undefined && enabled.length !== ids.length) invalid("包含不存在或停用的仓库，请重新选择");
  if (active && !enabled.length) invalid("启用分仓管前必须分配至少一个启用仓库");
  return ids;
}

function bookPermissions(value: unknown) {
  if (!object(value) || Object.keys(value).length !== WORKBOOK_CATEGORIES.length) invalid("请同时指定两类工作簿的权限");
  const permissions = {} as WorkbookPermissions;
  for (const category of WORKBOOK_CATEGORIES) {
    const entry = value[category];
    if (!object(entry) || Object.keys(entry).length !== 2) invalid("工作簿权限格式不正确");
    const { access, canDownload } = entry;
    if (access !== "none" && access !== "read" && access !== "edit") invalid("请选择有效的工作簿权限");
    if (typeof canDownload !== "boolean" || (access === "none" && canDownload)) invalid("允许下载前须有查看权限");
    permissions[category] = { access, canDownload };
  }
  return permissions;
}

export function memberGrants(input: Data, existing?: AuthUser) {
  const role = input.role === undefined ? existing?.role ?? "warehouse_manager" : USER_ROLES.find(value => value === input.role);
  const status = userStatuses.find(value => value === (input.status === undefined ? existing?.status || "active" : input.status));
  if (!role || !status) invalid("角色或账号状态不正确");
  const previous = existing?.warehouses.map(w => w.id).sort() ?? [];
  const ids = grantedWarehouses(input, previous, role, status === "active");
  const edit = flag(input.canEditInventory, existing?.canEditInventory ?? role === "admin");
  const view = flag(input.canViewInventory, existing?.canViewInventory ?? true);
  const canEditInventory = role !== "viewer" && edit;
  const canViewInventory = role === "viewer" || canEditInventory || view;
  const assignmentsChanged = previous.length !== ids.length || ids.some((id, index) => previous[index] !== id);
  const accessChanged = !existing || assignmentsChanged || role !== existing.role || status !== existing.status ||
    canViewInventory !== existing.canViewInventory || canEditInventory !== existing.canEditInventory;
  const permissions = input.workbookPermissions === undefined ? undefined : bookPermissions(input.workbookPermissions);
  const changedBooks = role !== "admin" && permissions && WORKBOOK_CATEGORIES.some(category => {
    const before = existing?.workbookPermissions[category];
    return before?.access !== permissions[category].access || before?.canDownload !== permissions[category].canDownload;
  });
  return { role, status, canEditInventory, canViewInventory, ids, assignmentsChanged, accessChanged,
    permissions: changedBooks ? permissions : undefined };
}

export function applyGrants(id: string, grants: ReturnType<typeof memberGrants>, actor: string, now: string) {
  if (grants.assignmentsChanged) {
    db.prepare("DELETE FROM user_warehouses WHERE userId = ?").run(id);
    const grant = db.prepare("INSERT INTO user_warehouses(userId,warehouseId,createdBy,createdAt) VALUES(?,?,?,?)");
    for (const warehouse of grants.ids) grant.run(id, warehouse, actor, now);
  }
  if (grants.role === "admin" || grants.permissions) {
    db.prepare("DELETE FROM user_workbook_permissions WHERE userId = ?").run(id);
  }
  if (!grants.permissions) return;
  const insert = db.prepare("INSERT INTO user_workbook_permissions(userId,category,access,canDownload) VALUES(?,?,?,?)");
  for (const category of WORKBOOK_CATEGORIES) {
    const { access, canDownload } = grants.permissions[category];
    if (access !== "none") insert.run(id, category, access, Number(canDownload));
    if (access !== "edit") releaseEdits(id, category);
  }
}
