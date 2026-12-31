import assert from "node:assert/strict";
import test from "node:test";
import { copyText } from "../src/components/business/copy-text.ts";

test("the clipboard receives the original identifier including leading zeroes, case and punctuation", async () => {
  let copied;
  const clipboard = { writeText: async value => { copied = value; } };
  const trigger = { ownerDocument: { defaultView: { navigator: { clipboard } } } };
  assert.equal(await copyText("00Ab-12/3", trigger), true);
  assert.equal(copied, "00Ab-12/3");
});

function selectionFixture({ modal, clipboard, result }) {
  const calls = [];
  const container = { append: input => calls.push([modal ? "dialog" : "body", input.value]) };
  const input = {
    style: {}, focus: () => calls.push("focus"), select: () => calls.push("select"), remove: () => calls.push("remove"),
  };
  const ownerDocument = {
    defaultView: { navigator: { clipboard } }, body: modal ? null : container,
    activeElement: { focus: options => calls.push(["restore", options.preventScroll]) },
    createElement: tag => { assert.equal(tag, "textarea"); return input; },
    execCommand(command) {
      calls.push(command);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return { calls, trigger: { isConnected: true, ownerDocument, closest: selector => modal && selector === "dialog[open]" ? container : null } };
}

test("HTTP and denied writes use the active document or dialog selection and restore focus", async () => {
  for (const modal of [false, true]) {
    const clipboard = modal ? { writeText: async () => { throw Error("Denied"); } } : undefined;
    const { calls, trigger } = selectionFixture({ modal, clipboard, result: true });
    assert.equal(await copyText("SN-001", trigger), true);
    assert.deepEqual(calls, [[modal ? "dialog" : "body", "SN-001"], "focus", "select", "copy", "remove", ["restore", true]]);
  }
});

test("a blocked copy falls back to manual selection and removes the temporary field", async () => {
  for (const result of [false, Error("Blocked")]) {
    const { calls, trigger } = selectionFixture({ result });
    assert.equal(await copyText("SC-0001", trigger), false);
    assert.deepEqual(calls.slice(-2), ["remove", ["restore", true]]);
  }
});
