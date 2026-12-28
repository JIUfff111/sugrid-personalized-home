import { randomUUID } from "node:crypto";
import { assertInventoryView, AuthError, type SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { LabelError, templateRows } from "./read";
import { availableDesigns, builtIn, designFrom, isRecord, type LabelDesign } from "./templates";

export function listDesigns(user: SessionUser) {
  if (user.role === "warehouse_manager") assertInventoryView(user);
  else if (user.role !== "admin") throw new AuthError("FORBIDDEN", "无权查看标签模板");
  return availableDesigns(templateRows());
}

function settings({ fields, elements, layoutMode, fieldGap }: LabelDesign) {
  return JSON.stringify({ fields, elements, layoutMode, fieldGap });
}

function insert(design: LabelDesign, actor: string, now: string) {
  db.prepare(`INSERT INTO label_templates
    (id, templateName, templateType, width, height, orientation, fields, isDefault, createdBy, createdAt, updatedAt)
    VALUES (?, ?, 'inventory', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(design.id, design.templateName, design.width, design.height, design.orientation, settings(design),
      Number(design.isDefault), actor, now, now);
}

function installDefault(actor: string, now: string) {
  // Legacy UNIQUE constraints include retired names. Leave those historical
  // rows alone and allocate a fresh name when materializing the fallback.
  const reserved = db.prepare("SELECT 1 FROM label_templates WHERE templateName = ?");
  let name = builtIn.templateName;
  let suffix = 2;
  while (reserved.get(name)) name = `${builtIn.templateName} ${suffix++}`;
  insert({ ...builtIn, templateName: name }, actor, now);
}

function validate(input: Record<string, unknown>, existing?: LabelDesign) {
  const design = designFrom({ ...existing, ...input });
  if (!design) throw new LabelError("请核对纸张尺寸、方向和字段，确保内容可见且条码与线条在纸张范围内");
  if (!design.templateName || design.templateName.length > 40) throw new LabelError("模板名称须为 1 至 40 个字符");
  const nameTaken = db.prepare("SELECT 1 FROM label_templates WHERE templateName = ? AND id <> ?")
    .get(design.templateName, existing?.id ?? "");
  if (nameTaken) throw new LabelError("模板名称已使用，请更换名称", 409);
  return design;
}

// Use the existing timestamp column as a revision even when a second save
// occurs during the same millisecond. Stored times are in Beijing local time.
function nextTimestamp(previous: string) {
  const last = Date.parse(previous.replace(" ", "T") + "Z");
  const now = Date.now() + 8 * 60 * 60 * 1000;
  return new Date(Number.isFinite(last) ? Math.max(last + 1, now) : now).toISOString().slice(0, 23).replace("T", " ");
}

type Method = "POST" | "PATCH" | "DELETE";

export function writeDesign(user: SessionUser, method: Method, input: unknown) {
  if (user.role !== "admin") throw new AuthError("FORBIDDEN", "仅管理员可维护标签模板");
  if (!isRecord(input)) throw new LabelError("请提交有效的标签模板");
  if (input.action !== undefined && (method !== "PATCH" || input.action !== "setDefault")) throw new LabelError("无效的模板操作");
  const creating = method === "POST";
  if (!creating && (typeof input.id !== "string" || !input.id.trim())) throw new LabelError("请选择标签模板");

  return db.transaction(() => {
    const rows = templateRows();
    const designs = availableDesigns(rows);
    const existing = creating ? undefined : designs.find(design => design.id === input.id);
    if (!creating && !existing) throw new LabelError("模板不存在或格式无效，请重新读取", 404);
    if (method === "DELETE" && existing?.isDefault) throw new LabelError("请先将其他模板设为默认", 409);
    if (existing && (input.expectedUpdatedAt ?? input.updatedAt) !== existing.updatedAt) {
      throw new LabelError("模板已发生变化，请保留修改并重新核对", 409);
    }
    const now = nextTimestamp(rows.reduce((max, row) => row.updatedAt > max ? row.updatedAt : max, ""));
    // The first successful change materializes the same fallback that printing
    // offers on an empty database. Failed submissions leave the database empty.
    if (!rows.length) installDefault(user.id, now);
    const id = existing?.id ?? `label_${randomUUID()}`;
    const makeDefault = input.action === "setDefault" || input.isDefault === true || !designs.length;
    const defaultId = makeDefault && method !== "DELETE" ? id : designs[0]?.id;
    if (method === "DELETE") {
      db.prepare("UPDATE label_templates SET deleted = 1, isDefault = 0, updatedAt = ? WHERE id = ?").run(now, id);
    } else if (!input.action) {
      const design = validate(input, existing);
      if (creating) {
        insert({ ...design, id, isDefault: defaultId === id }, user.id, now);
      } else {
        db.prepare(`UPDATE label_templates SET templateName = ?, width = ?, height = ?, orientation = ?, fields = ?, updatedAt = ?
          WHERE id = ?`).run(design.templateName, design.width, design.height, design.orientation, settings(design), now, id);
      }
    }
    db.prepare(`UPDATE label_templates SET isDefault = (id = ?), updatedAt = ?
      WHERE deleted = 0 AND templateType = 'inventory' AND isDefault <> (id = ?)`)
      .run(defaultId, now, defaultId);
    if (method === "DELETE") return { id };
    const saved = availableDesigns(templateRows()).find(template => template.id === id);
    if (!saved) throw new LabelError("模板保存失败，请核对后重试", 500);
    return saved;
  }).immediate();
}
