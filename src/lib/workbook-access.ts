export const WORKBOOK_CATEGORIES = ["after-sales", "daily"] as const;
export type WorkbookCategory = (typeof WORKBOOK_CATEGORIES)[number];
export type WorkbookPermission = { access: "none" | "read" | "edit"; canDownload: boolean };
export type WorkbookPermissions = Record<WorkbookCategory, WorkbookPermission>;

type Actor = { role: string; workbookPermissions?: Partial<WorkbookPermissions> };

export function getWorkbookPermission(actor: Actor, category: WorkbookCategory): WorkbookPermission {
  if (actor.role === "admin") return { access: "edit", canDownload: true };
  const grant = actor.workbookPermissions?.[category];
  if (grant?.access === "read" || grant?.access === "edit") return grant;
  return { access: "none", canDownload: false };
}

export function canAccessWorkbooks(actor: Actor) {
  return WORKBOOK_CATEGORIES.some(category => getWorkbookPermission(actor, category).access !== "none");
}
