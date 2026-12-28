import db from "@/lib/db";

const documents = {
  AS: ["after_sale_records", "afterSaleNo"], SR: ["return_receipts", "receiptNo"],
  租: ["rental_orders", "rentalNo"],
  XS: ["sales_records", "recordNo"], RT: ["return_orders", "returnNo"],
} as const;

// Allocate under the caller's immediate write transaction, including historical and deleted numbers.
export function documentNumber(kind: keyof typeof documents, day: string) {
  if (!db.inTransaction) throw new Error("单号须在写入事务中生成");
  const [table, column] = documents[kind];
  const prefix = kind + day.slice(0, 10).replaceAll("-", "");
  const sequence = db.prepare<[string, string], number>(`SELECT COALESCE(MAX(CAST(substr(${column},length(?) + 1) AS INTEGER)),0)+1
    FROM ${table} WHERE ${column} GLOB ? || '[0-9]*'`).pluck().get(prefix, prefix)!;
  return prefix + String(sequence).padStart(3, "0");
}
