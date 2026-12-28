import { useEffect, useState } from "react";
import { ActionDialog } from "../business/WorkControls";
import { useSession } from "./SessionProvider";
import { useWorkPages } from "./WorkPages";

export function LogoutDialog() {
  const { logout } = useSession();
  const { state } = useWorkPages();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const drafts = state.pages.filter(page => page.dirty || page.paused);
  useEffect(() => {
    const confirm = () => { setError(""); setOpen(true); };
    window.addEventListener("workspace-logout", confirm);
    return () => window.removeEventListener("workspace-logout", confirm);
  }, []);
  if (!open) return null;
  async function submit() {
    setBusy(true);
    try {
      await logout();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "退出失败，请重试");
      setBusy(false);
    }
  }
  return <ActionDialog title="退出当前账号？" onClose={() => { if (!busy) setOpen(false); }}>
    <p>{drafts.length ? `「${drafts.map(page => page.title).join("」、「")}」有未保存或暂放的内容，退出后将丢失。` : "退出后将关闭当前账号的工作页。"}</p>
    {error && <p role="alert">{error}</p>}
    <div className="session-actions">
      <button disabled={busy} onClick={() => setOpen(false)}>返回工作台</button>
      <button disabled={busy} className="button button-primary" onClick={submit}>{busy ? "正在退出…" : "确认退出"}</button>
    </div>
  </ActionDialog>;
}
