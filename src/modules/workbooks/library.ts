import { randomUUID } from "node:crypto";
import { loginUser, type Login } from "@/lib/auth";
import db from "@/lib/db";
import { conflict, invalid, missing, pageOf, text, type Data } from "@/lib/trade";
import { getWorkbookPermission } from "@/lib/workbook-access";
import { nextUpdate } from "@/modules/auth/profile";
import { available, checkVersion, digest, permission, pruneLocks, recordWrite, summary, summaryRows, withBook } from "./store";
import { blankBook, bookName, category, validateSnapshot, versionOf } from "./validate";
import { checkpoint, detail, readVersion, resetStructure } from "./versions";

export function listBooks(login: Login, params: URLSearchParams) {
  const group = category(params.get("category"));
  const deleted = params.get("deleted") === "1";
  const keyword = text(params.get("q")).slice(0, 120);
  return db.transaction(() => {
    const permissions = permission(loginUser(login), group, deleted ? "admin" : "read");
    pruneLocks();
    const where = `w.category=? AND w.deletedAt IS ${deleted ? "NOT " : ""}NULL AND instr(lower(w.name),lower(?))>0`;
    const total = db.prepare(`SELECT COUNT(*) FROM workbooks w WHERE ${where}`).pluck().get(group, keyword) as number;
    const pagination = pageOf(total, params, 30);
    const { page, pageSize } = pagination;
    const items = summaryRows(login, where + " ORDER BY w.updatedAt DESC, w.id LIMIT ? OFFSET ?",
      [group, keyword, pageSize, (page - 1) * pageSize]);
    return { items, permissions, pagination, page, pageSize, total };
  }).immediate();
}

// Restoring work pages only needs authorised names, never unopened document bodies.
export function bookTitles(login: Login, ids: string[]) {
  const keys = [...new Set(ids)];
  if (!keys.length || keys.length > 100) invalid("每次可查询 1 至 100 个工作簿名称");
  return db.transaction(() => {
    const user = loginUser(login);
    const names = db.prepare(`SELECT id, name, category FROM workbooks WHERE deletedAt IS NULL AND id IN
      (SELECT value FROM json_each(?))`).all(JSON.stringify(keys)) as { id: string; name: string; category: "daily" | "after-sales" }[];
    return names.filter(book => getWorkbookPermission(user, book.category).access !== "none");
  }).immediate();
}

export type Original = { name: string; bytes: Buffer };

export function createBook(login: Login, input: Data, file?: Original) {
  const group = category(input.category);
  const name = bookName(input.name);
  const snapshot = input.snapshot === undefined ? blankBook(name) : validateSnapshot(input.snapshot);
  snapshot.name = name;
  const source = file ? { name: file.name, digest: digest(file.bytes) }
    : input.snapshot === undefined ? null : digest(JSON.stringify(snapshot));
  return db.transaction(() => {
    const user = loginUser(login);
    const permissions = permission(user, group, "edit");
    const result = recordWrite(login, "create", input.operationId, { group, name, source }, () => {
      const key = randomUUID();
      const now = new Date().toISOString();
      db.prepare(`INSERT INTO workbooks(id, category, name, createdBy, updatedBy, createdAt, updatedAt, originalFileName, originalFile)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(key, group, name, user.id, user.id, now, now, file?.name ?? null, file?.bytes ?? null);
      checkpoint(key, 1, validateSnapshot(snapshot), file ? "import" : "create", user.id, now);
      resetStructure(key, 1);
      return { id: key };
    });
    const book = summary(login, result.id);
    if (book.deletedAt) conflict("工作簿已创建，随后被移入了回收站");
    return detail({ book, user, login, permissions });
  }).immediate();
}

export function editLibrary(login: Login, id: string, action: "rename" | "recycle" | "restore", input: Data) {
  const name = action === "rename" ? bookName(input.name) : undefined;
  return withBook(login, id, action === "rename" ? "edit" : "admin", ({ book }) => {
    const { expectedVersion, expectedRevision } = input;
    return recordWrite(login, action, input.operationId, { id, name, expectedVersion, expectedRevision }, () => {
      if (!!book.deletedAt !== (action === "restore")) conflict("工作簿回收状态已变，请刷新列表");
      if (expectedVersion !== undefined) checkVersion(book, versionOf(expectedVersion));
      if (expectedRevision !== undefined && expectedRevision !== book.updatedAt) conflict("工作簿资料已变化，请刷新列表后再试");
      available(book);
      const now = nextUpdate(book.updatedAt);
      db.prepare("UPDATE workbooks SET name=?, deletedAt=?, updatedAt=?, updatedBy=? WHERE id=?")
        .run(name ?? book.name, action === "recycle" ? now : null, now, login.userId, id);
      return summary(login, id);
    });
  }, true);
}

export function getOriginal(login: Login, id: string) {
  return withBook(login, id, "download", () => {
    const file = db.prepare<[string], Original>(`SELECT originalFileName AS name,originalFile AS bytes FROM workbooks
      WHERE id=? AND originalFile IS NOT NULL`).get(id);
    if (!file) missing("该工作簿没有可下载的导入原件");
    return file;
  });
}

export function exportSnapshot(login: Login, id: string, target: string | null) {
  return withBook(login, id, "download", ({ book }) => {
    const version = target ? versionOf(Number(target)) : book.version;
    if (version > book.version) missing("找不到指定工作簿版本");
    const name = book.name + (target ? "-V" + version : "") + ".xlsx";
    return { name, snapshot: readVersion(id, version) };
  });
}
