import db from "@/lib/db";
import { searchStock } from "@/modules/inventory/candidates";
import { activeChannels } from "./channels";
import { recentSales, warehouses } from "./records";
import type { SaleDesk } from "./types";

export function saleDesk(params: URLSearchParams): SaleDesk {
  const lookup = params.get("lookup") === "1";
  return db.transaction(() => ({
    ...searchStock(params, "sale"), channels: lookup ? [] : activeChannels(), records: lookup ? [] : recentSales(),
    warehouses: lookup ? [] : warehouses(true),
  }))();
}
