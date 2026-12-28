import assert from "node:assert/strict";
import test from "node:test";
import { advanceAfterLogo, advanceAfterMotion } from "../src/components/original-home/arc-transition-state.ts";

test("dawn light events never advance the login or interrupt the homepage reveal", () => {
  const lights = ["dawn-rise", "dawn-bloom", "dawn-reflect", "dawn-mist", "dawn-glint", "dawn-tint"];
  for (const stage of ["waiting", "draw", "settle", "reveal", "complete", "direct"]) {
    for (const light of lights) assert.equal(advanceAfterMotion(stage, light), stage);
  }
});

test("the arc starts after the logo reaches home", () => {
  assert.equal(advanceAfterLogo("waiting", "dock"), "waiting");
  assert.equal(advanceAfterLogo("waiting", "home"), "draw");
  assert.equal(advanceAfterLogo("direct", "home"), "direct");
});

test("arc drawing and surface landing advance in order", () => {
  assert.equal(advanceAfterMotion("draw", "arc-fill"), "draw");
  assert.equal(advanceAfterMotion("draw", "arc-draw"), "settle");
  assert.equal(advanceAfterMotion("settle", "arc-draw"), "settle");
  assert.equal(advanceAfterMotion("settle", "arc-fill"), "reveal");
});

test("the reveal finishes only after its timeline marker while direct home stays unchanged", () => {
  assert.equal(advanceAfterMotion("reveal", "controls-in"), "reveal");
  assert.equal(advanceAfterMotion("reveal", "navigation-in"), "reveal");
  assert.equal(advanceAfterMotion("reveal", "arc-reveal-finish"), "complete");
  assert.equal(advanceAfterMotion("complete", "navigation-in"), "complete");
  assert.equal(advanceAfterMotion("direct", "arc-draw"), "direct");
});
