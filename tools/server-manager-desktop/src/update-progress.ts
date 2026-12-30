import { operationKindLabel, operationStageLabel, operationStateLabel } from "./manager-display";

export interface UpdaterStatus {
  available: boolean;
  canManage: boolean;
  inventoryVersion: string | null;
  databaseExists?: boolean | null;
  operationId: string | null;
  operationKind: string | null;
  stage: string | null;
  state: string | null;
  error: string | null;
  operationHistoryError?: string | null;
}

export function inventoryInstallMode(status: UpdaterStatus | null, currentVersion: string | null) {
  if (!status?.available || !status.canManage || status.operationHistoryError || status.databaseExists == null) {
    return "unavailable";
  }
  if (status.databaseExists) return "upgrade";
  return status.inventoryVersion === null && currentVersion === null ? "create" : "missing";
}

export function initialPasswordError(password: string, confirmation: string) {
  if (!password.trim() || password.length < 8 || password.length > 200) {
    return { field: "password", message: "请输入 8–200 个字符，密码不能全是空格。" };
  }
  if (password !== confirmation) {
    return { field: "confirmation", message: "两次输入的密码不一致，请再次确认。" };
  }
  return null;
}

const cancellableStages = new Set(["copying", "verifying", "backing_up", "migrating"]);

export function canCancelOperation(status: UpdaterStatus, operationId: string, canManage: boolean) {
  return (
    canManage &&
    status.available &&
    status.canManage &&
    !status.operationHistoryError &&
    Boolean(operationId.trim()) &&
    operationId === status.operationId &&
    status.state === "running" &&
    (status.operationKind === "inventory_update" || status.operationKind === "database_restore") &&
    cancellableStages.has(status.stage ?? "")
  );
}

export function describeOperation(status: UpdaterStatus, cancellationId: string | null) {
  // The install command returns just the operation ID until the next status read.
  if (status.operationId && !status.state) return { title: "库存版本更新", detail: "已提交，正在读取进度" };
  const kind = operationKindLabel(status.operationKind);
  const restore = status.operationKind === "database_restore";
  if (status.state === "running") {
    if (status.stage === "rolling_back") return { title: kind, detail: "正在回退，请等待核验结果" };
    if (status.stage === "rolled_back") return { title: kind, detail: "已回退，正在确认结果" };
    if (cancellationId && cancellationId === status.operationId) {
      return { title: kind, detail: "已请求取消，正在等待后台确认" };
    }
    if (status.stage === "verifying") return { title: kind, detail: restore ? "校验备份" : "验证发布签名" };
    if (restore && status.stage === "switching") return { title: kind, detail: "切换数据库" };
    return { title: kind, detail: operationStageLabel(status.stage) };
  }
  if (status.stage === "rolled_back") {
    return { title: kind, detail: status.state === "cancelled" ? "已取消并回退" : "未完成，已回退并核验" };
  }
  if (status.state === "failed" && status.stage === "rolling_back") {
    return { title: kind, detail: "回退未完成，请检查服务和数据库" };
  }
  return { title: kind, detail: operationStateLabel(status.state) };
}

// The release feed and cache contain stable builds only. A matching prerelease
// installed on the server can still be upgraded to the stable release.
const versionPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/;

export function isNewerRelease(candidate: string | null, installed: string | null) {
  const next = candidate?.match(versionPattern);
  if (!next || next[4]) return false;
  if (installed === null) return true;
  const current = installed.match(versionPattern);
  if (!current) return false;
  for (let index = 1; index <= 3; index++) {
    if (next[index] !== current[index]) return BigInt(next[index]) > BigInt(current[index]);
  }
  return Boolean(current[4]);
}

// A response requested before a command must never replace that command's receipt.
export function createStatusReader(
  read: () => Promise<UpdaterStatus>,
  onStatus: (status: UpdaterStatus) => void,
  onError: (reason: unknown) => void,
) {
  let pending: Promise<UpdaterStatus> | null = null;
  let holds = 0;

  async function refresh() {
    if (holds || pending) return;
    const request = read();
    pending = request;
    try {
      const status = await request;
      if (pending === request) onStatus(status);
    } catch (reason) {
      if (pending === request) onError(reason);
    } finally {
      if (pending === request) pending = null;
    }
  }

  return {
    refresh,
    invalidate() {
      pending = null;
    },
    pause() {
      pending = null;
      holds++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds--;
        void refresh();
      };
    },
  };
}
