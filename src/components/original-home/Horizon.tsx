"use client";

import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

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
export function Horizon({ compact, motion, surfaceRef }: {
  compact: boolean;
  motion: boolean;
  surfaceRef: RefObject<HTMLDivElement | null>;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const lightMast = useRef(false);
  useEffect(() => {
    const el = stage.current;
    const surface = surfaceRef.current;
    if (!el || !surface) return;
    el.style.removeProperty("--glint");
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
    const centre = () => el.style.removeProperty("--glint");
    const track = (e: PointerEvent) => {
      if (!motion || compact || e.pointerType === "touch" || window.scrollY + e.clientY > el.offsetHeight) {
        centre();
        return;
      }
      el.style.setProperty("--glint", (e.clientX / window.innerWidth * 74 - 37).toFixed(2) + "deg");
    };
    scroll();
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("pointermove", track, { passive: true });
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
    <div className={compact ? "horizon compact-sky" : "horizon"} ref={stage} data-motion={motion} aria-hidden="true">
      <div className="sky">
        <div className="glass-light"><div className="reflection"><i /></div></div>
      </div>
      <div className="afterglow" />
    </div>
  );
}
