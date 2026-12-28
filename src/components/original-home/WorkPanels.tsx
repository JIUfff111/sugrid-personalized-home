"use client";

import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { Activity, memo, useLayoutEffect, useRef, ViewTransition, type ReactNode } from "react";
import { allowedAddress, landingPage, workTarget } from "./home-entries";
import { useSession } from "./SessionProvider";
import { PageRoute } from "./page-route";
import { useWorkPages } from "./WorkPages";
import { visitPage, type WorkPage } from "./work-pages";

const BusinessPage = dynamic(() => import("../business/BusinessPage").then(module => module.PageContent));

// Activity keeps DOM inputs and table scrolling intact. The window scroll and
// focus are shared by the entire document, so restore them on reactivation.
export function PagePosition({ children }: { children: ReactNode }) {
  const top = useRef(0);
  const field = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const position = top.current;
    function restore() {
      window.scrollTo({ top: position, behavior: "instant" });
      if (!document.querySelector("dialog[open]")) field.current?.focus({ preventScroll: true });
    }
    restore();
    const frame = requestAnimationFrame(restore);
    const remember = () => { top.current = window.scrollY; };
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", remember);
    };
  }, []);

  // Separate snapshots keep tall and short sheets at their own scroll positions.
  return <ViewTransition default="none" enter="work-panel" exit="work-panel">
    <div onFocusCapture={event => {
      if (event.target.matches("input:not([type=checkbox]), textarea") && !event.target.closest("dialog")) field.current = event.target;
    }}>{children}</div>
  </ViewTransition>;
}

const Panel = memo(function Panel({ page, switchPage }: { page: WorkPage; switchPage: () => void }) {
  const params = new URLSearchParams(page.href.split("?")[1]);
  return <PageRoute value={{ page, params, switchPage }}>
    <PagePosition><BusinessPage /></PagePosition>
  </PageRoute>;
});

export function WorkPanels({ switchPage }: { switchPage: () => void }) {
  const path = usePathname();
  const query = useSearchParams().toString();
  const { user } = useSession();
  const address = query ? `${path}?${query}` : path;
  const href = user && !allowedAddress(user, address) ? landingPage(user) : address;
  const { state, navigate } = useWorkPages();
  const { pages, current } = visitPage(state, workTarget(href));
  useLayoutEffect(() => navigate(href), [href, navigate]);

  return pages.toSorted((a, b) => a.position - b.position).map(page => page.mounted && user && allowedAddress(user, page.href) && <Activity key={page.position} mode={page.id === current ? "visible" : "hidden"}>
    <Panel page={page} switchPage={switchPage} />
  </Activity>);
}
