import type { MouseEvent, PointerEvent } from "react";

// A drag from an input to the backdrop can synthesize a click on the dialog.
// Check both endpoints, including the coordinates of clicks on the frame itself.
function isBackdropPress(event: MouseEvent<HTMLDialogElement>) {
  if (event.button !== 0 || event.target !== event.currentTarget) return false;
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
  const bounds = event.currentTarget.getBoundingClientRect();
  return event.clientX < bounds.left || event.clientX >= bounds.right ||
    event.clientY < bounds.top || event.clientY >= bounds.bottom;
}

export function createBackdropGesture() {
  let press: number | null = null;
  let released = false;
  return {
    onPointerDown(event: PointerEvent<HTMLDialogElement>) {
      press = isBackdropPress(event) ? event.pointerId : null;
      released = false;
    },
    onPointerCancel() {
      press = null;
      released = false;
    },
    onPointerUp(event: PointerEvent<HTMLDialogElement>) {
      released = press === event.pointerId && isBackdropPress(event);
      press = null;
    },
    isClick(event: MouseEvent<HTMLDialogElement>) {
      const outside = released && isBackdropPress(event);
      released = false;
      return outside;
    },
  };
}
