import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bell, ChevronRight, Laptop, LogOut, Search, Smartphone, Tablet, X } from "lucide-react";
import type { AlertsData } from "@/modules/dashboard/alerts";
import type { InventoryData } from "@/modules/inventory/read";
import { allowedAddress, allApps, entries, entryHref, groups, type OverlayKey } from "./home-entries";
import { useWorkPages } from "./WorkPages";
import { useSession } from "./SessionProvider";
import { useWarehouses, useWorkspaceData } from "./use-workspace-data";
import { IntentLink } from "./IntentLink";

const titles = { apps: allApps.label, search: "搜索设备", alerts: "业务提醒" };

function DeviceLookup({ onClose, warehouse }: { onClose: () => void; warehouse: string }) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const selected = useWarehouses().find(row => row.id === warehouse);
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(query.trim()), 170);
    return () => window.clearTimeout(timer);
  }, [query]);
  const params = new URLSearchParams({ status: "all", search: term, pageSize: "20" });
  if (selected) params.set("warehouseId", selected.id);
  const { data, error, retry, loading } = useWorkspaceData<InventoryData>(`/api/inventory?${params}`);
  const results = query.trim() === term ? data?.items ?? [] : [];
  const router = useRouter();
  const link = (id: string) => entryHref("devices", { inventoryId: id, warehouseId: selected?.id || "" });
  return (
    <>
      <form className="lookup-field" role="search" onSubmit={event => {
        event.preventDefault();
        if (!results.length) return;
        onClose();
        router.push(link(results[0].id));
      }}>
        <Search size={18} aria-hidden="true" />
        <input ref={field} value={query} onChange={event => setQuery(event.target.value)}
          aria-label="搜索型号、序列号或编号" placeholder="搜型号、编号或 SN" autoComplete="off" />
        {query && <button type="button" className="search-clear" aria-label="清空搜索" onClick={() => {
          setQuery("");
          field.current?.focus();
        }}><X size={16} /></button>}
      </form>
      <div className="device-results">
        {loading || query.trim() !== term ? <p role="status">正在查找设备…</p> : error ? <p role="alert">{error} <button onClick={retry}>重试</button></p>
          : !results.length && <p role="status">{query.trim() ? "没有匹配的设备，请换个型号、编号或 SN。" : "当前范围暂无设备"}</p>}
        {results.map(item => {
          const Icon = item.type === "手机" ? Smartphone : item.type === "平板电脑" ? Tablet : Laptop;
          return <IntentLink className="entry-line" key={item.id} href={link(item.id)} onNavigate={onClose}>
            <Icon size={21} aria-hidden="true" />
            <span>{item.model}<small>{[item.code, `SN ${item.sn}`, item.warehouse, item.destination].filter(Boolean).join(" · ")}</small></span>
            <ChevronRight size={16} aria-hidden="true" />
          </IntentLink>;
        })}
      </div>
    </>
  );
}

export function EntryDialog({ current, warehouse, switching, reminders, onClose }: {
  current: OverlayKey; warehouse: string; switching?: boolean; onClose: () => void;
  reminders: ReturnType<typeof useWorkspaceData<AlertsData>>;
}) {
  const { user, canOpen, testMode } = useSession();
  const scope = useWarehouses().find(item => item.id === warehouse)?.id;
  const available = groups.map(group => ({ ...group, items: group.items.filter(canOpen) })).filter(group => group.items.length);
  const alerts = reminders.data?.items.filter(item => user && allowedAddress(user, item.href)) ?? [];
  const dialog = useRef<HTMLDialogElement>(null);
  const { resume, pause, state } = useWorkPages();
  function leave(href: string) {
    if (switching && href !== state.pages[0]?.href) pause();
    onClose();
  }
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const input = element.querySelector("input");
    if (input) element.style.setProperty("--lookup-height", `${element.offsetHeight}px`);
    const target = input ?? element.querySelector("h2");
    target?.focus({ preventScroll: true });
    return () => element.close();
  }, []);

  async function dismiss() {
    const element = dialog.current!;
    if (element.dataset.closing) return;
    element.dataset.closing = "true";
    await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
    if (element.open) onClose();
  }

  return (
    <dialog ref={dialog} className="home-dialog" aria-labelledby="entry-title" data-panel={current}
      onCancel={event => { event.preventDefault(); dismiss(); }}
      onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
      <div className="entry-heading">
        {current === "alerts" && <Bell size={23} aria-hidden="true" />}
        <h2 id="entry-title" tabIndex={-1}>{switching ? "切换工作页" : titles[current]}</h2>
        {testMode && <small>测试环境</small>}
        <button type="button" className="icon-button" aria-label="关闭" onClick={dismiss}><X size={19} /></button>
      </div>
      <div className="dialog-content">
        {switching && <nav className="work-resume" aria-label="已打开的工作页">
          {user?.role === "admin" && <IntentLink href="/" onNavigate={() => leave("/")}>经营总览</IntentLink>}
          {state.pages.slice(1).map(page => <IntentLink key={page.id} href={page.href} onNavigate={() => leave(page.href)}>
            {page.title}
          </IntentLink>)}
        </nav>}
        {current === "apps" ? (
          <nav className="application-directory" aria-label="全部应用">
            {available.map(({ title, icon: Icon, items }) => (
              <section key={title} className="application-group">
                <h3><Icon size={19} aria-hidden="true" />{title}</h3>
                <div>
                  {items.map(key => (
                    <IntentLink key={key} href={resume(key, scope)} onNavigate={() => leave(resume(key, scope))}>
                      {entries[key].label}<ChevronRight size={15} aria-hidden="true" />
                    </IntentLink>
                  ))}
                </div>
              </section>
            ))}
          </nav>
        ) : current === "search" ? <DeviceLookup warehouse={warehouse} onClose={onClose} /> : reminders.loading ? <p role="status">正在读取业务提醒…</p>
          : reminders.error ? <p role="alert">{reminders.error} <button onClick={reminders.retry}>重新加载</button></p>
          : !alerts.length ? <p className="dashboard-empty" role="status">当前没有业务提醒</p> : alerts.map(({ id, title, detail, href }) => (
          <IntentLink className="entry-line" key={id} href={href} onNavigate={onClose}>
            <Bell size={20} aria-hidden="true" /><span>{title}<small>{detail}</small></span><ChevronRight size={16} aria-hidden="true" />
          </IntentLink>
        ))}
        {current === "apps" && !switching && <footer className="session-actions">
          <IntentLink href="/settings/account" onNavigate={onClose}>{user?.realName || user?.username}</IntentLink>
          <button type="button" onClick={() => { onClose(); window.dispatchEvent(new Event("workspace-logout")); }}><LogOut size={16} />退出登录</button>
        </footer>}
      </div>
    </dialog>
  );
}
