import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { Bell, ChevronRight, Search, X } from "lucide-react";
import { alerts, allApps, entries, entryHref, groups, type OverlayKey } from "./home-entries";
import { useWorkPages } from "./WorkPages";
import { findDevices } from "./inventory-totals";
import { IntentLink } from "./IntentLink";

const titles = { apps: allApps.label, search: "搜索设备", alerts: "业务提醒" };

function DeviceLookup({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const results = findDevices(query, "", true);
  const router = useRouter();
  return (
    <>
      <form className="lookup-field" role="search" onSubmit={event => {
        event.preventDefault();
        if (!results.length) return;
        onClose();
        router.push(entryHref("devices", { inventoryId: results[0].code }));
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
        {results.length === 0 && <p role="status">没有匹配的设备，请换个型号、编号或 SN。</p>}
        {results.map(item => (
          <IntentLink className="entry-line" key={item.code} href={entryHref("devices", { inventoryId: item.code })} onNavigate={onClose}>
            <item.icon size={21} aria-hidden="true" />
            <span>{item.model}<small>{item.code} · SN {item.sn} · {item.destination}</small></span>
            <ChevronRight size={16} aria-hidden="true" />
          </IntentLink>
        ))}
      </div>
    </>
  );
}

export function EntryDialog({ current, warehouse, switching, onClose }: {
  current: OverlayKey; warehouse: string; switching?: boolean; onClose: () => void;
}) {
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
        {current !== "apps" && <small>演示数据</small>}
        <button type="button" className="icon-button" aria-label="关闭" onClick={dismiss}><X size={19} /></button>
      </div>
      <div className="dialog-content">
        {switching && <nav className="work-resume" aria-label="已打开的工作页">
          <IntentLink href="/original-home" onNavigate={() => leave("/original-home")}>经营总览</IntentLink>
          {state.pages.slice(1).map(page => <IntentLink key={page.id} href={page.href} onNavigate={() => leave(page.href)}>
            {page.title}
          </IntentLink>)}
        </nav>}
        {current === "apps" ? (
          <nav className="application-directory" aria-label="全部应用">
            {groups.map(({ title, icon: Icon, items }) => (
              <section key={title} className="application-group">
                <h3><Icon size={19} aria-hidden="true" />{title}</h3>
                <div>
                  {items.map(key => (
                    <IntentLink key={key} href={resume(key, warehouse)} onNavigate={() => leave(resume(key, warehouse))}>
                      {entries[key].label}<ChevronRight size={15} aria-hidden="true" />
                    </IntentLink>
                  ))}
                </div>
              </section>
            ))}
          </nav>
        ) : current === "search" ? <DeviceLookup onClose={onClose} /> : alerts.map(({ icon: Icon, title, detail, target, params }) => (
          <IntentLink className="entry-line" key={title} href={entryHref(target, params)} onNavigate={onClose}>
            <Icon size={20} aria-hidden="true" /><span>{title}<small>{detail}</small></span><ChevronRight size={16} aria-hidden="true" />
          </IntentLink>
        ))}
      </div>
    </dialog>
  );
}
