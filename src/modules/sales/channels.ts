import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { conflict, invalid, missing, mutate, pageOf, text } from "@/lib/trade";
import type { SalesChannel, SalesChannels } from "./types";

const columns = `id, channelName, COALESCE(channelType,'') AS channelType, COALESCE(contactInfo,'') AS contactInfo,
  COALESCE(remark,'') AS remark, status, usageCount, updatedAt`;
const ordering = "ORDER BY usageCount DESC, createdAt DESC, id";

export function activeChannels() {
  return db.prepare<[], SalesChannel>(`SELECT ${columns} FROM sales_channels WHERE status='active' AND deleted=0 ${ordering}`).all();
}

export function readChannels(params: URLSearchParams): SalesChannels {
  const search = text(params.get("search"));
  const status = text(params.get("status"));
  if (status && !["active", "inactive", "all"].includes(status)) invalid("请选择有效的渠道状态");
  const filter = `WHERE deleted=0 AND (@status = '' OR status = @status)
    AND instr(lower(channelName || ' ' || COALESCE(channelType,'') || ' ' || COALESCE(contactInfo,'') || ' ' || COALESCE(remark,'')),lower(@search)) > 0`;
  const values = { search, status: status === "all" ? "" : status };
  return db.transaction(() => {
    const total = db.prepare<typeof values, number>(`SELECT COUNT(*) FROM sales_channels ${filter}`).pluck().get(values)!;
    const result = pageOf(total, params);
    const paging = { ...values, limit: result.pageSize, skip: (result.page - 1) * result.pageSize };
    const items = db.prepare<typeof paging, SalesChannel>(`SELECT ${columns} FROM sales_channels ${filter} ${ordering} LIMIT @limit OFFSET @skip`).all(paging);
    return { items, ...result };
  })();
}

function channel(id: string) {
  return db.prepare<[string], SalesChannel>(`SELECT ${columns} FROM sales_channels WHERE id=? AND deleted=0`).get(id)
    ?? missing("销售渠道不存在或已删除");
}

// The same timestamp doubles as a version for management edits. A sale that
// changes usageCount must also invalidate any stale copy of the channel.
export const newVersion = `MAX(strftime('%Y-%m-%d %H:%M:%f','now'),
  COALESCE(strftime('%Y-%m-%d %H:%M:%f',updatedAt,'+0.001 seconds'),''))`;

export function changeChannel(actor: string, method: "POST" | "PATCH" | "DELETE", input: unknown): SalesChannel {
  return mutate(actor, `sales:channel:${method}`, input, body => {
    const previous = method === "POST" ? undefined : channel(text(body.id));
    if (previous && previous.updatedAt !== body.expectedUpdatedAt) conflict("渠道已更新，请重新核对");
    if (previous && method === "DELETE") {
      db.prepare(`UPDATE sales_channels SET deleted=1, updatedAt=${newVersion} WHERE id=?`).run(previous.id);
      return previous;
    }
    const values = { ...previous, ...body };
    const name = text(values.channelName);
    const status = values.status ?? "active";
    if (!name) invalid("请输入渠道名称");
    if (status !== "active" && status !== "inactive") invalid("请选择有效的渠道状态");
    const id = previous?.id ?? `channel_${randomUUID()}`;
    if (previous?.channelName !== name) {
      const used = db.prepare(`SELECT 1 FROM sales_channels WHERE channelName=? COLLATE NOCASE AND id<>?
        UNION ALL SELECT 1 FROM sales_records WHERE saleChannel=? COLLATE NOCASE LIMIT 1`).get(name, id, name);
      if (used) conflict("该名称已被渠道或历史销售记录使用，请更换名称");
    }
    const args = { id, name, status, type: text(values.channelType), contact: text(values.contactInfo), remark: text(values.remark) };
    if (previous) {
      db.prepare(`UPDATE sales_channels SET channelName=@name, channelType=@type, contactInfo=@contact, remark=@remark,
        status=@status, updatedAt=${newVersion} WHERE id=@id`).run(args);
    } else {
      db.prepare(`INSERT INTO sales_channels(id,channelName,channelType,contactInfo,remark,status,createdBy,createdAt,updatedAt)
        VALUES(@id,@name,@type,@contact,@remark,@status,@actor,datetime('now'),strftime('%Y-%m-%d %H:%M:%f','now'))`).run({ ...args, actor });
    }
    return channel(id);
  });
}
