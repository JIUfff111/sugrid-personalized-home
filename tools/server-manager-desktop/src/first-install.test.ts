import assert from "node:assert/strict";
import test from "node:test";
import { verifyPassword } from "../../../src/modules/auth/password";
import { deriveAdminHash } from "./admin-credential";
import { handoffOptions, resumeOptions, validateInspection, type SourceInspection } from "./source-handoff";
import { initialPasswordError, inventoryInstallMode, type UpdaterStatus } from "./update-progress";

const empty: UpdaterStatus = {
  available: true,
  canManage: true,
  inventoryVersion: null,
  databaseExists: false,
  operationId: null,
  operationKind: null,
  stage: null,
  state: null,
  error: null,
};

const inspected: SourceInspection = {
  sourceRoot: "D:\\门店一\\sugrid-inventory-workspace",
  databasePath: "D:\\门店一\\sugrid-inventory-workspace\\data\\inventory.db",
  sourcePort: 3118,
  servicePort: 3300,
  schemaVersion: 45,
  userCount: 1,
  inventoryCount: 0,
  purchaseCount: 0,
  fingerprint: "source-v1",
};

test("inspection accepts an empty business inventory but requires a complete identity and readable counts", () => {
  assert.equal(validateInspection(inspected), inspected);
  for (const changed of [
    { sourceRoot: " " },
    { databasePath: "" },
    { sourcePort: 0 },
    { servicePort: 65536 },
    { schemaVersion: 0 },
    { userCount: 0 },
    { inventoryCount: -1 },
    { purchaseCount: 1.5 },
    { fingerprint: "" },
  ]) {
    assert.throws(() => validateInspection({ ...inspected, ...changed }), /来源数据库/);
  }
});

test("handoff needs a checked source and explicit confirmation, and sends only its identity", () => {
  assert.equal(handoffOptions(null, true), null);
  assert.equal(handoffOptions(inspected, false), null);
  const updated = { ...inspected, fingerprint: "source-v2" };
  assert.deepEqual(handoffOptions(updated, true), {
    sourceHandoff: { sourceRoot: inspected.sourceRoot, fingerprint: "source-v2" },
  });
});

test("only a confirmed, resumable rollback can restore the verified source's startup configuration", () => {
  const rolledBack = { ...inspected, canResume: true };
  assert.equal(resumeOptions(null, true), null);
  assert.equal(resumeOptions(inspected, true), null);
  assert.equal(resumeOptions({ ...inspected, canResume: false }, true), null);
  assert.equal(resumeOptions(rolledBack, false), null);
  const identity = { sourceRoot: inspected.sourceRoot, fingerprint: inspected.fingerprint };
  assert.deepEqual(resumeOptions(rolledBack, true), identity);
  assert.deepEqual(handoffOptions(rolledBack, true), { sourceHandoff: identity });
});

test("only an authorized, explicitly empty installation can collect an initial password", () => {
  assert.equal(inventoryInstallMode(empty, null), "create");
  assert.equal(inventoryInstallMode({ ...empty, inventoryVersion: "0.2.1" }, null), "missing");
  assert.equal(inventoryInstallMode(empty, "0.2.1"), "missing");
  assert.equal(inventoryInstallMode({ ...empty, databaseExists: true }, null), "upgrade");
  assert.equal(inventoryInstallMode({ ...empty, databaseExists: true }, "0.2.1"), "upgrade");
  assert.equal(inventoryInstallMode(null, null), "unavailable");
  for (const changed of [
    { available: false },
    { canManage: false },
    { operationHistoryError: "unavailable" },
    { databaseExists: null },
    { databaseExists: undefined },
  ]) {
    assert.equal(inventoryInstallMode({ ...empty, ...changed }, null), "unavailable");
  }
});

test("admin setup requires 8–200 characters and identical confirmation without trimming", () => {
  for (const invalid of ["", " ".repeat(16), "x".repeat(7), "x".repeat(201)]) {
    assert.equal(initialPasswordError(invalid, invalid)?.field, "password");
  }
  for (const length of [8, 200]) {
    const input = "x".repeat(length);
    assert.equal(initialPasswordError(input, input), null);
    assert.equal(initialPasswordError(input, input + " ")?.field, "confirmation");
  }
});

test("locally derived admin credentials verify in the inventory application with distinct salts", async () => {
  const password = " 检查 " + crypto.randomUUID();
  const bytes = new TextEncoder().encode(password);
  const first = await deriveAdminHash(bytes);
  const second = await deriveAdminHash(bytes);
  assert.ok(first !== second);
  assert.ok(await verifyPassword(password, first));
  assert.ok(await verifyPassword(password, second));
  assert.ok(!(await verifyPassword(password.trim(), first)));
});
