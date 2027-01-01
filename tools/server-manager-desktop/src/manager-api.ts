import { invoke as nativeInvoke, isTauri } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { SourceInspection } from "./source-handoff";

export const isDesktop = isTauri();
const previewQuery = new URLSearchParams(window.location.search);
export const previewHandoff = !isDesktop && previewQuery.get("preview") === "handoff";
const sampleSource: SourceInspection = {
  sourceRoot: "D:\\SUGRID\\sugrid-inventory-workspace",
  databasePath: "D:\\SUGRID\\sugrid-inventory-workspace\\data\\inventory.db",
  sourcePort: 3118,
  servicePort: 3000,
  schemaVersion: 45,
  userCount: 8,
  inventoryCount: 1264,
  purchaseCount: 117,
  fingerprint: "preview",
  canResume: previewHandoff && previewQuery.get("resume") === "1",
};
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
  managerVersion: "0.3.1",
  serviceHostVersion: "0.3.1",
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
    case "integrated_github_status":
      result = { connected: false, login: null };
      break;
    case "integrated_github_connect":
    case "integrated_github_disconnect":
      throw new Error("请在 Windows 桌面管理器中配置 GitHub 连接。浏览器预览不保存访问令牌。");
    case "integrated_github_open_token_settings":
      window.open("https://github.com/settings/personal-access-tokens/new", "_blank", "noopener,noreferrer");
      return undefined as T;
    case "integrated_dashboard":
      result = previewHandoff
        ? {
            ...previewDashboard,
            inventoryVersion: null,
            serviceState: "stopped",
            servicePid: null,
            healthy: false,
            databaseExists: false,
            databaseSchemaVersion: null,
            databaseIntegrity: "missing",
            operationHistory: [],
            backups: [],
            statusMessage: "请选择库存安装包，可接管命令行版或全新安装。",
          }
        : previewDashboard;
      break;
    case "integrated_updater_status":
      result = {
        ...(previewHandoff
          ? { operationId: null, operationKind: null, inventoryVersion: null, state: null, stage: null, error: null }
          : { ...previewOperation, operationKind: previewOperation.kind }),
        available: true,
        canManage: true,
        updaterProtocol: 2,
        databaseExists: !previewHandoff,
        databaseSchemaVersion: previewHandoff ? null : 45,
        backupName: null,
        operationHistoryError: null,
      };
      break;
    case "integrated_cached_inventory":
    case "integrated_prefetch_inventory":
      result = previewHandoff
        ? { state: "cached", version: "0.3.0", message: "示例缓存可用于预览接管流程。" }
        : { state: "empty", version: null, message: "示例环境尚未缓存发布包。" };
      break;
    case "integrated_inspect_source":
      if (!previewHandoff) throw new Error("请在桌面管理器中检查项目目录。");
      result = sampleSource;
      break;
    case "integrated_check_inventory_update":
      result = {
        currentVersion: previewHandoff ? null : "新版候选",
        latestVersion: previewHandoff ? "0.3.0" : "新版候选",
        updateAvailable: previewHandoff,
        message: "安装已发布版本时，后台会校验签名、迁移数据副本并检查服务健康。",
      };
      break;
    case "integrated_check_update":
      result = {
        currentVersion: "0.3.1",
        latestVersion: null,
        updateAvailable: false,
        installerAvailable: false,
        message: "当前展示管理器 0.3.1 的示例数据。",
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

export async function chooseSourceRoot() {
  if (previewHandoff) return sampleSource.sourceRoot;
  if (!isDesktop) throw new Error("请在桌面管理器中选择项目目录。");
  return open({ multiple: false, directory: true, title: "选择升级后的命令行项目目录" });
}

export async function chooseExport(name: string) {
  if (!isDesktop) throw new Error("请在桌面管理器中导出备份。");
  return save({ defaultPath: name, filters: [{ name: "SQLite 数据库备份", extensions: ["db"] }] });
}
