import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { GitHubConnectionStatus } from "./GitHubConnection";

const source = ts.createSourceFile(
  "IntegratedApp.tsx",
  readFileSync(new URL("./IntegratedApp.tsx", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
let initialStatusEffect = "";
function findStatusEffect(node: ts.Node) {
  if (
    ts.isCallExpression(node) &&
    node.expression.getText(source) === "useEffect" &&
    node.arguments[0]?.getText(source).includes("githubApi.status()")
  ) {
    initialStatusEffect = node.arguments[0].getText(source);
  }
  ts.forEachChild(node, findStatusEffect);
}
findStatusEffect(source);
assert.ok(initialStatusEffect, "the startup connection status effect must be exercised");

function startStatusRead() {
  let resolve!: (value: GitHubConnectionStatus) => void;
  let reject!: (reason: Error) => void;
  const pending = new Promise<GitHubConnectionStatus>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  const requestId = { current: 0 };
  const accepted: GitHubConnectionStatus[] = [];
  const errors: string[] = [];
  const effect = runInNewContext(`(${initialStatusEffect})`, {
    githubRequestId: requestId,
    githubApi: { status: () => pending },
    acceptGithubConnection: (next: GitHubConnectionStatus) => accepted.push(next),
    setError: (message: string) => errors.push(message),
    errorText: (reason: Error) => reason.message,
  }) as () => () => void;
  const cleanup = effect();
  return { resolve, reject, requestId, accepted, errors, cleanup };
}

const disconnected = { connected: false, login: null };

test("startup GitHub status applies while its connection revision remains current", async () => {
  const read = startStatusRead();
  read.resolve(disconnected);
  await new Promise(setImmediate);
  assert.deepEqual(read.accepted, [disconnected]);
  assert.deepEqual(read.errors, []);
});

test("a late startup status or failure cannot overwrite a later connection change", async () => {
  for (const failed of [false, true]) {
    const read = startStatusRead();
    read.requestId.current++;
    if (failed) read.reject(new Error("旧状态读取失败"));
    else read.resolve(disconnected);
    await new Promise(setImmediate);
    assert.deepEqual(read.accepted, []);
    assert.deepEqual(read.errors, []);
  }
});

test("unmounting the app suppresses pending GitHub status success and failure", async () => {
  for (const failed of [false, true]) {
    const read = startStatusRead();
    read.cleanup();
    if (failed) read.reject(new Error("旧状态读取失败"));
    else read.resolve(disconnected);
    await new Promise(setImmediate);
    assert.deepEqual(read.accepted, []);
    assert.deepEqual(read.errors, []);
  }
});
