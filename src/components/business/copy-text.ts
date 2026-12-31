export async function copyText(value: string, trigger: HTMLButtonElement) {
  const doc = trigger.ownerDocument;
  try {
    const clipboard = doc.defaultView?.navigator.clipboard;
    if (clipboard?.writeText) {
      await clipboard.writeText(value);
      return true;
    }
  } catch {
    // An embedded browser can expose the API but deny a write.
  }

  // HTTP on the local network may only support copying a selection. A modal
  // makes the rest of the document inert, so keep the selection inside it.
  if (!trigger.isConnected || !doc.execCommand) return false;
  const previous = doc.activeElement as HTMLElement | null;
  const input = doc.createElement("textarea");
  input.value = value;
  input.readOnly = true;
  input.style.cssText = "position:fixed;inset:0 auto auto 0;width:1px;height:1px;opacity:0;pointer-events:none";
  const container = trigger.closest("dialog[open]") ?? doc.body;
  container.append(input);
  try {
    input.focus({ preventScroll: true });
    input.select();
    return doc.execCommand("copy");
  } catch {
    return false;
  } finally {
    input.remove();
    previous?.focus?.({ preventScroll: true });
  }
}
