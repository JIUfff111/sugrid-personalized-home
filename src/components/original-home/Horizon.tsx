"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import type { HorizonTransition } from "./arc-transition-state";
const query = "(prefers-reduced-motion: reduce)";
function watchPreference(change: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}
export function useMotionPreference() {
  return useSyncExternalStore(watchPreference, () => !window.matchMedia(query).matches, () => false);
}

/** A single specular reflection rotates about the centre of the glass sphere. */
export function Horizon({ compact, motion, transition }: {
  compact: boolean;
  motion: boolean;
  transition: HorizonTransition;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const reflection = useRef<HTMLDivElement>(null);
  const afterglow = useRef<HTMLDivElement>(null);
  const settled = transition === "direct" || transition === "complete";

  useEffect(() => {
    const glow = afterglow.current;
    if (compact || !settled || !glow) return;
    let previous = -1;
    const updateGlow = () => {
      const opacity = Math.min(1, Math.max(0, window.scrollY / 280));
      if (opacity === previous) return;
      glow.style.opacity = String(opacity);
      previous = opacity;
    };
    updateGlow();
    window.addEventListener("scroll", updateGlow, { passive: true });
    return () => window.removeEventListener("scroll", updateGlow);
  }, [compact, settled]);

  useEffect(() => {
    const el = stage.current;
    const spot = reflection.current;
    if (!motion || compact || !el || !spot) return;
    let height = el.offsetHeight;
    const resize = () => { height = el.offsetHeight; };
    const centre = () => { spot.style.removeProperty("--glint"); };
    const track = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.pageY > height) return centre();
      spot.style.setProperty("--glint", (event.clientX / window.innerWidth * 74 - 37).toFixed(2) + "deg");
    };
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", track, { passive: true });
    document.documentElement.addEventListener("pointerleave", centre);
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", track);
      document.documentElement.removeEventListener("pointerleave", centre);
      centre();
    };
  }, [motion, compact]);
  return (
    <div className={compact ? "horizon compact-sky" : "horizon"} ref={stage} data-motion={motion}
      data-horizon-transition={transition} aria-hidden="true">
      <div className="sky">
        {!settled && <svg className="arc-surface" viewBox="0 0 1440 640" preserveAspectRatio="none">
          <defs>
            <mask id="arc-surface-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="1440" height="640">
              <rect width="1440" height="640" fill="black" />
              <path className="arc-trace arc-trace-wide" d="M170 472 A598 598 0 0 1 1270 472"
                pathLength="1" fill="none" stroke="white" strokeLinecap="round" strokeDasharray="1" strokeDashoffset="1" />
              <path className="arc-trace arc-trace-narrow" d="M84 526 A636 419 0 0 1 1356 526"
                pathLength="1" fill="none" stroke="white" strokeLinecap="round" strokeDasharray="1" strokeDashoffset="1" />
            </mask>
          </defs>
          <image className="arc-image arc-image-wide" href="/optics/horizon.webp" width="1440" height="640"
            preserveAspectRatio="none" mask="url(#arc-surface-mask)" />
          <image className="arc-image arc-image-narrow" href="/optics/horizon-narrow.webp" width="1440" height="640"
            preserveAspectRatio="none" mask="url(#arc-surface-mask)" />
        </svg>}
        {!compact && <div className="glass-light"><div className="reflection" ref={reflection}><i /></div></div>}
      </div>
      {!compact && <div className="afterglow" ref={afterglow} />}
    </div>
  );
}
