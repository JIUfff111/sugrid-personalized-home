export function mastAppearance(scrollY: number, wasLight: boolean, business: boolean) {
  const fadeStart = 12;
  const fadeEnd = 200;
  const progress = Math.min(1, Math.max(0, (scrollY - fadeStart) / (fadeEnd - fadeStart)));
  // A small reversal should not restart the foreground colour transition.
  const light = scrollY >= 100 || (wasLight && scrollY > 82);
  if (!business) return { light, opacity: progress };

  // Keep the tabs legible when scrolling stops. CSS eases across the middle
  // tones together with the ink, rather than leaving pale text on pale glass.
  const opacity = light ? 0.72 + progress * 0.28 : progress * 0.28;
  return { light, opacity };
}
