import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { requestData, RequestError } from "@/lib/workspace-api";
import { ActionDialog } from "./WorkControls";

export type AccountResult = { message: string; requiresLogin?: boolean };
type AccountRequest = { path: string; method: "POST" | "PATCH" | "DELETE"; fields?: Record<string, unknown> };

type Props = {
  title: string; submit: string; children: ReactNode; wide?: boolean;
  request: (form: FormData) => AccountRequest; close: () => void;
  saved: (result: AccountResult) => void; reload?: () => void;
};

export function PasswordFields({ create = false }: { create?: boolean }) {
  return <>
    <label>{create ? "初始密码" : "新密码"}<input name="newPassword" type="password" autoComplete="new-password"
      maxLength={200} placeholder="8–200 个字符" /></label>
    <label>确认密码<input name="confirmation" type="password" autoComplete="new-password" maxLength={200} placeholder="请再次输入" /></label>
  </>;
}

export function passwordValue(form: FormData) {
  const value = String(form.get("newPassword") || "");
  if (value.length < 8 || value.length > 200) throw new Error("密码需为 8–200 个字符");
  if (value !== form.get("confirmation")) throw new Error("两次输入的密码不一致");
  return value;
}

// Password fields stay in this form only. Never include them in a review summary or a work-page URL.
export function AccountDialog({ title, submit, children, wide, request, close, saved, reload }: Props) {
  const formId = useId();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [stale, setStale] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || stale) return;
    sending.current = true;
    setProblem("");
    try {
      const { path, method, fields } = request(new FormData(event.currentTarget));
      setBusy(true);
      const result = await requestData<AccountResult>(path, { method, headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(30_000), body: JSON.stringify(fields) });
      saved(result);
    } catch (error) {
      const status = error instanceof RequestError ? error.status : undefined;
      const details = error instanceof RequestError ? error.details as { kind?: string } | undefined : undefined;
      setStale(!!reload && (status === 404 || details?.kind === "stale_account"));
      setProblem(status === 0 || status && status >= 500 ? "尚未收到保存结果，请重新读取账号资料核对" : error instanceof Error ? error.message : "操作失败，请重试");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return <ActionDialog title={title} wide={wide} onClose={() => !busy && close()} footer={<>
    {problem && <p role="alert" className="svc-error">{problem}</p>}
    <button type="button" className="desk-secondary" disabled={busy} onClick={close}>取消</button>
    {stale ? <button type="button" className="button button-primary work-action" onClick={reload}>重新读取</button>
      : <button type="submit" form={formId} className="button button-primary work-action" disabled={busy}>{busy ? "正在提交…" : submit}</button>}
  </>}>
    <form id={formId} noValidate onSubmit={save} autoComplete="off" onInput={() => !stale && setProblem("")}>
      <fieldset disabled={busy} className="desk-fields">{children}</fieldset>
    </form>
  </ActionDialog>;
}
