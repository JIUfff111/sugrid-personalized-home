"use client";

import { useLayoutEffect, useRef, useState, type AnimationEvent, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, UserRound } from "lucide-react";
import Link from "next/link";
import { OrbitField } from "./OrbitField";
import { SongchengLogo } from "./SongchengLogo";

export type EntryPhase = "login" | "arrive" | "play" | "dock" | "home";
type EntryProps = { phase: EntryPhase; onPhase: (phase: EntryPhase) => void; forceMotion?: boolean; register?: boolean };

function RegistrationForm() {
  const [review, setReview] = useState(false);
  return <form className="login-panel registration" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    setReview(true);
  }}>
    <div className="login-title"><span className="login-kicker">SUGRID</span><h1>申请工作台账号</h1></div>
    {review ? <p role="status">待管理员审核 · 申请状态预览</p> : <>
      <label htmlFor="new-user">账号</label>
      <div className="login-input"><UserRound size={18} /><input id="new-user" placeholder="请输入账号" /></div>
      <label htmlFor="new-name">姓名</label>
      <div className="login-input"><UserRound size={18} /><input id="new-name" placeholder="请输入姓名" /></div>
      <label htmlFor="new-pass">密码</label>
      <div className="login-input"><LockKeyhole size={18} /><input id="new-pass" type="password" autoComplete="new-password" placeholder="演示密码" /></div>
      <label htmlFor="new-confirm">确认密码</label>
      <div className="login-input"><LockKeyhole size={18} /><input id="new-confirm" type="password" autoComplete="new-password" placeholder="再次输入演示密码" /></div>
      <button type="submit" className="login-submit">预览申请<ArrowRight size={18} /></button>
    </>}
    <p className="login-hint"><Link href="/">返回登录</Link></p>
  </form>;
}

function LoginForm({ onEnter }: { onEnter: () => void }) {
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState("");
  const account = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!account.current?.value.trim()) {
      setError("请输入账号");
      account.current?.focus();
    } else if (!password.current?.value.trim()) {
      setError("请输入密码");
      password.current?.focus();
    } else {
      onEnter();
    }
  };
  return (
    <form className="login-panel" onSubmit={submit} autoComplete="off" onInput={() => setError("")}>
      <div className="login-title">
        <span className="login-kicker">SUGRID</span>
        <h1>溯格库存工作台</h1>
      </div>
      <label htmlFor="entry-user">账号</label>
      <div className="login-input">
        <UserRound size={19} aria-hidden="true" />
        <input ref={account} id="entry-user" defaultValue="preview-user" placeholder="请输入账号" spellCheck={false} autoCapitalize="none" aria-required="true" />
      </div>
      <label htmlFor="entry-password">密码</label>
      <div className="login-input">
        <LockKeyhole size={18} aria-hidden="true" />
        <input ref={password} id="entry-password" type={reveal ? "text" : "password"} defaultValue="preview123" autoComplete="new-password" placeholder="请输入密码" aria-required="true" />
        <button className="login-eye" type="button" aria-label={reveal ? "隐藏密码" : "显示密码"} onClick={() => setReveal(!reveal)}>
          {reveal ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      </div>
      <div className="login-error" role="alert">{error}</div>
      <button className="login-submit" type="submit">登录<ArrowRight aria-hidden="true" size={20} /></button>
      <p className="login-hint">演示环境 · 任意账号可预览　<Link href="/register">申请账号</Link></p>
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
  const glint = useRef<HTMLElement>(null);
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
      <div className="entry-scene" onPointerMove={phase === "login" ? event => {
        if (event.pointerType === "touch") return;
        glint.current?.style.setProperty("--entry-glint", `${(event.clientX / innerWidth - .5) * 32}vw`);
      } : undefined}>
        {phase !== "home" && <>
          <div className="entry-light" aria-hidden="true"><div className="entry-field"><OrbitField/><i ref={glint} /></div></div>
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
