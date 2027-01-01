import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GitHubConnection, githubConnectionErrorText, type GitHubConnectionStatus } from "./GitHubConnection";

const disconnected: GitHubConnectionStatus = { connected: false, login: null };
const api = {
  status: async () => disconnected,
  connect: async () => disconnected,
  disconnect: async () => disconnected,
  openTokenSettings: async () => undefined,
};

function render(connection: GitHubConnectionStatus | null, disabled = false) {
  return renderToStaticMarkup(createElement(GitHubConnection, {
    connection,
    api,
    disabled,
    onConnectionChange: () => undefined,
  }));
}

test("an unknown connection exposes read retry and collapsed recovery without claiming disconnection", () => {
  const html = render(null);
  assert.match(html, /正在读取 GitHub 连接/);
  assert.match(html, /重新读取/);
  assert.match(html, /重新连接/);
  assert.match(html, /清除连接/);
  assert.match(html, /data-github-action="replace" aria-expanded="false"/);
  assert.match(html, /data-github-action="disconnect"/);
  assert.doesNotMatch(html, /未连接 GitHub/);
  assert.doesNotMatch(html, /type="password"/);
  assert.match(html, /role="status" aria-live="polite"/);
});

test("unknown connection recovery respects the shared operation lock", () => {
  const html = render(null, true);
  for (const action of ["status", "replace", "disconnect"]) {
    assert.match(html, new RegExp(`<button[^>]+data-github-action="${action}"[^>]+disabled=""`));
  }
});

test("an unconnected account has a labelled password form and minimal token guidance", () => {
  const html = render(disconnected);
  assert.match(html, /未连接 GitHub/);
  assert.match(html, /type="password"/);
  assert.match(html, /autoComplete="off"/);
  assert.match(html, /<label for="([^"]+)">GitHub 个人访问令牌<\/label>/);
  assert.match(html, /aria-describedby="[^"]+-help"/);
  assert.match(html, /验证并连接/);
  assert.match(html, /Public repositories \(read-only\)/);
  assert.match(html, /No access/);
  assert.match(html, /data-github-action="settings"/);
  assert.match(html, /创建令牌/);
  assert.doesNotMatch(html, /<a\b/);
  assert.match(html, /本地签名包可从版本更新页导入/);
  assert.doesNotMatch(html, /value="/);
});

test("a connected account displays only its escaped login and connection controls", () => {
  const html = render({ connected: true, login: "qa<&>" });
  assert.match(html, /已连接 @qa&lt;&amp;&gt;/);
  assert.match(html, /更换令牌/);
  assert.match(html, /断开连接/);
  assert.doesNotMatch(html, /type="password"/);
  assert.doesNotMatch(html, /验证并连接/);
});

test("disabled connections lock token submission and connected account actions", () => {
  const form = render(disconnected, true);
  assert.match(form, /<input[^>]+disabled=""/);
  assert.match(form, /<button[^>]+type="submit"[^>]+disabled=""/);
  const connected = render({ connected: true, login: "qa" }, true);
  assert.match(connected, /<button[^>]+data-github-action="replace"[^>]+disabled=""/);
  assert.match(connected, /<button[^>]+data-github-action="disconnect"[^>]+disabled=""/);
});

test("connection errors redact the submitted token and retain safe retry information", () => {
  assert.equal(
    githubConnectionErrorText(new Error("令牌 example-secret 已失效，example-secret 请重新创建。"), "example-secret"),
    "令牌 [已隐藏] 已失效，[已隐藏] 请重新创建。",
  );
  assert.equal(githubConnectionErrorText("网络不可用，请重试。"), "网络不可用，请重试。");
  assert.equal(githubConnectionErrorText({ token: "example-secret" }), "无法完成 GitHub 连接操作，请重试。");
  assert.equal(githubConnectionErrorText("   "), "无法完成 GitHub 连接操作，请重试。");
});
