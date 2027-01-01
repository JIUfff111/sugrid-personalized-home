import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, ExternalLink, KeyRound, LoaderCircle, RefreshCw, Unplug } from "lucide-react";
import { Button, useConfirmation } from "./DesktopUI";

export interface GitHubConnectionStatus {
  connected: boolean;
  login: string | null;
}

export interface GitHubConnectionApi {
  status: () => Promise<GitHubConnectionStatus>;
  connect: (token: string) => Promise<GitHubConnectionStatus>;
  disconnect: () => Promise<GitHubConnectionStatus>;
  openTokenSettings: () => Promise<void>;
}

interface GitHubConnectionProps {
  connection: GitHubConnectionStatus | null;
  api: GitHubConnectionApi;
  onConnectionChange: (next: GitHubConnectionStatus) => void;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}

type Operation = "status" | "connect" | "disconnect" | "settings";
type FocusTarget = "token" | "replace" | "disconnect" | "status" | "settings";

export function githubConnectionErrorText(reason: unknown, token?: string) {
  const message =
    typeof reason === "string"
      ? reason
      : reason instanceof Error
        ? reason.message
        : "无法完成 GitHub 连接操作，请重试。";
  const safeMessage = token ? message.split(token).join("[已隐藏]") : message;
  return safeMessage.trim() || "无法完成 GitHub 连接操作，请重试。";
}

export function GitHubConnection({
  connection,
  api,
  onConnectionChange,
  disabled = false,
  onBusyChange,
}: GitHubConnectionProps) {
  const confirm = useConfirmation();
  const id = useId();
  const tokenInput = useRef<HTMLInputElement>(null);
  const region = useRef<HTMLElement>(null);
  const active = useRef(false);
  const confirming = useRef(false);
  const mounted = useRef(true);
  const busyCallback = useRef(onBusyChange);
  const pendingFocus = useRef<FocusTarget | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<Operation | null>(null);
  const [error, setError] = useState<{ message: string; token: boolean } | null>(null);
  busyCallback.current = onBusyChange;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (tokenInput.current) tokenInput.current.value = "";
    };
  }, []);

  useEffect(() => {
    if (busy || !pendingFocus.current) return;
    const target =
      pendingFocus.current === "token"
        ? tokenInput.current
        : region.current?.querySelector<HTMLButtonElement>(
            `[data-github-action="${pendingFocus.current}"]`,
          );
    if (!target || target.disabled) return;
    target.focus();
    pendingFocus.current = null;
  });

  async function run(
    operation: Operation,
    action: () => Promise<GitHubConnectionStatus | void>,
    token?: string,
  ) {
    if (active.current || disabled) return;
    active.current = true;
    setBusy(operation);
    setError(null);
    busyCallback.current?.(true);
    try {
      const next = await action();
      if (next) onConnectionChange(next);
      if (!mounted.current) return;
      if (next) {
        if (tokenInput.current) tokenInput.current.value = "";
        setEditing(false);
        pendingFocus.current = next.connected ? "replace" : "token";
      } else {
        pendingFocus.current = "settings";
      }
    } catch (reason) {
      if (!mounted.current) return;
      setError({ message: githubConnectionErrorText(reason, token), token: operation === "connect" });
      pendingFocus.current = operation === "connect" ? "token" : operation;
    } finally {
      active.current = false;
      if (mounted.current) setBusy(null);
      busyCallback.current?.(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || disabled || !tokenInput.current) return;
    const token = tokenInput.current.value.trim();
    tokenInput.current.value = "";
    if (!token) {
      setError({ message: "请输入 GitHub 个人访问令牌。", token: true });
      tokenInput.current.focus();
      return;
    }
    void run("connect", () => api.connect(token), token);
  }

  function replaceToken() {
    setError(null);
    setEditing(true);
    pendingFocus.current = "token";
  }

  function cancelReplacement() {
    if (tokenInput.current) tokenInput.current.value = "";
    setEditing(false);
    setError(null);
    pendingFocus.current = "replace";
  }

  async function disconnect() {
    if (active.current || confirming.current || disabled) return;
    confirming.current = true;
    try {
      const clearing = connection === null;
      const accepted = await confirm({
        title: clearing ? "清除保存的 GitHub 连接？" : "断开 GitHub 连接？",
        description: clearing
          ? "清除当前 Windows 用户保存的 GitHub 凭据后，可重新验证连接。"
          : "断开后，在线检查和下载正式版本需要重新连接 GitHub。",
        confirmLabel: clearing ? "清除连接" : "断开连接",
      });
      if (accepted && mounted.current) await run("disconnect", api.disconnect);
    } finally {
      confirming.current = false;
    }
  }

  const locked = disabled || busy !== null;
  const showForm = editing || connection?.connected === false;
  const disconnectVerb = connection === null ? "清除" : "断开";
  const statusText =
    connection === null
      ? error || editing
        ? "GitHub 连接状态待确认"
        : "正在读取 GitHub 连接…"
      : connection.connected
        ? connection.login
          ? `已连接 @${connection.login}`
          : "已连接 GitHub"
        : "未连接 GitHub";

  return (
    <section
      className="integrated-section github-connection"
      ref={region}
      aria-labelledby={`${id}-title`}
      aria-busy={busy !== null}
    >
      <div className="github-connection-header">
        <div>
          <h2 id={`${id}-title`}>
            <KeyRound size={17} aria-hidden="true" />
            GitHub 连接
          </h2>
          <p role="status" aria-live="polite">
            {connection?.connected && <CheckCircle2 size={15} aria-hidden="true" />}
            {statusText}
          </p>
        </div>
        <div className="github-connection-actions">
          {connection === null && (
            <Button
              size="small"
              data-github-action="status"
              icon={<RefreshCw size={14} className={busy === "status" ? "spin" : undefined} />}
              onClick={() => void run("status", api.status)}
              disabled={locked}
            >
              {busy === "status" ? "正在读取…" : "重新读取"}
            </Button>
          )}
          {(connection === null || connection.connected) && (
            <>
              <Button
                size="small"
                data-github-action="replace"
                aria-expanded={editing}
                onClick={replaceToken}
                disabled={locked || editing}
              >
                {connection === null ? "重新连接" : "更换令牌"}
              </Button>
              <Button
                size="small"
                appearance="subtle"
                data-github-action="disconnect"
                icon={
                  busy === "disconnect" ? <LoaderCircle size={14} className="spin" /> : <Unplug size={14} />
                }
                onClick={() => void disconnect()}
                disabled={locked}
              >
                {busy === "disconnect" ? `正在${disconnectVerb}…` : `${disconnectVerb}连接`}
              </Button>
            </>
          )}
        </div>
      </div>
      {connection && !connection.connected && (
        <p className="github-connection-help">
          连接 GitHub 后可检查和下载正式版本。本地签名包可从版本更新页导入。
        </p>
      )}
      {showForm && (
        <form className="github-connection-form" onSubmit={submit} noValidate autoComplete="off">
          <div className="github-connection-field">
            <label htmlFor={`${id}-token`}>GitHub 个人访问令牌</label>
            <input
              id={`${id}-token`}
              ref={tokenInput}
              type="password"
              name="github-access-token"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              disabled={locked}
              aria-describedby={`${id}-help${error?.token ? ` ${id}-error` : ""}`}
              aria-invalid={error?.token ?? false}
              onInput={() => setError(null)}
              placeholder="粘贴个人访问令牌"
            />
          </div>
          <div className="github-connection-actions">
            <Button
              type="submit"
              appearance="primary"
              size="small"
              icon={busy === "connect" ? <LoaderCircle size={14} className="spin" /> : undefined}
              disabled={locked}
            >
              {busy === "connect" ? "正在验证…" : connection?.connected ? "验证并更换" : "验证并连接"}
            </Button>
            {(connection === null || connection.connected) && (
              <Button size="small" onClick={cancelReplacement} disabled={locked}>
                取消
              </Button>
            )}
          </div>
          <p id={`${id}-help`} className="github-connection-help">
            创建细粒度令牌，选择 Public repositories (read-only)，附加权限保持 No access。
            令牌提交后立即清空，验证成功后保存在当前 Windows 用户的凭据管理器中。
            <Button
              appearance="subtle"
              size="small"
              className="github-connection-token-link"
              data-github-action="settings"
              icon={<ExternalLink size={12} />}
              onClick={() => void run("settings", api.openTokenSettings)}
              disabled={locked}
            >
              {busy === "settings" ? "正在打开…" : "创建令牌"}
            </Button>
          </p>
        </form>
      )}
      {error && (
        <p id={`${id}-error`} className="github-connection-error" role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
