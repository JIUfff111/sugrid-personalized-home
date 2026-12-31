"use client";

import { useLayoutEffect, useRef, useState, type AnimationEvent, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, UserRound } from "lucide-react";
import Link from "next/link";
import { postData } from "@/lib/workspace-api";
import { useSession } from "../original-home/SessionProvider";
import { OrbitField } from "./OrbitField";
import { SongchengLogo } from "./SongchengLogo";

export type EntryPhase = "login" | "arrive" | "play" | "dock" | "home";
type EntryProps = { phase: EntryPhase; onPhase: (phase: EntryPhase) => void; forceMotion?: boolean; register?: boolean };

function RegistrationForm() {
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || review) return;
    const fields = new FormData(event.currentTarget);
    const username = String(fields.get("username")).trim();
    const password = String(fields.get("password"));
    const realName = String(fields.get("realName")).trim();
    if (!username || !password) return setError("请输入账号和密码");
    if (password !== fields.get("confirm")) return setError("两次输入的密码不一致");
    setBusy(true);
    try {
      await postData("/api/auth/register", { username, password, realName });
      setReview(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "申请提交失败，请重试");
    } finally {
      setBusy(false);
    }
  }
  return <form className="login-panel registration" onSubmit={submit} onInput={() => setError("")}>
    <div className="login-title"><span className="login-kicker">SUGRID</span><h1>申请工作台账号</h1></div>
    {review ? <p role="status">申请已提交，管理员审核通过后即可登录。</p> : <>
      <label htmlFor="new-user">账号</label>
      <div className="login-input"><UserRound size={18} /><input id="new-user" name="username" autoComplete="username" placeholder="请输入账号" /></div>
      <label htmlFor="new-name">姓名</label>
      <div className="login-input"><UserRound size={18} /><input id="new-name" name="realName" autoComplete="name" placeholder="请输入姓名" /></div>
      <label htmlFor="new-pass">密码</label>
      <div className="login-input"><LockKeyhole size={18} /><input id="new-pass" name="password" type="password" autoComplete="new-password" placeholder="至少 8 个字符" /></div>
      <label htmlFor="new-confirm">确认密码</label>
      <div className="login-input"><LockKeyhole size={18} /><input id="new-confirm" name="confirm" type="password" autoComplete="new-password" placeholder="再次输入密码" /></div>
      {error && <div className="login-error" role="alert">{error}</div>}
      <button type="submit" disabled={busy} className="login-submit">{busy ? "正在提交…" : "提交申请"}<ArrowRight size={18} /></button>
    </>}
    <p className="login-hint"><Link href="/login">返回登录</Link></p>
  </form>;
}

function LoginForm({ onEnter }: { onEnter: () => void }) {
  const { login } = useSession();
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState("");
  const account = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!account.current?.value.trim()) {
      setError("请输入账号");
      account.current?.focus();
    } else if (!password.current?.value) {
      setError("请输入密码");
      password.current?.focus();
    } else {
      setBusy(true);
      try {
        await login(account.current.value.trim(), password.current.value);
        onEnter();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "登录失败，请重试");
        setBusy(false);
        password.current?.focus();
      }
    }
  };
  return (
    <form id="workspace-login" className="login-panel" method="post" action="/api/auth/login"
      autoComplete="on" onSubmit={submit} onInput={() => setError("")}>
      <div className="login-title">
        <span className="login-kicker">SUGRID</span>
        <h1>溯格库存工作台</h1>
      </div>
      <label htmlFor="entry-user">账号</label>
      <div className="login-input">
        <UserRound size={19} aria-hidden="true" />
        <input ref={account} id="entry-user" name="username" autoComplete="username" readOnly={busy} placeholder="请输入账号" spellCheck={false} autoCapitalize="none" aria-required="true" />
      </div>
      <label htmlFor="entry-password">密码</label>
      <div className="login-input">
        <LockKeyhole size={18} aria-hidden="true" />
        <input ref={password} id="entry-password" name="password" readOnly={busy} type={reveal ? "text" : "password"} autoComplete="current-password" placeholder="请输入密码" aria-required="true" />
        <button className="login-eye" type="button" aria-label={reveal ? "隐藏密码" : "显示密码"} onClick={() => setReveal(!reveal)}>
          {reveal ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      </div>
      <div className="login-error" role="alert">{error}</div>
      <button className="login-submit" type="submit" disabled={busy}>{busy ? "正在登录…" : "登录"}<ArrowRight aria-hidden="true" size={20} /></button>
      <p className="login-hint"><Link href="/register" aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>申请账号</Link></p>
    </form>
  );
}

// Each move uses the same SVG. The empty layout slots follow breakpoints even during playback.
function projection(from: DOMRect, to: DOMRect) {
  const dx = to.left + to.width / 2 - from.left - from.width / 2;
  const dy = to.top + to.height / 2 - from.top - from.height / 2;
  return `translate3d(${dx}px, ${dy}px, 0) scale(${to.width / from.width})`;
}

export function CompanyEntry({ phase, onPhase, forceMotion = false, register }: EntryProps) {
  const dock = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLDivElement>(null);
  const center = useRef<HTMLDivElement>(null);
  const artwork = useRef<HTMLDivElement>(null);
  const startBox = useRef<DOMRect | null>(null);
  const inMotion = phase !== "login" && phase !== "home";

  useLayoutEffect(() => {
    if (!inMotion) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reduce = () => { if (!forceMotion && media.matches) onPhase("home"); };
    const measure = () => {
      const frame = center.current!.getBoundingClientRect();
      const style = artwork.current!.style;
      style.setProperty("--from-slot", projection(frame, startBox.current!));
      style.setProperty("--to-slot", projection(frame, dock.current!.getBoundingClientRect()));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(center.current!);
    observer.observe(dock.current!);
    media.addEventListener("change", reduce);
    window.addEventListener("resize", measure);
    return () => {
      media.removeEventListener("change", reduce);
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, [forceMotion, inMotion, onPhase]);

  function advance(event: AnimationEvent) {
    if (phase === "arrive" && event.animationName === "sc-arrive") onPhase("play");
    if (phase === "play" && event.animationName === "sc-sweep") onPhase("dock");
    if (phase === "dock" && event.animationName === "sc-dock") onPhase("home");
  }

  function enter() {
    if (phase !== "login" || startBox.current) return;
    // Capture the scrolled origin before hiding the keyboard and locking the form.
    startBox.current = origin.current!.getBoundingClientRect();
    // Reloading a scrolled inventory list can restore its offset behind the fixed login page.
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    onPhase(reduceMotion && !forceMotion ? "home" : "arrive");
  }

  return (
    <div className="company-dock" ref={dock} data-force-motion={forceMotion ? "true" : undefined}>
      <div className="entry-scene">
        {phase !== "home" && <>
          <OrbitField />
          <div className="entry-center" ref={center} aria-hidden="true" />
        </>}
        <div className="entry-grid">
          <div className="entry-origin" ref={origin}>
            <div className="entry-mark" ref={artwork} onAnimationEnd={advance}>
              <SongchengLogo />
            </div>
          </div>
          {phase !== "home" && <div className="login-wrap" inert={inMotion}>
            {register ? <RegistrationForm /> : <LoginForm onEnter={enter} />}
          </div>}
        </div>
      </div>
    </div>
  );
}
