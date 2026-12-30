import assert from "node:assert/strict";
import test from "node:test";
import {
  canCancelOperation,
  createStatusReader,
  describeOperation,
  isNewerRelease,
  type UpdaterStatus,
} from "./update-progress";

const updating: UpdaterStatus = {
  available: true,
  canManage: true,
  inventoryVersion: "0.2.1",
  operationId: "op-42",
  operationKind: "inventory_update",
  stage: "migrating",
  state: "running",
  error: null,
};

test("only active update and restore operations can be cancelled before switching", () => {
  for (const operationKind of ["inventory_update", "database_restore"]) {
    for (const stage of ["copying", "verifying", "backing_up", "migrating"]) {
      assert.equal(canCancelOperation({ ...updating, operationKind, stage }, "op-42", true), true);
    }
    for (const stage of [
      "verified",
      "switching",
      "starting",
      "health_check",
      "rolling_back",
      "rolled_back",
      null,
    ]) {
      assert.equal(canCancelOperation({ ...updating, operationKind, stage }, "op-42", true), false);
    }
  }
  for (const operationKind of ["automatic_backup", "manual_backup", null]) {
    assert.equal(
      canCancelOperation({ ...updating, operationKind, stage: "backing_up" }, "op-42", true),
      false,
    );
  }
});

test("cancellation follows the displayed operation, service availability, and both permissions", () => {
  assert.equal(canCancelOperation(updating, "previous", true), false);
  assert.equal(canCancelOperation({ ...updating, operationId: "" }, "", true), false);
  assert.equal(canCancelOperation(updating, "op-42", false), false);
  for (const changed of [
    { available: false },
    { canManage: false },
    { operationHistoryError: "disk" },
    { state: "failed" },
  ]) {
    assert.equal(canCancelOperation({ ...updating, ...changed }, "op-42", true), false);
  }
});

test("a cancellation receipt waits for the matching terminal result and respects rollback", () => {
  assert.match(describeOperation(updating, "op-42").detail, /等待后台确认/);
  assert.equal(describeOperation(updating, "old").detail, "升级数据副本");
  assert.match(describeOperation({ ...updating, stage: "rolling_back" }, "op-42").detail, /正在回退/);
  assert.equal(describeOperation({ ...updating, state: "cancelled" }, "op-42").detail, "已取消");
  assert.match(
    describeOperation({ ...updating, state: "failed", stage: "rolled_back" }, null).detail,
    /已回退并核验/,
  );
  assert.match(
    describeOperation({ ...updating, state: "failed", stage: "rolling_back" }, null).detail,
    /回退未完成/,
  );
  assert.match(
    describeOperation({ ...updating, state: "recovered", stage: "rolling_back" }, null).detail,
    /待核实/,
  );
});

test("progress describes backup and restore independently of the website release", () => {
  const submitted = { ...updating, operationKind: null, stage: null, state: null, canManage: false };
  assert.deepEqual(describeOperation(submitted, null), {
    title: "库存版本更新",
    detail: "已提交，正在读取进度",
  });
  const restoring = { ...updating, operationKind: "database_restore", stage: "verifying" };
  assert.deepEqual(describeOperation(restoring, null), { title: "数据库恢复", detail: "校验备份" });
  assert.equal(describeOperation({ ...restoring, stage: "switching" }, null).detail, "切换数据库");
  const backup = { ...updating, operationKind: "manual_backup", state: "succeeded", stage: "complete" };
  assert.deepEqual(describeOperation(backup, null), { title: "手动备份", detail: "成功" });
});

test("a cached stable build must advance the installed version", () => {
  assert.equal(isNewerRelease("0.2.1", null), true);
  assert.equal(isNewerRelease("0.2.1", "0.2.2-qa.1"), false);
  assert.equal(isNewerRelease("0.2.2", "0.2.2-qa.1"), true);
  assert.equal(isNewerRelease("0.2.2", "0.2.2"), false);
  assert.equal(isNewerRelease("0.2.10", "0.2.9"), true);
  assert.equal(isNewerRelease("0.2.9", "0.2.10"), false);
  assert.equal(isNewerRelease("0.2.2+build3", "0.2.2+build2"), false);
  assert.equal(isNewerRelease("0.2.2-beta.2", "0.2.1"), false);
  assert.equal(isNewerRelease("0.2.1", "unknown"), false);
  assert.equal(isNewerRelease(null, null), false);
});

test("polls never overlap and stale responses cannot replace a new operation or its result", async () => {
  const requests: Array<{ resolve: (status: UpdaterStatus) => void; reject: (reason: unknown) => void }> = [];
  const seen: Array<string | null> = [];
  const reader = createStatusReader(
    () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    (status) => seen.push(status.operationId),
    () => seen.push("error"),
  );
  const stale = reader.refresh();
  await reader.refresh();
  assert.equal(requests.length, 1);
  reader.invalidate();
  const next = reader.refresh();
  requests[0].resolve({ ...updating, operationId: "previous" });
  await stale;
  await reader.refresh();
  assert.equal(requests.length, 2);
  requests[1].resolve(updating);
  await next;
  const discarded = reader.refresh();
  reader.invalidate();
  requests[2].reject(new Error("old request"));
  await discarded;
  assert.deepEqual(seen, ["op-42"]);
});

test("source checks suspend polling, discard old pipe failures and refresh once after the last release", async () => {
  const requests: Array<{ resolve: (status: UpdaterStatus) => void; reject: (reason: unknown) => void }> = [];
  const seen: Array<string | null> = [];
  const reader = createStatusReader(
    () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    (status) => seen.push(status.operationId),
    () => seen.push("error"),
  );
  const stale = reader.refresh();
  const release = reader.pause();
  await reader.refresh();
  const finish = reader.pause();
  release();
  release();
  await reader.refresh();
  assert.equal(requests.length, 1);
  finish();
  finish();
  assert.equal(requests.length, 2);
  requests[0].reject(new Error("pipe timeout"));
  await stale;
  assert.deepEqual(seen, []);
  requests[1].resolve(updating);
  await Promise.resolve();
  assert.deepEqual(seen, ["op-42"]);
});
