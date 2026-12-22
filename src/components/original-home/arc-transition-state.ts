export type HorizonTransition = "waiting" | "draw" | "settle" | "reveal" | "complete" | "direct";
type LogoPhase = "login" | "arrive" | "play" | "dock" | "home";

const motionEndByPhase: Partial<Record<HorizonTransition, { animationName: string; nextPhase: HorizonTransition }>> = {
  draw: { animationName: "arc-draw", nextPhase: "settle" },
  settle: { animationName: "arc-fill", nextPhase: "reveal" },
};
const revealEndAnimation = "arc-reveal-finish";

export function advanceAfterLogo(transition: HorizonTransition, logoPhase: LogoPhase): HorizonTransition {
  return transition === "waiting" && logoPhase === "home" ? "draw" : transition;
}

export function advanceAfterMotion(transition: HorizonTransition, animationName: string): HorizonTransition {
  if (transition === "reveal" && animationName === revealEndAnimation) return "complete";
  const motionEnd = motionEndByPhase[transition];
  return motionEnd?.animationName === animationName ? motionEnd.nextPhase : transition;
}
