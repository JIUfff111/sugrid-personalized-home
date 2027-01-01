import { useId, useState, type ReactNode } from "react";
import { ActionDialog } from "./WorkControls";
import { useOperation } from "./use-operation";

export const field = (data: FormData, key: string) => String(data.get(key) || "").trim();

type Review = { data: FormData; payload: object };
type Props<T> = {
  path: string; method: "POST" | "PATCH" | "DELETE"; title: string; confirm?: string; summary: ReactNode;
  prepare: (data: FormData) => object | string; close: () => void; saved: (result: T) => void;
  wide?: boolean; focusFirstField?: boolean; beforeForm?: ReactNode; children?: ReactNode; review?: (data: FormData) => ReactNode; disabled?: boolean;
};

// Keep the exact values and version that were reviewed. A refreshed list or a
// delayed receipt must never silently change the subject of the submission.
export function OperationReview<T>({ path, method, title, confirm, summary, prepare, saved, close, wide, focusFirstField, beforeForm, children, review, disabled }: Props<T>) {
  const form = useId();
  const [draft, setDraft] = useState<Review>();
  const [error, setError] = useState("");
  const operation = useOperation<T>();
  const warning = draft ? operation.error : error;
  function cancel() {
    if (operation.locked) return;
    if (draft) setDraft(undefined);
    else close();
  }
  async function submit() {
    if (!draft) return;
    const result = await operation.submit(path, method, draft.payload);
    if (result) saved(result);
  }
  return <ActionDialog title={draft ? `核对信息 · ${title}` : title} onClose={cancel} wide={wide} focusFirstField={focusFirstField && !draft} footer={<>
    {warning && <p role="alert" className="svc-error">{warning}</p>}
    <button className="desk-secondary" type="button" onClick={cancel} disabled={operation.locked}>{draft ? "继续编辑" : "取消"}</button>
    {draft ? <button type="button" className="button button-primary work-action" onClick={submit} disabled={operation.busy}>
      {operation.busy ? "正在提交…" : operation.retrying ? "重试原请求" : confirm || (title.startsWith("确认") ? title : `确认${title}`)}
    </button> : <button type="submit" className="button button-primary work-action" form={form} disabled={disabled}>核对信息</button>}
  </>}>
    {summary}
    {beforeForm && <div hidden={!!draft}>{beforeForm}</div>}
    <form id={form} hidden={!!draft} autoComplete="off" onInput={() => { if (error) setError(""); }} onSubmit={event => {
      event.preventDefault();
      if (draft || disabled) return;
      const data = new FormData(event.currentTarget);
      const payload = prepare(data);
      if (typeof payload === "string") return setError(payload);
      setError("");
      operation.clearError();
      setDraft({ data, payload });
    }}>
      <div className="desk-fields svc-fields">{children}</div>
    </form>
    {draft && (review ? review(draft.data) : <dl className="desk-summary">
      {Array.from(draft.data).map(([label, value], index) => String(value).trim() &&
        <div key={index}><dt>{label}</dt><dd>{String(value).trim()}</dd></div>)}
    </dl>)}
  </ActionDialog>;
}
