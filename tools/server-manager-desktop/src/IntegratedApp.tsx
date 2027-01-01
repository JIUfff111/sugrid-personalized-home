import { useCallback, useEffect, useRef, useState } from "react";
import { InventoryUpdates, type InventoryCache } from "./InventoryUpdates";
import { GitHubConnection, type GitHubConnectionApi, type GitHubConnectionStatus } from "./GitHubConnection";
import {
  databaseIntegrityLabel,
  databaseCheckPassed,
  serviceHeadline,
  maintenanceResult,
  databaseRevision,
  formatBeijingDate,
  formatDateInTimeZone,
  operationKindLabel,
  operationStageLabel,
  operationStateLabel,
  pausesUpdaterPolling,
  serviceHealthLabel,
  serviceStateLabel,
  timeZoneLabel,
} from "./manager-display";
import { Badge, Button, useConfirmation } from "./DesktopUI";
import { chooseExport, invoke, isDesktop, previewHandoff } from "./manager-api";
import {
  Activity,
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  Database,
  ExternalLink,
  FileClock,
  HardDrive,
  LayoutDashboard,
  LoaderCircle,
  Play,
  RefreshCw,
  ScrollText,
  Server,
  Settings,
  ShieldCheck,
  Square,
} from "lucide-react";
import "./integrated.css";

type PageKey = "overview" | "service" | "database" | "updates" | "logs" | "settings";
type IconComponent = typeof LayoutDashboard;

interface BackupSummary {
  name: string;
  size: number;
  modifiedAt: number;
  verified: boolean;
  canExport: boolean;
}

interface OperationSummary {
  operationId: string | null;
  kind: string;
  stage: string;
  state: string;
  error: string | null;
  inventoryVersion: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

interface BackupScheduleSummary {
  time: string;
  timeZone: string;
  nextRunAt: number | null;
  lastRunAt: number | null;
}

interface DatabaseCheck {
  integrity: string;
  foreignKeyViolations: number;
  checkedAt: number;
}

interface Dashboard {
  managerVersion: string;
  serviceHostVersion: string | null;
  inventoryVersion: string | null;
  updaterAvailable: boolean;
  updaterError: string | null;
  canManage: boolean;
  serviceInstalled: boolean;
  serviceName: string;
  serviceState: string;
  servicePid: number | null;
  healthy: boolean;
  serviceUrl: string;
  port: number;
  databasePath: string;
  databaseExists: boolean;
  databaseSchemaVersion: number | null;
  databaseIntegrity: string;
  operationHistory: OperationSummary[];
  operationHistoryError: string | null;
  backupSchedule: BackupScheduleSummary | null;
  backupDirectory: string;
  backups: BackupSummary[];
  statusMessage: string;
}

interface UpdateInfo {
  currentVersion: string;
  latestVersion: string | null;
  releaseUrl: string | null;
  releaseNotes: string | null;
  installerAvailable: boolean;
  updateAvailable: boolean;
  message: string;
}

interface MaintenanceReceipt {
  operationId: string | null;
}

const githubApi: GitHubConnectionApi = {
  status: () => invoke<GitHubConnectionStatus>("integrated_github_status"),
  connect: (token) => invoke<GitHubConnectionStatus>("integrated_github_connect", { token }),
  disconnect: () => invoke<GitHubConnectionStatus>("integrated_github_disconnect"),
  openTokenSettings: () => invoke<void>("integrated_github_open_token_settings"),
};

const NAV: Array<{ key: PageKey; title: string; icon: IconComponent }> = [
  { key: "overview", title: "概览", icon: LayoutDashboard },
  { key: "service", title: "库存服务", icon: Server },
  { key: "database", title: "数据库与备份", icon: Database },
  { key: "updates", title: "版本更新", icon: ArrowDownToLine },
  { key: "logs", title: "服务诊断", icon: ScrollText },
  { key: "settings", title: "服务器配置", icon: Settings },
];

const TITLES: Record<PageKey, string> = {
  overview: "服务概览",
  service: "库存服务",
  database: "数据库与备份",
  updates: "版本更新",
  logs: "服务诊断",
  settings: "服务器配置",
};

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorText(error: unknown) {
  return typeof error === "string"
    ? error
    : error instanceof Error
      ? error.message
      : "操作失败，请查看本机服务日志。";
}

export function IntegratedApp() {
  const confirm = useConfirmation();
  const [page, selectPage] = useState<PageKey>(previewHandoff ? "updates" : "overview");
  function setPage(next: PageKey) {
    selectPage(next);
    window.scrollTo(0, 0);
  }
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [githubConnection, setGithubConnection] = useState<GitHubConnectionStatus | null>(null);
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubRevision, setGithubRevision] = useState(0);
  const githubRequestId = useRef(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [check, setCheck] = useState<(DatabaseCheck & { revision: string }) | null>(null);
  const [connectionError, setConnectionError] = useState("");
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const revision = databaseRevision(dashboard?.operationHistory ?? []);
  const databaseCheck = check && check.revision === revision && dashboard?.databaseExists ? check : null;
  const integrity =
    databaseCheck && !databaseCheckPassed(databaseCheck)
      ? "failed"
      : (databaseCheck?.integrity ?? dashboard?.databaseIntegrity);
  const verifiedBackup = dashboard?.backups.find((backup) => backup.verified);
  const receipt = maintenanceResult(dashboard?.operationHistory ?? [], receiptId);
  const stableService = dashboard?.serviceState === "running" || dashboard?.serviceState === "stopped";
  const lastOperation = dashboard?.operationHistory.at(-1);
  const canStart = dashboard?.serviceState === "stopped" && dashboard.databaseExists && dashboard.canManage;
  const dataDir = dashboard?.databasePath.replace(/[\\/]data[\\/]inventory\.db$/i, "");
  const [inventoryCache, setInventoryCache] = useState<InventoryCache>({
    state: "idle",
    version: null,
    message: "正在读取本机缓存状态。",
  });
  const [prefetchBusy, setPrefetchBusy] = useState(false);
  const cacheReadOnLaunch = useRef(false);
  const prefetchOnLaunch = useRef(false);
  const cacheRequestId = useRef(0);
  const pollingPaused = useRef(false);
  const sourceRead = useRef<number | null>(null);
  const latestRequest = useRef(0);
  const pendingRefresh = useRef<number | null>(null);
  const ongoing = dashboard?.operationHistory.at(-1)?.state === "running";
  const maintenanceAccess = Boolean(
    dashboard?.canManage && dashboard.updaterAvailable && !dashboard.operationHistoryError,
  );
  const maintenanceAvailable = maintenanceAccess && !ongoing && !receipt?.pending;

  const acceptGithubConnection = useCallback((next: GitHubConnectionStatus) => {
    githubRequestId.current++;
    setGithubConnection(next);
    setGithubRevision((revision) => revision + 1);
    setUpdate(null);
    setError((current) => current.includes("GitHub") ? "" : current);
  }, []);

  useEffect(() => {
    let mounted = true;
    const requestId = githubRequestId.current;
    void githubApi.status().then((next) => {
      if (mounted && requestId === githubRequestId.current) acceptGithubConnection(next);
    }).catch((reason) => {
      if (mounted && requestId === githubRequestId.current) setError(errorText(reason));
    });
    return () => { mounted = false; };
  }, [acceptGithubConnection]);

  const refresh = useCallback(async (quiet = false) => {
    if (pollingPaused.current || sourceRead.current !== null || (quiet && pendingRefresh.current !== null)) return;
    const request = ++latestRequest.current;
    pendingRefresh.current = request;
    if (!quiet) setBusy("refresh");
    try {
      const next = await invoke<Dashboard>("integrated_dashboard");
      if (pollingPaused.current || request !== latestRequest.current) return;
      setDashboard(next);
      setConnectionError("");
    } catch (reason) {
      if (request !== latestRequest.current || pollingPaused.current) return;
      setDashboard(null);
      setConnectionError(errorText(reason));
    } finally {
      if (pendingRefresh.current === request) pendingRefresh.current = null;
      if (!quiet) setBusy((current) => (current === "refresh" ? "" : current));
    }
  }, []);

  // A large source inspection can hold the updater pipe longer than a status request allows.
  const pauseDashboard = useCallback(() => {
    const id = ++latestRequest.current;
    sourceRead.current = id;
    pendingRefresh.current = null;
    return () => {
      if (sourceRead.current !== id) return;
      sourceRead.current = null;
      void refresh(true);
    };
  }, [refresh]);

  useEffect(() => {
    void refresh(true);
    const timer = window.setInterval(() => void refresh(true), ongoing || receipt?.pending ? 1500 : 5000);
    return () => window.clearInterval(timer);
  }, [refresh, ongoing, receipt?.pending]);

  const prefetchInventory = useCallback(async () => {
    const requestId = ++cacheRequestId.current;
    setPrefetchBusy(true);
    setInventoryCache((previous) => ({
      state: "checking",
      version: previous.version,
      message: "正在查找并下载最新正式库存包，当前库存服务不会中断。",
    }));
    try {
      const result = await invoke<InventoryCache>("integrated_prefetch_inventory");
      if (requestId === cacheRequestId.current) setInventoryCache(result);
    } catch (reason) {
      if (requestId === cacheRequestId.current)
        setInventoryCache({ state: "failed", version: null, message: errorText(reason) });
    } finally {
      if (requestId === cacheRequestId.current) setPrefetchBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!dashboard) return;
    if (
      dashboard.updaterAvailable &&
      !dashboard.databaseExists &&
      !dashboard.inventoryVersion &&
      !dashboard.serviceName.endsWith("QA") &&
      githubConnection?.connected &&
      !prefetchOnLaunch.current
    ) {
      prefetchOnLaunch.current = true;
      cacheReadOnLaunch.current = true;
      void prefetchInventory();
    } else if (!cacheReadOnLaunch.current) {
      cacheReadOnLaunch.current = true;
      const requestId = ++cacheRequestId.current;
      void invoke<InventoryCache>("integrated_cached_inventory")
        .then((result) => {
          if (requestId === cacheRequestId.current) setInventoryCache(result);
        })
        .catch((reason) => {
          if (requestId === cacheRequestId.current)
            setInventoryCache({ state: "failed", version: null, message: errorText(reason) });
        });
    }
  }, [dashboard, prefetchInventory, githubConnection?.connected]);

  async function runAction(label: "start" | "stop", action: () => Promise<Dashboard>) {
    latestRequest.current++;
    pollingPaused.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    setReceiptId(null);
    try {
      const next = await action();
      setDashboard(next);
      if (label === "start" && !next.healthy) {
        setError("启动请求已发出，库存服务尚未通过健康检查。请查看服务诊断。");
      } else if (label === "stop" && next.serviceState !== "stopped") {
        setError("停止请求已发出，正在等待 Windows 确认。");
      } else {
        setNotice(label === "start" ? "库存服务已启动并通过健康检查。" : "库存服务已停止。");
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      pollingPaused.current = false;
      setBusy("");
      void refresh(true);
    }
  }

  async function controlService() {
    if (!stableService || !maintenanceAvailable || busy) return;
    const running = dashboard?.serviceState === "running";
    if (
      running &&
      !(await confirm({
        title: "停止库存服务？",
        description: "正在使用系统的同事将暂时无法访问。启动服务后可继续使用。",
        confirmLabel: "停止服务",
        danger: true,
      }))
    )
      return;
    await runAction(running ? "stop" : "start", () =>
      invoke<Dashboard>(running ? "integrated_stop_service" : "integrated_start_service"),
    );
  }

  async function queueMaintenance(
    label: "backup" | "restore" | "inventory-update",
    action: () => Promise<MaintenanceReceipt>,
  ) {
    if (!maintenanceAvailable || busy) return;
    setReceiptId(null);
    setBusy(label);
    setError("");
    setNotice("");
    try {
      const result = await action();
      if (!result.operationId) throw new Error("未收到任务编号，请刷新并核对维护记录。");
      setReceiptId(result.operationId);
      if (label !== "inventory-update") setPage("database");
      latestRequest.current++;
      pendingRefresh.current = null;
      void refresh(true);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy("");
    }
  }

  async function createBackup() {
    await queueMaintenance("backup", () => invoke<MaintenanceReceipt>("integrated_create_backup"));
  }

  async function checkUpdate() {
    if (!githubConnection?.connected || githubBusy) return;
    const requestId = githubRequestId.current;
    setBusy("update-check");
    setError("");
    try {
      const result = await invoke<UpdateInfo>("integrated_check_update");
      if (requestId === githubRequestId.current) setUpdate(result);
    } catch (reason) {
      if (requestId === githubRequestId.current) {
        setError(errorText(reason));
        setUpdate(null);
      }
    } finally {
      setBusy("");
    }
  }

  async function installUpdate() {
    if (!update?.latestVersion || ongoing || receipt?.pending) return;
    const confirmed = await confirm({
      title: `更新管理器至 ${update.latestVersion}？`,
      description: "下载完成后将打开 Windows 安装程序，由管理员确认安装。",
      confirmLabel: "下载安装包",
    });
    if (!confirmed) return;
    setBusy("update-install");
    setError("");
    try {
      await invoke("integrated_install_update", { version: update.latestVersion });
      setNotice("管理器安装程序已打开，请在 Windows 安装窗口继续。");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy("");
    }
  }

  async function restoreBackup(backup: BackupSummary) {
    const confirmed = await confirm({
      title: "恢复这份数据库备份？",
      description: `文件 ${backup.name}\n北京时间 ${formatBeijingDate(backup.modifiedAt)}\n恢复后，系统将回到该时点的数据。后台会先备份当前数据库，并在独立副本中完成版本迁移，期间服务暂时停止。`,
      confirmLabel: "恢复备份",
      danger: true,
    });
    if (!confirmed) return;
    await queueMaintenance("restore", () =>
      invoke<MaintenanceReceipt>("integrated_restore_backup", { name: backup.name }),
    );
  }

  async function exportBackup(backup: BackupSummary) {
    if (!backup.verified || !dashboard?.canManage) return;
    try {
      const destination = await chooseExport(backup.name);
      if (!destination) return;
      pollingPaused.current = true;
      setBusy("backup-export");
      setError("");
      setNotice("");
      await invoke("integrated_export_backup", { name: backup.name, destination });
      setNotice("备份已导出，并通过完整性、外键和 SHA-256 校验。");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      pollingPaused.current = false;
      setBusy("");
      void refresh(true);
    }
  }

  async function checkDatabase() {
    if (!maintenanceAvailable || busy) return;
    setReceiptId(null);
    setCheck(null);
    pollingPaused.current = true;
    setBusy("database-check");
    setError("");
    setNotice("");
    try {
      const result = await invoke<DatabaseCheck>("integrated_check_database");
      setCheck({ ...result, revision });
      if (databaseCheckPassed(result)) {
        setNotice("数据库完整性与外键检查均已通过。");
      } else {
        setError(
          `${databaseIntegrityLabel(result.integrity)}，发现 ${result.foreignKeyViolations} 条外键问题。`,
        );
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      pollingPaused.current = false;
      setBusy("");
      void refresh(true);
    }
  }

  async function openInventory() {
    setBusy("open-inventory");
    setError("");
    try {
      await invoke("integrated_open_inventory");
      setNotice("库存系统已在独立窗口打开。");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy("");
    }
  }

  function renderOverview() {
    return (
      <div className="integrated-stack">
        <section
          className={`integrated-service-banner ${dashboard?.healthy ? "is-healthy" : "is-warning"}`}
          aria-label="库存服务状态"
        >
          <div className="integrated-banner-copy">
            <span className="banner-service-state">
              <span className={`integrated-health-dot ${dashboard?.healthy ? "is-good" : ""}`} />
              {serviceStateLabel(dashboard?.serviceState)}
            </span>
            <h2>
              {serviceHeadline(
                dashboard?.serviceState,
                Boolean(dashboard?.healthy),
                Boolean(connectionError),
              )}
            </h2>
            <p>
              {connectionError
                ? "正在自动重试，也可以手动刷新。"
                : (dashboard?.statusMessage ?? "正在读取 Windows 服务和数据库状态…")}
            </p>
            <div className="integrated-banner-actions">
              {dashboard?.healthy ? (
                <Button
                  appearance="primary"
                  icon={<ExternalLink size={16} />}
                  onClick={() => void openInventory()}
                  disabled={Boolean(busy) || ongoing}
                >
                  打开库存系统
                </Button>
              ) : canStart ? (
                <Button
                  appearance="primary"
                  icon={<Play size={15} />}
                  onClick={() => void controlService()}
                  disabled={!maintenanceAvailable || Boolean(busy)}
                >
                  启动服务
                </Button>
              ) : dashboard?.updaterAvailable && dashboard.canManage && !dashboard.databaseExists ? (
                <Button onClick={() => setPage("updates")}>查看安装选项</Button>
              ) : (
                <Button icon={<Activity size={16} />} onClick={() => setPage("logs")}>
                  查看诊断
                </Button>
              )}
              <span className="banner-address">{dashboard?.serviceUrl}</span>
            </div>
          </div>
          <div className="service-visual" aria-hidden="true">
            <div className="service-orbit" />
            <Server size={48} strokeWidth={1} />
            <span>{dashboard?.healthy ? <CheckCircle2 size={18} /> : <Activity size={18} />}</span>
          </div>
        </section>
        {lastOperation &&
          (lastOperation.state === "failed" || lastOperation.state === "recovered") &&
          lastOperation.operationId !== receiptId && (
            <div className="integrated-alert latest-outcome" role="status">
              <AlertCircle size={16} />
              <span>{maintenanceResult([lastOperation], lastOperation.operationId)?.message}</span>
              <Button appearance="subtle" size="small" onClick={() => setPage("updates")}>
                查看详情
              </Button>
            </div>
          )}
        <section className="integrated-metrics">
          <Metric
            icon={Server}
            label="库存系统版本"
            value={dashboard?.inventoryVersion ?? "版本待确认"}
            detail={`服务宿主 ${dashboard?.serviceHostVersion ?? "待确认"}`}
          />
          <Metric
            icon={Database}
            label="数据库版本"
            value={
              dashboard?.databaseSchemaVersion == null ? "待确认" : `V${dashboard.databaseSchemaVersion}`
            }
            detail={dashboard ? databaseIntegrityLabel(integrity) : "正在读取数据库"}
          />
          <Metric
            icon={HardDrive}
            label="已验证备份"
            value={
              dashboard ? `${dashboard.backups.filter((backup) => backup.verified).length} 份` : "读取中"
            }
            detail={
              verifiedBackup ? `最近 ${formatBeijingDate(verifiedBackup.modifiedAt)}` : "暂无可恢复备份"
            }
          />
        </section>
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>常用操作</h2>
            </div>
          </div>
          <div className="integrated-action-grid">
            {dashboard?.canManage ? (
              <ActionTile
                icon={HardDrive}
                title="创建数据库备份"
                detail="备份当前数据并核验完整性"
                onClick={() => void createBackup()}
                disabled={!dashboard.databaseExists || !maintenanceAvailable || Boolean(busy)}
              />
            ) : null}
            <ActionTile
              icon={ShieldCheck}
              title="检查数据库"
              detail="核对完整性与业务关联"
              onClick={() => {
                setPage("database");
                void checkDatabase();
              }}
              disabled={!dashboard?.databaseExists || !maintenanceAvailable || Boolean(busy)}
            />
            <ActionTile
              icon={ArrowDownToLine}
              title={
                dashboard?.databaseExists || dashboard?.inventoryVersion ? "检查库存版本" : "安装库存系统"
              }
              detail="查看正式版本与离线包"
              onClick={() => setPage("updates")}
              disabled={Boolean(busy)}
            />
            <ActionTile
              icon={Activity}
              title="服务诊断"
              detail="核对进程、端口和访问状态"
              onClick={() => setPage("logs")}
              disabled={Boolean(busy)}
            />
          </div>
        </section>
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>最近数据库备份</h2>
              <span>
                {dashboard?.backupSchedule
                  ? `自动备份 ${dashboard.backupSchedule.time} · ${timeZoneLabel(dashboard.backupSchedule.timeZone)}`
                  : "恢复前会保存当前数据库"}
              </span>
            </div>
            <Button appearance="subtle" onClick={() => setPage("database")}>
              管理备份
            </Button>
          </div>
          <BackupTable
            backups={(dashboard?.backups ?? []).slice(0, 3)}
            onRestore={(backup) => void restoreBackup(backup)}
            busy={Boolean(busy)}
            canRestore={maintenanceAvailable}
          />
        </section>
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>最近维护</h2>
            </div>
            <Button appearance="subtle" onClick={() => setPage("database")}>
              查看记录
            </Button>
          </div>
          <OperationTable history={(dashboard?.operationHistory ?? []).slice(-3)} />
        </section>
      </div>
    );
  }

  function renderService() {
    const running = dashboard?.serviceState === "running";
    return (
      <div className="integrated-stack">
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>库存业务服务</h2>
              <span>Windows 服务随系统开机运行</span>
            </div>
            <Badge
              appearance="tint"
              className={dashboard?.healthy ? "integrated-badge-good" : "integrated-badge-muted"}
            >
              {dashboard?.healthy ? "业务健康" : serviceStateLabel(dashboard?.serviceState)}
            </Badge>
          </div>
          <dl className="integrated-details">
            <div>
              <dt>服务名称</dt>
              <dd>{dashboard?.serviceName ?? "读取中"}</dd>
            </div>
            <div>
              <dt>运行状态</dt>
              <dd>{serviceStateLabel(dashboard?.serviceState)}</dd>
            </div>
            <div>
              <dt>进程 PID</dt>
              <dd>{dashboard?.servicePid ?? "—"}</dd>
            </div>
            <div>
              <dt>服务端口</dt>
              <dd>{dashboard?.port ?? "—"}</dd>
            </div>
            <div>
              <dt>库存版本</dt>
              <dd>{dashboard?.inventoryVersion ?? "版本待核验"}</dd>
            </div>
            <div>
              <dt>服务宿主版本</dt>
              <dd>{dashboard?.serviceHostVersion ?? "待核验"}</dd>
            </div>
            <div>
              <dt>管理器版本</dt>
              <dd>{dashboard?.managerVersion ?? "待核验"}</dd>
            </div>
            <div>
              <dt>业务健康接口</dt>
              <dd>{serviceHealthLabel(dashboard?.serviceState, dashboard?.healthy)}</dd>
            </div>
            <div>
              <dt>数据库完整性</dt>
              <dd>{databaseIntegrityLabel(integrity)}</dd>
            </div>
          </dl>
          <div className="integrated-control-bar">
            {dashboard?.canManage ? (
              <Button
                appearance="primary"
                icon={running ? <Square size={15} /> : <Play size={15} />}
                onClick={() => void controlService()}
                disabled={
                  !stableService ||
                  !dashboard.serviceInstalled ||
                  !maintenanceAvailable ||
                  Boolean(busy) ||
                  (!running && !canStart)
                }
              >
                {running ? "停止服务" : "启动服务"}
              </Button>
            ) : null}
            <Button
              appearance="secondary"
              icon={<ExternalLink size={15} />}
              onClick={() => void openInventory()}
              disabled={!dashboard?.healthy || Boolean(busy)}
            >
              打开库存系统
            </Button>
            <Button
              appearance="secondary"
              icon={<RefreshCw size={15} />}
              onClick={() => void refresh()}
              disabled={Boolean(busy)}
            >
              检查状态
            </Button>
          </div>
        </section>
        <Notice icon={ShieldCheck}>
          服务只管理本项目的库存进程。维护操作由指定维护账号或管理员通过更新服务执行。
        </Notice>
      </div>
    );
  }
  function renderDatabase() {
    const canManage = Boolean(dashboard?.canManage);
    return (
      <div className="integrated-stack">
        <section className="integrated-db-summary">
          <div className="integrated-db-icon">
            <Database size={22} />
          </div>
          <div>
            <span>当前数据库</span>
            <strong>{dashboard?.databasePath ?? "读取中"}</strong>
            <small>
              {databaseCheck
                ? `${databaseIntegrityLabel(databaseCheck.integrity)} · 外键问题 ${databaseCheck.foreignKeyViolations} 条 · ${formatBeijingDate(databaseCheck.checkedAt)}`
                : dashboard
                  ? databaseIntegrityLabel(integrity)
                  : "正在读取完整性"}{" "}
              · 数据版本 {dashboard?.databaseSchemaVersion ?? "待确认"}
            </small>
          </div>
          {canManage ? (
            <Button
              appearance="primary"
              icon={<HardDrive size={16} />}
              onClick={() => void createBackup()}
              disabled={!dashboard?.databaseExists || !maintenanceAvailable || Boolean(busy)}
            >
              创建备份
            </Button>
          ) : null}
        </section>
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>数据库健康检查</h2>
              <span>只读执行 SQLite 完整性与外键检查，不修改数据库内容</span>
            </div>
            <Button
              appearance="secondary"
              icon={
                busy === "database-check" ? (
                  <LoaderCircle className="spin" size={15} />
                ) : (
                  <ShieldCheck size={15} />
                )
              }
              onClick={() => void checkDatabase()}
              disabled={Boolean(busy) || !dashboard?.databaseExists || !maintenanceAvailable}
            >
              立即检查
            </Button>
          </div>
          <div className="integrated-check-result" role="status">
            <div>
              <span>SQLite 完整性</span>
              <strong>
                {databaseCheck ? databaseIntegrityLabel(databaseCheck.integrity) : "尚未执行检查"}
              </strong>
            </div>
            <div>
              <span>外键约束</span>
              <strong>
                {databaseCheck
                  ? databaseCheck.foreignKeyViolations === 0
                    ? "未发现问题"
                    : `${databaseCheck.foreignKeyViolations} 条问题`
                  : "尚未执行检查"}
              </strong>
            </div>
            <div>
              <span>最近检查</span>
              <strong>{databaseCheck ? formatBeijingDate(databaseCheck.checkedAt) : "—"}</strong>
            </div>
          </div>
        </section>
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>自动备份计划</h2>
              <span>服务重启后会补做当日缺失备份</span>
            </div>
            <Badge appearance="tint" className="integrated-badge-muted">
              每日
            </Badge>
          </div>
          <div className="integrated-check-result">
            <div>
              <span>计划时间</span>
              <strong>
                {dashboard?.backupSchedule
                  ? `${dashboard.backupSchedule.time} · ${timeZoneLabel(dashboard.backupSchedule.timeZone)}`
                  : "更新服务不可用"}
              </strong>
            </div>
            <div>
              <span>下次执行</span>
              <strong>
                {dashboard?.backupSchedule?.nextRunAt
                  ? formatDateInTimeZone(
                      dashboard.backupSchedule.nextRunAt,
                      dashboard.backupSchedule.timeZone,
                    )
                  : "—"}
              </strong>
            </div>
            <div>
              <span>最近记录的自动备份</span>
              <strong>
                {dashboard?.backupSchedule?.lastRunAt
                  ? formatDateInTimeZone(
                      dashboard.backupSchedule.lastRunAt,
                      dashboard.backupSchedule.timeZone,
                    )
                  : "暂无自动备份记录"}
              </strong>
            </div>
          </div>
        </section>
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>可恢复备份</h2>
              <span>恢复前再次备份当前数据库，并验证完整性</span>
            </div>
            <Button
              appearance="secondary"
              icon={<RefreshCw size={15} />}
              onClick={() => void refresh()}
              disabled={Boolean(busy)}
            >
              刷新
            </Button>
          </div>
          <BackupTable
            backups={dashboard?.backups ?? []}
            onRestore={(backup) => void restoreBackup(backup)}
            onExport={(backup) => void exportBackup(backup)}
            busy={Boolean(busy)}
            canRestore={maintenanceAvailable}
            canExport={canManage && maintenanceAvailable}
          />
        </section>
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>最近维护记录</h2>
              <span>最近 50 条记录，含中断与回退结果</span>
            </div>
          </div>
          <OperationTable history={dashboard?.operationHistory ?? []} />
        </section>
        <Notice icon={ShieldCheck}>
          指定的 Windows 维护账号或管理员可创建、恢复数据库备份。操作由本机受限后台服务执行。
        </Notice>
      </div>
    );
  }
  function renderManagerUpdatePanel() {
    return (
      <section className="integrated-section integrated-update-panel">
        <div className="integrated-section-heading">
          <div>
            <h2>服务器管理器</h2>
            <span>管理器与库存系统各自发布</span>
          </div>
          <Badge appearance="tint" className="integrated-badge-muted">
            当前 {dashboard?.managerVersion ?? update?.currentVersion ?? "—"}
          </Badge>
        </div>
        <p>{update?.message ?? "检查管理器的独立安装包。更新管理器仍需 Windows 管理员确认。"}</p>
        {update?.releaseNotes ? <pre className="integrated-release-notes">{update.releaseNotes}</pre> : null}
        <div className="integrated-control-bar">
          <Button
            appearance="secondary"
            icon={
              busy === "update-check" ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />
            }
            onClick={() => void checkUpdate()}
            disabled={Boolean(busy) || githubBusy || !githubConnection?.connected}
          >
            检查管理器更新
          </Button>
          {update?.updateAvailable && update.installerAvailable && update.latestVersion ? (
            <Button
              appearance="primary"
              icon={<ArrowDownToLine size={15} />}
              onClick={() => void installUpdate()}
              disabled={Boolean(busy) || githubBusy || !githubConnection?.connected || ongoing || receipt?.pending}
            >
              下载安装包
            </Button>
          ) : null}
          {update?.releaseUrl ? (
            <Button
              appearance="subtle"
              icon={<ExternalLink size={15} />}
              onClick={() => window.open(update.releaseUrl!, "_blank", "noopener,noreferrer")}
            >
              查看发布记录
            </Button>
          ) : null}
        </div>
      </section>
    );
  }
  function renderUpdates() {
    return (
      <div className="integrated-stack">
        <section className="integrated-version-strip" aria-label="已安装版本">
          <div>
            <span>管理器</span>
            <strong>{dashboard?.managerVersion ?? "读取中"}</strong>
          </div>
          <div>
            <span>服务宿主</span>
            <strong>{dashboard?.serviceHostVersion ?? "旧版 · 待核验"}</strong>
          </div>
          <div>
            <span>库存系统</span>
            <strong>{dashboard?.inventoryVersion ?? "版本待核验"}</strong>
          </div>
        </section>
        <GitHubConnection
          connection={githubConnection}
          api={githubApi}
          onConnectionChange={acceptGithubConnection}
          onBusyChange={setGithubBusy}
          disabled={githubBusy || Boolean(busy) || ongoing || Boolean(receipt?.pending)}
        />
        <InventoryUpdates
          key={githubRevision}
          githubConnected={githubConnection?.connected === true}
          githubBusy={githubBusy}
          canManage={maintenanceAccess}
          maintenanceBusy={Boolean(busy) || ongoing || Boolean(receipt?.pending)}
          pollPaused={pausesUpdaterPolling(busy) || busy === "start" || busy === "stop"}
          pauseDashboard={pauseDashboard}
          onInstall={(action) => queueMaintenance("inventory-update", action)}
          updaterAvailable={Boolean(dashboard?.updaterAvailable)}
          currentVersion={dashboard?.inventoryVersion ?? null}
          cache={inventoryCache}
          prefetchBusy={prefetchBusy}
          onPrefetch={prefetchInventory}
        />
        {renderManagerUpdatePanel()}
      </div>
    );
  }

  function renderLogs() {
    return (
      <div className="integrated-stack">
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>服务诊断</h2>
              <span>服务进程、业务健康和数据库完整性分别显示</span>
            </div>
            <Button
              appearance="secondary"
              icon={<RefreshCw size={15} />}
              onClick={() => void refresh()}
              disabled={Boolean(busy)}
            >
              重新检查
            </Button>
          </div>
          <div className="integrated-diagnostic-list">
            <Diagnostic
              icon={dashboard?.serviceInstalled ? CheckCircle2 : AlertCircle}
              label="Windows 服务安装"
              value={dashboard?.serviceInstalled ? "已注册" : "未安装"}
              good={Boolean(dashboard?.serviceInstalled)}
            />
            <Diagnostic
              icon={dashboard?.serviceState === "running" ? CheckCircle2 : AlertCircle}
              label="服务进程"
              value={
                dashboard?.serviceState === "running"
                  ? `运行中 · PID ${dashboard.servicePid ?? "未知"}`
                  : serviceStateLabel(dashboard?.serviceState)
              }
              good={dashboard?.serviceState === "running"}
            />
            <Diagnostic
              icon={dashboard?.healthy ? CheckCircle2 : AlertCircle}
              label="业务健康接口"
              value={serviceHealthLabel(dashboard?.serviceState, dashboard?.healthy)}
              good={Boolean(dashboard?.healthy)}
            />
            <Diagnostic
              icon={integrity === "ok" ? CheckCircle2 : Database}
              label="数据库完整性"
              value={databaseIntegrityLabel(integrity)}
              good={integrity === "ok"}
            />
            <Diagnostic
              icon={Database}
              label="数据库路径"
              value={dashboard?.databasePath ?? "尚未确认"}
              good={Boolean(dashboard?.databaseExists)}
            />
          </div>
        </section>
        <Notice icon={FileClock}>
          {dataDir ? "服务日志目录　" + dataDir + "\\logs" : "正在读取日志目录"}
        </Notice>
      </div>
    );
  }

  function renderSettings() {
    return (
      <div className="integrated-stack">
        <section className="integrated-section">
          <div className="integrated-section-heading">
            <div>
              <h2>服务器配置</h2>
              <span>安装目录与 Windows 服务运行环境</span>
            </div>
          </div>
          <dl className="integrated-details">
            <div>
              <dt>服务类型</dt>
              <dd>Windows 服务 · 自动启动</dd>
            </div>
            <div>
              <dt>监听地址</dt>
              <dd>0.0.0.0:{dashboard?.port ?? "—"}</dd>
            </div>
            <div>
              <dt>数据库路径</dt>
              <dd>{dashboard?.databasePath ?? "读取中"}</dd>
            </div>
            <div>
              <dt>数据保留路径</dt>
              <dd>{dataDir ?? "读取中"}</dd>
            </div>
            <div>
              <dt>运行账号</dt>
              <dd>NT AUTHORITY\LocalService</dd>
            </div>
          </dl>
        </section>
        <Notice icon={Settings}>配置由安装程序管理。数据库、备份和日志位于 ProgramData 对应目录。</Notice>
      </div>
    );
  }

  const currentTitle = TITLES[page];

  return (
    <div className="integrated-shell">
      <aside className="integrated-sidebar">
        <div className="integrated-brand">
          <img src="/brand/songcheng-logo.svg" alt="松诚科技" />
          <div>
            <strong>溯格 SUGRID</strong>
            <span>服务器管理器</span>
          </div>
        </div>
        <nav aria-label="主导航">
          {NAV.map(({ key, title, icon: Icon }) => (
            <Button
              key={key}
              appearance="subtle"
              className={"integrated-nav-item" + (page === key ? " is-active" : "")}
              icon={<Icon size={18} />}
              onClick={() => setPage(key)}
              aria-current={page === key ? "page" : undefined}
            >
              {title}
            </Button>
          ))}
        </nav>
        <div className="integrated-sidebar-footer">
          <span className={"integrated-health-dot " + (dashboard?.healthy ? "is-good" : "")} />
          <div>
            <strong>
              {dashboard?.healthy
                ? "本机服务健康"
                : connectionError
                  ? "连接中断"
                  : dashboard
                    ? serviceStateLabel(dashboard.serviceState)
                    : "正在连接"}
            </strong>
            <small>管理器 {dashboard?.managerVersion ?? "读取中"}</small>
          </div>
        </div>
      </aside>
      <main className="integrated-main">
        <header className="integrated-topbar">
          <h1>{currentTitle}</h1>
          <div className="integrated-topbar-actions">
            <span className="topbar-location">
              <span className="location-dot" />
              {dashboard?.serviceName.endsWith("QA") ? "隔离测试服务器" : "本机服务器"}
            </span>
            <Button
              appearance="subtle"
              icon={<RefreshCw className={busy === "refresh" ? "spin" : ""} size={16} />}
              onClick={() => void refresh()}
              disabled={Boolean(busy)}
              aria-label="刷新服务状态"
            />
          </div>
        </header>
        {!isDesktop && (
          <div className="preview-indicator" role="note">
            界面预览 · 示例数据<span>桌面程序连接实际 Windows 服务</span>
          </div>
        )}
        {connectionError && (
          <div className="integrated-alert" role="alert">
            <AlertCircle size={16} />
            <span>{connectionError}</span>
          </div>
        )}
        {dashboard?.updaterError && (
          <div className="integrated-alert" role="alert">
            <AlertCircle size={16} />
            <span>暂时无法读取维护状态，正在重试。{dashboard.updaterError}</span>
          </div>
        )}
        {busy === "inventory-update" && (
          <div className="integrated-notice" role="status">
            <LoaderCircle className="spin" size={16} />
            <span>正在准备库存更新包，等待更新服务确认。</span>
          </div>
        )}
        {receipt && (page !== "updates" || lastOperation?.operationId !== receiptId) && (
          <div className={receipt.warning ? "integrated-alert" : "integrated-notice"} role="status">
            {receipt.pending ? (
              <LoaderCircle className="spin" size={16} />
            ) : receipt.warning ? (
              <AlertCircle size={16} />
            ) : (
              <CheckCircle2 size={16} />
            )}
            <span>{receipt.message}</span>
            {receipt.pending && page !== "updates" && (
              <Button appearance="subtle" size="small" onClick={() => setPage("updates")}>
                查看进度
              </Button>
            )}
            {(!receipt.pending || !dashboard?.updaterAvailable || receipt.warning) && (
              <button type="button" onClick={() => setReceiptId(null)}>
                关闭
              </button>
            )}
          </div>
        )}
        {error && (
          <div className="integrated-alert" role="alert">
            <AlertCircle size={17} />
            <span>{error}</span>
            <button type="button" onClick={() => setError("")}>
              关闭
            </button>
          </div>
        )}
        {dashboard?.operationHistoryError && (
          <div className="integrated-alert" role="alert">
            <AlertCircle size={17} />
            <span>维护记录无法保存。请检查磁盘空间和文件权限后刷新，系统将重试写入。</span>
          </div>
        )}
        {notice && (
          <div className="integrated-notice" role="status">
            <CheckCircle2 size={17} />
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")}>
              关闭
            </button>
          </div>
        )}
        {ongoing && !receipt?.pending && page !== "updates" && (
          <div className="integrated-notice" role="status">
            <LoaderCircle className="spin" size={17} />
            <span>{operationStageLabel(dashboard.operationHistory.at(-1)?.stage)}</span>
            <Button appearance="subtle" size="small" onClick={() => setPage("updates")}>
              查看维护进度
            </Button>
          </div>
        )}
        <div className="manager-page" key={page}>
          {page === "overview"
            ? renderOverview()
            : page === "service"
              ? renderService()
              : page === "database"
                ? renderDatabase()
                : page === "updates"
                  ? renderUpdates()
                  : page === "logs"
                    ? renderLogs()
                    : renderSettings()}
        </div>
        <footer className="integrated-footer">
          <ShieldCheck size={14} />
          <span>本机维护</span>
          <span>端口 {dashboard?.port ?? "读取中"}</span>
          <span>时间按北京时间显示</span>
        </footer>
      </main>
    </div>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  detail,
}: {
  icon: IconComponent;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="integrated-metric">
      <span className="integrated-metric-icon">
        <Icon size={18} />
      </span>
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
        <span title={detail}>{detail}</span>
      </div>
    </div>
  );
}

function ActionTile({
  icon: Icon,
  title,
  detail,
  onClick,
  disabled,
}: {
  icon: IconComponent;
  title: string;
  detail: string;
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <button type="button" className="integrated-action-tile" onClick={onClick} disabled={disabled}>
      <span className="integrated-tile-icon">
        <Icon size={19} />
      </span>
      <span className="integrated-tile-copy">
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
    </button>
  );
}

function BackupTable({
  backups,
  onRestore,
  onExport,
  busy,
  canRestore = true,
  canExport = true,
}: {
  backups: BackupSummary[];
  onRestore: (backup: BackupSummary) => void;
  onExport?: (backup: BackupSummary) => void;
  busy: boolean;
  canRestore?: boolean;
  canExport?: boolean;
}) {
  if (!backups.length) return <div className="integrated-empty">暂无可用备份。</div>;
  return (
    <div className="integrated-table-scroll">
      <table className="integrated-table">
        <thead>
          <tr>
            <th>备份文件</th>
            <th>创建时间</th>
            <th>大小</th>
            <th>完整性</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {backups.map((backup) => (
            <tr key={backup.name}>
              <td>
                <strong className="integrated-mono">{backup.name}</strong>
              </td>
              <td>{formatBeijingDate(backup.modifiedAt)}</td>
              <td>{formatSize(backup.size)}</td>
              <td>
                <span className={`integrated-table-state ${backup.verified ? "is-good" : "is-bad"}`}>
                  {backup.verified ? "已验证" : "校验失败"}
                </span>
              </td>
              <td>
                {onExport ? (
                  <Button
                    appearance="subtle"
                    size="small"
                    icon={<ArrowDownToLine size={14} />}
                    onClick={() => onExport(backup)}
                    disabled={busy || !canExport || !backup.canExport}
                  >
                    导出
                  </Button>
                ) : null}
                <Button
                  appearance="subtle"
                  size="small"
                  onClick={() => onRestore(backup)}
                  disabled={busy || !canRestore || !backup.verified}
                >
                  恢复
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OperationTable({ history }: { history: OperationSummary[] }) {
  if (!history.length) return <div className="integrated-empty">暂无维护记录。</div>;
  return (
    <div className="integrated-table-scroll">
      <table className="integrated-table integrated-history-table">
        <thead>
          <tr>
            <th>开始时间</th>
            <th>操作</th>
            <th>进度</th>
            <th>结果</th>
            <th>说明</th>
          </tr>
        </thead>
        <tbody>
          {[...history].reverse().map((operation) => (
            <tr key={operation.operationId ?? `${operation.kind}-${operation.startedAt}`}>
              <td>{formatBeijingDate(operation.startedAt)}</td>
              <td>{operationKindLabel(operation.kind)}</td>
              <td>{operationStageLabel(operation.stage)}</td>
              <td>
                <span
                  className={`integrated-table-state ${operation.state === "succeeded" ? "is-good" : operation.state === "failed" || operation.state === "recovered" ? "is-bad" : ""}`}
                >
                  {operationStateLabel(operation.state)}
                </span>
              </td>
              <td
                className="integrated-history-detail"
                title={operation.error ?? operation.inventoryVersion ?? undefined}
              >
                {operation.error ??
                  (operation.inventoryVersion ? `库存版本 ${operation.inventoryVersion}` : "—")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Notice({ icon: Icon, children }: { icon: IconComponent; children: string }) {
  return (
    <section className="integrated-notice-block">
      <Icon size={17} />
      <p>{children}</p>
    </section>
  );
}

function Diagnostic({
  icon: Icon,
  label,
  value,
  good,
}: {
  icon: IconComponent;
  label: string;
  value: string;
  good: boolean;
}) {
  return (
    <div className="integrated-diagnostic">
      <Icon size={17} className={good ? "is-good" : "is-muted"} />
      <span>{label}</span>
      <strong title={value}>{value}</strong>
    </div>
  );
}
