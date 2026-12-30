import { invoke as nativeInvoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";

export const isDesktop = isTauri();
const previewTime = Math.floor(Date.now() / 1000);
const previewOperation = {
  operationId: "preview-maintenance",
  kind: "inventory_update",
  stage: "complete",
  state: "succeeded",
  error: null,
  inventoryVersion: "新版候选",
  startedAt: previewTime - 3600,
  finishedAt: previewTime - 3512,
};

const previewDashboard = {
  managerVersion: "0.3.0-dev.1",
  serviceHostVersion: "0.3.0-dev.1",
  inventoryVersion: "新版候选",
  updaterAvailable: true,
  canManage: true,
  serviceInstalled: true,
  serviceName: "SUGRIDInventory",
  serviceState: "running",
  servicePid: 4280,
  healthy: true,
  serviceUrl: "http://127.0.0.1:3000",
  port: 3000,
  databasePath: "%ProgramData%\\SUGRID\\Inventory\\data\\inventory.db",
  databaseExists: true,
  databaseSchemaVersion: 45,
  databaseIntegrity: "unchecked",
  operationHistory: [previewOperation],
  operationHistoryError: null,
  backupSchedule: {
    time: "02:00",
    timeZone: "Asia/Shanghai",
    nextRunAt: previewTime + 3600 * 10,
    lastRunAt: previewTime - 3600 * 14,
  },
  backupDirectory: "%ProgramData%\\SUGRID\\Inventory\\backups",
  backups: [
    {
      name: "inventory.before-update-1798521704888.db",
      size: 1843200,
      modifiedAt: previewTime - 3600,
      verified: true,
      canExport: true,
    },
    {
      name: "inventory.auto-20261229.db",
      size: 1843200,
      modifiedAt: previewTime - 3600 * 14,
      verified: true,
      canExport: true,
    },
    {
      name: "inventory.manual-1798435304888.db",
      size: 1802240,
      modifiedAt: previewTime - 86400,
      verified: true,
      canExport: true,
    },
  ],
  statusMessage: "库存服务运行正常，数据库连接检查通过。",
};

export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (isDesktop) return nativeInvoke<T>(command, args);
  let result: unknown;
  switch (command) {
    case "integrated_dashboard":
      result = previewDashboard;
      break;
    case "integrated_updater_status":
      result = {
        ...previewOperation,
        operationKind: previewOperation.kind,
        available: true,
        canManage: true,
        updaterProtocol: 2,
        databaseExists: true,
        databaseSchemaVersion: 45,
        backupName: null,
        operationHistoryError: null,
      };
      break;
    case "integrated_cached_inventory":
    case "integrated_prefetch_inventory":
      result = { state: "empty", version: null, message: "示例环境尚未缓存发布包。" };
      break;
    case "integrated_check_inventory_update":
      result = {
        currentVersion: "新版候选",
        latestVersion: "新版候选",
        updateAvailable: false,
        message: "安装已发布版本时，后台会校验签名、迁移数据副本并检查服务健康。",
      };
      break;
    case "integrated_check_update":
      result = {
        currentVersion: "0.3.0-dev.1",
        latestVersion: null,
        updateAvailable: false,
        installerAvailable: false,
        message: "当前展示新版管理器的开发版本。",
      };
      break;
    default:
      throw new Error("请在桌面管理器中执行此项操作。当前窗口为界面预览。");
  }
  return result as T;
}

export async function choosePackage() {
  if (!isDesktop) throw new Error("请在桌面管理器中选择库存签名包。");
  return open({
    multiple: false,
    directory: false,
    filters: [{ name: "SUGRID 库存签名包", extensions: ["zip"] }],
  });
}

export async function chooseExport(name: string) {
  if (!isDesktop) throw new Error("请在桌面管理器中导出备份。");
  return save({ defaultPath: name, filters: [{ name: "SQLite 数据库备份", extensions: ["db"] }] });
}
