import Database from "better-sqlite3";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { productBrand } from "./product.ts";

let connection: Database.Database | undefined;
let activationFile = process.env.SUGRID_SOURCE_ACTIVATION;

// Building routes must never open, create or upgrade a business database.
export function getDatabase(options?: { healthCheck: true }) {
  // A first source upgrade can bind the original port before reconciliation finishes.
  // Only the health probe can touch this copy until the installer commits the switch.
  if (activationFile && !options?.healthCheck) {
    if (!existsSync(/* turbopackIgnore: true */ activationFile)) throw new Error("正在核对升级数据，请稍后重试");
    activationFile = undefined;
  }
  if (connection?.open) return connection;
  // Operator-owned data is external to the Next.js deployment bundle.
  const file = realpathSync(/* turbopackIgnore: true */ process.env.INVENTORY_DB_PATH || path.resolve("data", "inventory.db"));
  const qa = process.env.INVENTORY_TEST_MODE === "1";
  if (qa !== /-qa\.db$/i.test(file)) throw new Error("数据库与运行环境不匹配，测试库须使用 -qa.db 后缀");

  const db = new Database(file, { fileMustExist: true, timeout: 5000 });
  try {
    const version = db.prepare("SELECT MAX(version) FROM schema_migrations").pluck().get();
    if (version !== 45) throw new Error("需要版本 45 的库存数据库，请先核对迁移结果");
    db.pragma("foreign_keys = ON");
    db.pragma("journal_mode = WAL");
    // Apply the same brand rules before filtering and pagination as on labels.
    db.function("product_brand", { deterministic: true }, productBrand);
    connection = db;
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

const database = {
  get inTransaction() { return getDatabase().inTransaction; },
  get prepare(): Database.Database["prepare"] {
    const db = getDatabase();
    return db.prepare.bind(db);
  },
  get transaction(): Database.Database["transaction"] {
    const db = getDatabase();
    return db.transaction.bind(db);
  },
};

export default database;
