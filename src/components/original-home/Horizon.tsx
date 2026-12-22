"use client";

import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import type { HorizonTransition } from "./arc-transition-state";
const query = "(prefers-reduced-motion: reduce)";
const mastFadeStart = 12;
const mastFadeEnd = 200;
const mastDarkInkStart = 100;
const mastLightInkStart = 82;
function watchPreference(change: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}
export function useMotionPreference() {
  return useSyncExternalStore(watchPreference, () => !window.matchMedia(query).matches, () => false);
}

/** A single specular reflection rotates about the centre of the glass sphere. */
export function Horizon({ compact, motion, surfaceRef, transition }: {
  compact: boolean;
  motion: boolean;
  surfaceRef: RefObject<HTMLDivElement | null>;
  transition: HorizonTransition;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const lightMast = useRef(false);
  useEffect(() => {
    const el = stage.current;
    const surface = surfaceRef.current;
    if (!el || !surface) return;
    const scroll = () => {
      const position = window.scrollY;
      const ratio = Math.min(1, Math.max(0, position / 280));
      const mast = Math.min(1, Math.max(0, (position - mastFadeStart) / (mastFadeEnd - mastFadeStart)));
      el.style.setProperty("--wash", String(ratio));
      surface.style.setProperty("--mast-scroll-target", String(mast));

      // Keep a short overlap so small scroll reversals cannot restart the color fade.
      if (position >= mastDarkInkStart) lightMast.current = true;
      else if (position <= mastLightInkStart) lightMast.current = false;
      surface.toggleAttribute("data-mast-light", lightMast.current);
    };
    const track = (e: PointerEvent) => {
      if (!motion || compact || e.pointerType === "touch" || window.scrollY + e.clientY > el.offsetHeight) {
        el.style.removeProperty("--glint");
        return;
      }
      el.style.setProperty("--glint", (e.clientX / window.innerWidth * 74 - 37).toFixed(2) + "deg");
    };
    scroll();
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("pointermove", track, { passive: true });
    const centre = () => el.style.removeProperty("--glint");
    document.documentElement.addEventListener("pointerleave", centre);

    return () => {
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("pointermove", track);
      document.documentElement.removeEventListener("pointerleave", centre);
      surface.style.removeProperty("--mast-scroll-target");
      surface.removeAttribute("data-mast-light");
    };
  }, [motion, compact, surfaceRef]);
  return (
    <div className={compact ? "horizon compact-sky" : "horizon"} ref={stage} data-motion={motion}
      data-horizon-transition={transition} aria-hidden="true">
      <div className="sky">
        <svg className="arc-surface" viewBox="0 0 1440 640" preserveAspectRatio="none">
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
        </svg>
        <div className="glass-light"><div className="reflection"><i /></div></div>
      </div>
      <div className="afterglow" />
    </div>
  );
}
