import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, Database, DatabaseBackup, FolderOpen, LoaderCircle, ShieldCheck, X } from "lucide-react";
import { Button } from "./DesktopUI";
import { chooseSourceRoot, invoke, isDesktop } from "./manager-api";
import { handoffOptions, validateInspection, type FirstInstallOptions, type SourceInspection } from "./source-handoff";
import { initialPasswordError } from "./update-progress";

interface Props {
  source: string;
  allowed: boolean;
  onCancel: () => void;
  onInstall: (options: FirstInstallOptions) => void;
}

const titles = { choose: "选择安装方式", handoff: "接管命令行版", create: "创建库存数据库" };

export function FirstInstallDialog({ source, allowed, onCancel, onInstall }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<keyof typeof titles>("choose");
  const lastChoice = useRef("handoff");

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useLayoutEffect(() => {
    if (!allowed) onCancel();
  }, [allowed, onCancel]);

  useLayoutEffect(() => {
    if (mode !== "choose") lastChoice.current = mode;
    const key = mode === "choose" ? lastChoice.current : "first";
    dialog.current?.querySelector<HTMLElement>(`[data-focus="${key}"]`)?.focus();
  }, [mode]);

  const step = { allowed, onInstall, onBack: () => setMode("choose") };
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
        <h2 id="setup-title">{titles[mode]}</h2>
        <Button appearance="subtle" icon={<X size={18} />} aria-label="关闭安装" onClick={onCancel} />
      </div>
      <p id="setup-description">{source}{!isDesktop && " · 示例数据，仅供预览"}</p>
      {mode === "choose" && (
        <div className="install-choices">
          <Button data-focus="handoff" onClick={() => setMode("handoff")}>
            <DatabaseBackup size={19} />
            <span><strong>接管命令行版</strong>沿用原账号、密码和业务数据</span>
            <ChevronRight size={16} />
          </Button>
          <Button data-focus="create" onClick={() => setMode("create")}>
            <Database size={19} />
            <span><strong>全新安装</strong>新建数据库、总仓和管理员账号</span>
            <ChevronRight size={16} />
          </Button>
        </div>
      )}
      {mode === "handoff" && <SourceHandoff {...step} />}
      {mode === "create" && <CreateDatabase {...step} />}
    </dialog>
  );
}

type StepProps = Pick<Props, "allowed" | "onInstall"> & { onBack: () => void };

function SourceHandoff({ allowed, onInstall, onBack }: StepProps) {
  const [inspection, setInspection] = useState<SourceInspection | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const confirmation = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (!busy) confirmation.current?.focus();
  }, [busy]);

  async function inspect() {
    if (busy || !allowed) return;
    setBusy(true);
    setError("");
    setConfirmed(false);
    try {
      const sourceRoot = await chooseSourceRoot();
      if (!sourceRoot) return;
      setInspection(null);
      const result = await invoke<SourceInspection>("integrated_inspect_source", { sourceRoot });
      setInspection(validateInspection(result));
    } catch (reason) {
      setInspection(null);
      setError(typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "无法检查项目目录。");
    } finally {
      setBusy(false);
    }
  }

  const options = handoffOptions(inspection, confirmed && !busy && allowed && isDesktop);
  return (
    <>
      {!inspection && (
        <p>请先在命令行按 Ctrl+C 停止库存系统，再选择升级后的项目根目录。该目录应包含 <strong>data/source.json</strong>。</p>
      )}
      <Button data-focus="first" disabled={busy} onClick={() => void inspect()}
        icon={busy ? <LoaderCircle className="spin" size={16} /> : <FolderOpen size={16} />}>
        {busy ? "正在检查…" : inspection ? "更换项目目录" : "选择项目目录"}
      </Button>
      {error && <div className="handoff-error" role="alert">{error}</div>}
      {inspection && (
        <>
          <div className="handoff-summary" role="status">
            <span>来源数据库 · V{inspection.schemaVersion}</span>
            <strong>{inspection.databasePath}</strong>
            <dl>
              <div><dt>账号</dt><dd>{inspection.userCount.toLocaleString("zh-CN")}</dd></div>
              <div><dt>设备</dt><dd>{inspection.inventoryCount.toLocaleString("zh-CN")}</dd></div>
              <div><dt>采购单</dt><dd>{inspection.purchaseCount.toLocaleString("zh-CN")}</dd></div>
            </dl>
            <span>原端口 {inspection.sourcePort}，接管后本机访问地址</span>
            <strong>http://127.0.0.1:{inspection.servicePort}</strong>
          </div>
          <p>接管成功后，原库保留，原项目的 npm start 将停用。请从管理器打开库存系统，使用原账号登录。</p>
          <label className="handoff-confirm">
            <input ref={confirmation} type="checkbox" checked={confirmed} disabled={busy}
              onChange={(event) => setConfirmed(event.target.checked)} />
            命令行版已停止，已核对来源数据
          </label>
        </>
      )}
      <div className="confirmation-actions">
        <Button onClick={onBack}>返回</Button>
        <Button appearance="primary" disabled={!options} onClick={() => options && onInstall(options)}>
          确认接管
        </Button>
      </div>
    </>
  );
}

function CreateDatabase({ allowed, onInstall, onBack }: StepProps) {
  const password = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    return () => {
      worker.current?.terminate();
      worker.current = null;
    };
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (worker.current || !allowed || !isDesktop) return;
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
        onInstall({ initialAdminHash: data });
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
    <>
      <p>全新安装将在本机创建总仓和系统管理员 <strong>admin</strong>。请设置首次登录密码。</p>
      <form onSubmit={submit} noValidate onInput={() => setError("")}>
        <label>
          管理员密码
          <input data-focus="first" ref={password} type="password" required autoComplete="new-password" disabled={busy}
            placeholder="8–200 个字符" />
        </label>
        <label>
          确认密码
          <input ref={confirmation} type="password" required autoComplete="new-password" disabled={busy}
            placeholder="再次输入管理员密码" />
        </label>
        {error && <div role="alert">{error}</div>}
        <div className="confirmation-actions">
          <Button onClick={onBack}>返回</Button>
          <Button type="submit" appearance="primary" disabled={busy || !allowed || !isDesktop}>
            {busy ? "正在准备…" : "创建并安装"}
          </Button>
        </div>
      </form>
    </>
  );
}
