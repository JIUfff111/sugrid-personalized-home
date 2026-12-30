import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ShieldCheck, X } from "lucide-react";
import { Button } from "./DesktopUI";
import { initialPasswordError } from "./update-progress";

interface Props {
  source: string;
  allowed: boolean;
  onCancel: () => void;
  onInstall: (initialAdminHash: string) => void;
}

export function FirstInstallDialog({ source, allowed, onCancel, onInstall }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    password.current?.focus();
    return () => {
      worker.current?.terminate();
      worker.current = null;
      modal.close();
    };
  }, []);

  useLayoutEffect(() => {
    if (!allowed) onCancel();
  }, [allowed, onCancel]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (worker.current || !allowed) return;
    const first = password.current!;
    const second = confirmation.current!;
    const problem = initialPasswordError(first.value, second.value);
    if (problem) {
      setError(problem.message);
      (problem.field === "password" ? first : second).focus();
      return;
    }
    setError("");
    setBusy(true);
    function failed() {
      worker.current?.terminate();
      worker.current = null;
      setBusy(false);
      setError("本机无法生成登录凭据，请重新设置密码。");
    }
    try {
      const task = new Worker(new URL("./admin-credential.worker.ts", import.meta.url), { type: "module" });
      worker.current = task;
      task.onerror = failed;
      task.onmessageerror = failed;
      task.onmessage = ({ data }: MessageEvent<string | null>) => {
        if (worker.current !== task) return;
        if (!data) return failed();
        task.terminate();
        worker.current = null;
        onInstall(data);
      };
      const bytes = new TextEncoder().encode(first.value);
      task.postMessage(bytes, [bytes.buffer]);
    } catch {
      failed();
    } finally {
      first.value = "";
      second.value = "";
    }
  }

  return (
    <dialog
      className="manager-confirmation first-install"
      ref={dialog}
      aria-labelledby="setup-title"
      aria-describedby="setup-description"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <div className="confirmation-heading">
        <span className="confirmation-icon"><ShieldCheck size={22} /></span>
        <Button appearance="subtle" icon={<X size={18} />} aria-label="关闭安装" onClick={onCancel} />
      </div>
      <h2 id="setup-title">创建库存数据库</h2>
      <p id="setup-description">
        {source}。首次安装将在本机创建总仓和系统管理员 <strong>admin</strong>。请设置首次登录密码。
      </p>
      <form onSubmit={submit} noValidate onInput={() => setError("")}>
        <label>
          管理员密码
          <input ref={password} type="password" required autoComplete="new-password" disabled={busy}
            placeholder="8–200 个字符" />
        </label>
        <label>
          确认密码
          <input ref={confirmation} type="password" required autoComplete="new-password" disabled={busy}
            placeholder="再次输入管理员密码" />
        </label>
        {error && <div role="alert">{error}</div>}
        <div className="confirmation-actions">
          <Button onClick={onCancel}>取消</Button>
          <Button type="submit" appearance="primary" disabled={busy || !allowed}>
            {busy ? "正在准备…" : "创建并安装"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
