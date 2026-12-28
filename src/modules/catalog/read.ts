import db from "@/lib/db";
import { activeWarehouses } from "@/modules/dashboard/queries";
import { parseManualSKUOptions } from "../../../scripts/sku-catalog/manual-options.cjs";

type ModelRow = {
  id: string; source: "builtin" | "manual"; productType: string; brand: string; model: string; year: number | null;
  cpuOptions: string; ramOptions: string; storageOptions: string; gpuOptions: string; screenOptions: string; colorOptions: string;
};

const columns = `id, productType, brand, model, year, cpuOptions, ramOptions, storageOptions, gpuOptions, screenOptions, colorOptions`;

function modelDetails(row: ModelRow) {
  const parse = (value: string): string[] => parseManualSKUOptions(value);
  return {
    id: row.id, source: row.source, productType: row.productType === "游戏本" ? "笔记本电脑" : row.productType,
    brand: /^(redmi|红米)$/i.test(row.brand) ? "小米" : row.brand, model: row.model, year: row.year,
    cpuOptions: parse(row.cpuOptions), ramOptions: parse(row.ramOptions), storageOptions: parse(row.storageOptions),
    gpuOptions: parse(row.gpuOptions), screenOptions: parse(row.screenOptions), colorOptions: parse(row.colorOptions),
  };
}

export function manualModel(id: string) {
  return modelDetails(db.prepare<[string], ModelRow>(`SELECT 'manual' AS source, ${columns} FROM manual_skus WHERE id = ?`).get(id)!);
}

export function purchaseCatalog() {
  return db.transaction(() => {
    const suppliers = db.prepare<[], { id: string; name: string }>(`
      SELECT id, supplierName AS name FROM suppliers WHERE deleted = 0 AND status = 'active'
      ORDER BY name COLLATE NOCASE, id`).all();
    const buyers = db.prepare<[], { id: string; name: string; username: string }>(`
      SELECT id, COALESCE(NULLIF(realName,''), username) AS name, username FROM users
      WHERE status = 'active' ORDER BY name COLLATE NOCASE, username`).all();
    const warehouses = activeWarehouses(db).map(({ id, name, isDefault }) => ({ id, name, isDefault: !!isDefault }));
    const models = db.prepare<[], ModelRow>(`
      SELECT 'builtin' AS source, ${columns} FROM skus WHERE deleted = 0
      UNION ALL
      SELECT 'manual' AS source, ${columns} FROM manual_skus WHERE deleted = 0 AND isActive = 1
      ORDER BY brand COLLATE NOCASE, model COLLATE NOCASE, year DESC, id`).all().map(modelDetails);
    return { suppliers, buyers, warehouses, models };
  })();
}

export type PurchaseCatalog = ReturnType<typeof purchaseCatalog>;
