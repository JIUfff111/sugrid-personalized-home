"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { SessionUser } from "@/lib/auth";
import { postData, requestData, RequestError } from "@/lib/workspace-api";
import { allowedAddress, allowsEntry, landingPage, loginDestination, workspaceKey, type EntryKey } from "./home-entries";

type Session = { user: SessionUser; testMode: boolean };
type WorkspaceAuth = {
  user?: SessionUser;
  testMode: boolean;
  sessionKey?: string;
  target: string;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  canOpen: (key: EntryKey) => boolean;
};

const Context = createContext<WorkspaceAuth | null>(null);
export const useSession = () => useContext(Context)!;

function clearPages(key?: string) {
  try {
    if (key) sessionStorage.removeItem(key);
    else for (const name of Object.keys(sessionStorage)) {
      if (name.startsWith("sugrid.work-pages.v2.")) sessionStorage.removeItem(name);
    }
  } catch { /* Session storage is optional. */ }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const query = useSearchParams();
  const router = useRouter();
  const publicPage = pathname === "/login" || pathname === "/register";
  const [session, setSession] = useState<Session>();
  const [redirect, setRedirect] = useState("");
  const [problem, setProblem] = useState("");
  const [target, setTarget] = useState("/");
  const pending = useRef<AbortController | null>(null);
  const user = session?.user;
  const sessionKey = session && workspaceKey(session.user, session.testMode);
  const address = query.size ? `${pathname}?${query}` : pathname;

  const check = useCallback(async () => {
    pending.current?.abort();
    const abort = new AbortController();
    pending.current = abort;
    try {
      const current = await requestData<Session>("/api/auth/me", { signal: abort.signal });
      if (abort.signal.aborted) return;
      if (sessionKey && sessionKey !== workspaceKey(current.user, current.testMode)) {
        clearPages(sessionKey);
        setRedirect(landingPage(current.user));
        return;
      }
      setProblem("");
      setSession(previous => JSON.stringify(previous) === JSON.stringify(current) ? previous : current);
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error instanceof RequestError && [401, 403].includes(error.status)) {
        clearPages(sessionKey);
        const address = window.location.pathname + window.location.search;
        setRedirect(address === "/" || sessionKey ? "/login" : `/login?returnTo=${encodeURIComponent(address)}`);
      } else {
        setProblem("暂时无法验证登录状态");
      }
    }
  }, [sessionKey]);

  useEffect(() => {
    if (redirect) {
      // Flush private editor state and in-memory previews before changing identity.
      window.location.replace(redirect);
      return;
    }
    if (publicPage) return;
    const initial = !sessionKey ? window.setTimeout(check, 0) : undefined;
    const refresh = () => { if (document.visibilityState === "visible") void check(); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", refresh);
    window.addEventListener("account-updated", check);
    window.addEventListener("auth-session-invalid", check);
    return () => {
      pending.current?.abort();
      window.clearTimeout(initial);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("account-updated", check);
      window.removeEventListener("auth-session-invalid", check);
    };
  }, [check, sessionKey, redirect, publicPage]);

  useEffect(() => {
    if (user && !publicPage && !allowedAddress(user, address)) router.replace(landingPage(user));
  }, [user, address, publicPage, router]);

  async function login(username: string, password: string) {
    const current = await postData<Session>("/api/auth/login", { username, password });
    setTarget(loginDestination(current.user, new URLSearchParams(window.location.search)));
    setSession(current);
  }

  async function logout() {
    pending.current?.abort();
    await postData("/api/auth/logout");
    clearPages(sessionKey);
    setRedirect("/login");
  }

  const notice = problem && <div role="alert" className="session-warning">{problem}<button type="button" onClick={check}>重新连接</button></div>;
  if (redirect || (!publicPage && !user)) return <div className="session-wait" role="status">{notice || "正在验证登录状态…"}</div>;
  const canOpen = (key: EntryKey) => !!user && allowsEntry(user, key);
  return <Context value={{ user, testMode: !!session?.testMode, sessionKey, target, login, logout, canOpen }}>
    {notice}{children}
  </Context>;
}
