import assert from "node:assert/strict";
import test from "node:test";
import { verifyPassword } from "../../../src/modules/auth/password";
import { deriveAdminHash } from "./admin-credential";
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
