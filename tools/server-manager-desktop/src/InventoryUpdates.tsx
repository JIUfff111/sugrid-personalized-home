import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, useConfirmation } from "./DesktopUI";
import { FirstInstallDialog } from "./FirstInstallDialog";
import { choosePackage, invoke } from "./manager-api";
import type { FirstInstallOptions } from "./source-handoff";
import {
  ArrowDownToLine,
  CircleHelp,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import { maintenanceAccess } from "./manager-display";
import {
  canCancelOperation,
  createStatusReader,
  describeOperation,
  inventoryInstallMode,
  isNewerRelease,
  type UpdaterStatus,
} from "./update-progress";

export interface InventoryCache {
  state: "idle" | "checking" | "cached" | "empty" | "offline" | "failed";
  version: string | null;
  message: string;
}

interface InventoryRelease {
  latestVersion: string;
  releaseUrl: string;
  releaseNotes: string | null;
  updateAvailable: boolean;
  message: string;
}

interface InstallTarget {
  source: string;
  command: "integrated_install_inventory_online" | "integrated_install_inventory_cached" | "integrated_install_inventory_file";
  args: { version: string } | { path: string };
}

interface UpdateProps {
  githubConnected: boolean;
  githubBusy: boolean;
  canManage: boolean;
  maintenanceBusy: boolean;
  pollPaused: boolean;
  pauseDashboard: () => () => void;
  updaterAvailable: boolean;
  currentVersion: string | null;
  cache: InventoryCache;
  prefetchBusy: boolean;
  onPrefetch: () => Promise<void>;
  onInstall: (action: () => Promise<UpdaterStatus>) => Promise<void>;
}

const updateSteps = [
  ["copying", "准备文件"],
  ["verifying", "验证签名"],
  ["backing_up", "备份数据库"],
  ["migrating", "升级副本"],
  ["switching", "切换版本"],
  ["starting", "启动服务"],
  ["health_check", "健康检查"],
  ["complete", "完成"],
];

function errorText(reason: unknown) {
  if (typeof reason === "string") return reason;
  return reason instanceof Error ? reason.message : "操作失败，请查看更新服务日志。";
}

function cacheTitle(cache: InventoryCache) {
  switch (cache.state) {
    case "cached":
      return "正式包已验签并缓存";
    case "offline":
      return "网络不可用";
    case "failed":
      return cache.version ? "下载失败，已保留原缓存" : "缓存失败";
    case "empty":
      return "尚无库存包缓存";
    default:
      return "正在查找正式库存包";
  }
}

function UpdateSteps({ stage }: { stage: string | null }) {
  const active = updateSteps.findIndex(([key]) => key === (stage === "verified" ? "verifying" : stage));
  if (active < 0) return null;
  return (
    <ol className="integrated-progress-steps" aria-label="库存更新进度">
      {updateSteps.map(([key, label], index) => (
        <li
          key={key}
          className={index <= active ? "is-reached" : ""}
          aria-current={index === active ? "step" : undefined}
        >
          <i />
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

export function InventoryUpdates({
  githubConnected,
  githubBusy,
  canManage,
  maintenanceBusy,
  pollPaused,
  pauseDashboard,
  updaterAvailable,
  currentVersion,
  cache,
  prefetchBusy,
  onPrefetch,
  onInstall,
}: UpdateProps) {
  const confirm = useConfirmation();
  const [release, setRelease] = useState<InventoryRelease | null>(null);
  const [releaseError, setReleaseError] = useState("");
  const [checkingRelease, setCheckingRelease] = useState(false);
  const checking = useRef(false);
  const [status, setStatus] = useState<UpdaterStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cancelRequested, setCancelRequested] = useState<string | null>(null);
  const [statusError, setStatusError] = useState("");
  const [firstInstall, setFirstInstall] = useState<InstallTarget | null>(null);
  const [handoffId, setHandoffId] = useState<string | null>(null);

  const acceptStatus = useCallback((next: UpdaterStatus) => {
    setStatus(next);
    setStatusError("");
    setCancelRequested((id) => (next.state === "running" && next.operationId === id ? id : null));
  }, []);
  const [reader] = useState(() =>
    createStatusReader(
      () => invoke<UpdaterStatus>("integrated_updater_status"),
      acceptStatus,
      (reason) => {
        setStatus(null);
        setStatusError(errorText(reason));
      },
    ),
  );

  const checkRelease = useCallback(async () => {
    if (checking.current || !githubConnected || githubBusy) return;
    checking.current = true;
    setCheckingRelease(true);
    setReleaseError("");
    try {
      setRelease(await invoke<InventoryRelease>("integrated_check_inventory_update"));
    } catch (reason) {
      setRelease(null);
      setReleaseError(errorText(reason));
    } finally {
      checking.current = false;
      setCheckingRelease(false);
    }
  }, [githubConnected, githubBusy]);

  useEffect(() => {
    void checkRelease();
  }, [checkRelease]);

  useEffect(() => {
    if (!updaterAvailable) {
      setStatus(null);
      setStatusError("");
      return;
    }
    if (pollPaused || busy) return;
    void reader.refresh();
    const timer = window.setInterval(reader.refresh, 1500);
    return () => {
      window.clearInterval(timer);
      reader.invalidate();
    };
  }, [reader, pollPaused, busy, updaterAvailable]);

  const running = status?.state === "running";
  const installedVersion = status?.inventoryVersion ?? currentVersion;
  const mode = inventoryInstallMode(status, currentVersion);
  const serviceReady = updaterAvailable && !statusError && status?.available === true;
  const awaitingStatus = Boolean(status?.operationId && !status.state);
  const maintenanceAllowed = maintenanceAccess(
    canManage,
    awaitingStatus ? null : status?.canManage,
    status?.operationHistoryError,
  );
  const installBlocked =
    !serviceReady ||
    mode === "missing" ||
    mode === "unavailable" ||
    !maintenanceAllowed ||
    awaitingStatus ||
    maintenanceBusy ||
    running ||
    Boolean(busy) ||
    pollPaused;
  const onlineUpdateAvailable =
    release?.updateAvailable && isNewerRelease(release.latestVersion, installedVersion);
  const cachedUpdateAvailable = isNewerRelease(cache.version, installedVersion);
  const canCancel =
    status?.operationId && serviceReady && canCancelOperation(status, status.operationId, canManage);
  const operation = status?.operationId && serviceReady ? describeOperation(status, cancelRequested) : null;
  const showingHandoff = handoffId && status?.operationId === handoffId;

  function pauseSourcePolling() {
    const resumeDashboard = pauseDashboard();
    const resumeStatus = reader.pause();
    return () => {
      resumeDashboard();
      resumeStatus();
    };
  }

  function submitInstall(target: InstallTarget, options?: FirstInstallOptions) {
    setFirstInstall(null);
    return onInstall(async () => {
      const result = await invoke<UpdaterStatus>(target.command, { ...target.args, ...options });
      if (options?.sourceHandoff) setHandoffId(result.operationId);
      return result;
    });
  }

  async function confirmInstall(target: InstallTarget, options: Parameters<typeof confirm>[0]) {
    if (installBlocked) return;
    if (mode === "create") {
      setFirstInstall(target);
      return;
    }
    if (await confirm(options)) await submitInstall(target);
  }

  async function installOnline() {
    if (!release || !onlineUpdateAvailable || installBlocked) return;
    await confirmInstall({
      source: `在线安装库存版本 ${release.latestVersion}`,
      command: "integrated_install_inventory_online",
      args: { version: release.latestVersion },
    }, {
      title: `安装库存版本 ${release.latestVersion}？`,
      description:
        "后台会校验签名并备份当前数据，在副本上完成升级。切换期间服务暂时停止，健康检查通过后完成更新。",
      confirmLabel: "开始更新",
    });
  }

  async function installCached() {
    if (!cache.version || !cachedUpdateAvailable || installBlocked) return;
    await confirmInstall({
      source: `安装已缓存的库存版本 ${cache.version}`,
      command: "integrated_install_inventory_cached",
      args: { version: cache.version },
    }, {
      title: `安装缓存版本 ${cache.version}？`,
      description: "后台会再次校验发布签名，备份当前数据并升级数据副本。切换期间服务暂时停止。",
      confirmLabel: "安装缓存版本",
    });
  }

  async function importOffline() {
    if (installBlocked) return;
    try {
      const selected = await choosePackage();
      if (typeof selected !== "string") return;
      const filename = selected.split(/[\\/]/).pop() ?? selected;
      await confirmInstall({
        source: `安装离线签名包 ${filename}`,
        command: "integrated_install_inventory_file",
        args: { path: selected },
      }, {
        title: "安装离线签名包？",
        description: `已选择 ${filename}。后台将验证发布签名，备份并升级数据副本，切换期间服务暂时停止。`,
        confirmLabel: "安装签名包",
      });
    } catch (reason) {
      setError(errorText(reason));
    }
  }

  async function cancel() {
    if (!canCancel || !status?.operationId || cancelRequested === status.operationId) return;
    reader.invalidate();
    setBusy(true);
    setError("");
    try {
      const next = await invoke<UpdaterStatus>("integrated_cancel_inventory_update", {
        operationId: status.operationId,
      });
      setCancelRequested(status.operationId);
      acceptStatus(next);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  const cacheFailed = cache.state === "failed" || cache.state === "offline";
  const CacheIcon =
    cache.state === "checking"
      ? LoaderCircle
      : cache.version
        ? ShieldCheck
        : cacheFailed
          ? XCircle
          : CircleHelp;
  return (
    <section className="integrated-section integrated-update-panel">
      {firstInstall && (
        <FirstInstallDialog
          source={firstInstall.source}
          allowed={mode === "create" && !installBlocked}
          pauseSourcePolling={pauseSourcePolling}
          onCancel={() => setFirstInstall(null)}
          onInstall={(options) => void submitInstall(firstInstall, options)}
        />
      )}
      <div className="integrated-section-heading">
        <div>
          <h2>库存系统</h2>
          <span>
            {mode === "create"
              ? "选择安装包后，可接管已有命令行版或全新安装。"
              : "库存系统与服务器管理器独立更新"}
          </span>
        </div>
        <Badge className={installedVersion ? "integrated-badge-good" : "integrated-badge-muted"}>
          {installedVersion ? `当前 ${installedVersion}` : mode === "create" ? "待安装" : "版本待核验"}
        </Badge>
      </div>
      {statusError && (
        <div className="integrated-alert" role="alert">
          <XCircle size={16} />
          <span>无法读取更新服务状态，正在重试。{statusError}</span>
        </div>
      )}
      {mode === "missing" && !running && (
        <div className="integrated-alert" role="alert">
          <XCircle size={16} />
          <span>已安装库存系统，但找不到数据库。请先在「数据库与备份」核对并恢复原库。</span>
        </div>
      )}
      {serviceReady && maintenanceAllowed && !awaitingStatus && status?.databaseExists == null && (
        <p role="status">正在核对数据库状态，确认后可安装。</p>
      )}
      {error && (
        <div className="integrated-alert" role="alert">
          <XCircle size={16} />
          <span>{error}</span>
          <button type="button" onClick={() => setError("")}>
            关闭
          </button>
        </div>
      )}
      {operation && status && (
        <div className="integrated-progress" role="status" aria-live="polite">
          <div>
            <strong>{showingHandoff ? "接管命令行版" : operation.title}</strong>
            <span>{operation.detail}</span>
          </div>
          {showingHandoff && status.state === "succeeded" && (
            <p>请从管理器「服务概览」打开库存系统，使用原账号登录。原项目已停用命令行启动。</p>
          )}
          {running && status.operationKind === "inventory_update" && <UpdateSteps stage={status.stage} />}
          {canCancel && cancelRequested !== status.operationId && (
            <Button
              appearance="subtle"
              size="small"
              onClick={() => void cancel()}
              disabled={Boolean(busy) || pollPaused}
            >
              {busy ? "正在请求取消…" : "切换前取消"}
            </Button>
          )}
          {status.error && (
            <div className="integrated-inline-help">
              <CircleHelp size={15} />
              <span>{status.error}</span>
            </div>
          )}
        </div>
      )}
      {!githubConnected && <p>连接 GitHub 后可查询在线版本，已缓存版本与本地签名包可继续使用。</p>}
      {checkingRelease && <p>正在查询已发布的库存版本…</p>}
      {releaseError && <p role="status">在线版本查询失败。{releaseError}</p>}
      {!checkingRelease && release && (
        <p>
          {release.latestVersion === installedVersion
            ? "当前库存系统已是最新正式版本。"
            : onlineUpdateAvailable
              ? release.message
              : `已发布的正式版本为 ${release.latestVersion}。`}
        </p>
      )}
      <div className={`integrated-cache-state is-${cache.state}`} role="status">
        <CacheIcon size={18} className={cache.state === "checking" ? "spin" : undefined} />
        <div>
          <strong>
            {cacheTitle(cache)}
            {cache.version && ` · ${cache.version}`}
          </strong>
          <span>
            {cache.version && !cachedUpdateAvailable && cache.state !== "checking"
              ? "当前版本无需安装此缓存。"
              : cache.message}
          </span>
        </div>
      </div>
      {release?.releaseNotes && <pre className="integrated-release-notes">{release.releaseNotes}</pre>}
      <div className="integrated-control-bar">
        <Button
          icon={<RefreshCw size={15} className={checkingRelease ? "spin" : undefined} />}
          onClick={() => void checkRelease()}
          disabled={checkingRelease || githubBusy || !githubConnected}
        >
          检查库存版本
        </Button>
        <Button
          icon={prefetchBusy ? <LoaderCircle className="spin" size={15} /> : <ArrowDownToLine size={15} />}
          onClick={() => void onPrefetch()}
          disabled={prefetchBusy || Boolean(busy) || awaitingStatus || maintenanceBusy || running || githubBusy || !githubConnected}
        >
          缓存最新正式包
        </Button>
        {maintenanceAllowed && (
          <>
            {cachedUpdateAvailable && (
              <Button
                appearance="primary"
                icon={<ShieldCheck size={15} />}
                onClick={() => void installCached()}
                disabled={installBlocked || prefetchBusy}
              >
                安装已缓存版本
              </Button>
            )}
            {onlineUpdateAvailable && release?.latestVersion !== cache.version && (
              <Button
                appearance="primary"
                icon={<ArrowDownToLine size={15} />}
                onClick={() => void installOnline()}
                disabled={installBlocked || prefetchBusy || checkingRelease || githubBusy || !githubConnected}
              >
                {installedVersion ? "在线安装更新" : "在线安装库存系统"}
              </Button>
            )}
            <Button
              icon={<Upload size={15} />}
              onClick={() => void importOffline()}
              disabled={installBlocked}
            >
              导入签名包
            </Button>
          </>
        )}
        {release?.releaseUrl && (
          <Button
            appearance="subtle"
            icon={<ExternalLink size={15} />}
            onClick={() => window.open(release.releaseUrl, "_blank", "noopener,noreferrer")}
          >
            查看发布记录
          </Button>
        )}
      </div>
      {serviceReady && !maintenanceAllowed && (
        <div className="integrated-inline-help">
          <CircleHelp size={15} />
          <span>当前无法执行库存维护，请检查维护权限和操作记录状态。</span>
        </div>
      )}
    </section>
  );
}
