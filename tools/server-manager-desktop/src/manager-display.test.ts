import assert from "node:assert/strict";
import test from "node:test";
import {
  databaseIntegrityLabel,
  databaseCheckPassed,
  databaseRevision,
  maintenanceResult,
  serviceHeadline,
  formatBeijingDate,
  formatDateInTimeZone,
  maintenanceAccess,
  operationKindLabel,
  operationStageLabel,
  operationStateLabel,
  pausesUpdaterPolling,
  serviceHealthLabel,
  serviceStateLabel,
  timeZoneLabel,
} from "./manager-display";

test("maintenance timestamps use Beijing time and the 24-hour clock", () => {
  assert.equal(formatBeijingDate(Date.parse("2026-11-27T05:14:15Z") / 1000), "2026-11-27 13:14:15");
  assert.equal(formatBeijingDate(null), "时间未记录");
  assert.equal(formatDateInTimeZone(Date.parse("2026-11-27T05:14:15Z") / 1000, "UTC"), "2026-11-27 05:14:15");
  assert.equal(timeZoneLabel("Asia/Shanghai"), "北京时间");
  assert.equal(timeZoneLabel("UTC"), "UTC");
  assert.equal(formatDateInTimeZone(1, "Unknown/Zone"), "时间未记录");
});

test("service process and business health are not conflated", () => {
  assert.equal(serviceStateLabel("running"), "运行中");
  assert.equal(serviceHealthLabel("running", false), "进程运行，业务健康检查未通过");
  assert.equal(serviceHealthLabel("running", true), "业务健康检查通过");
  assert.equal(serviceStateLabel("starting"), "启动中");
});

test("unknown database integrity remains unverified", () => {
  assert.equal(databaseIntegrityLabel("unknown"), "完整性尚未核验");
  assert.equal(databaseIntegrityLabel("ok"), "完整性检查通过");
  assert.equal(databaseIntegrityLabel("failed"), "完整性检查未通过");
  assert.equal(databaseCheckPassed({ integrity: "ok", foreignKeyViolations: 0 }), true);
  assert.equal(databaseCheckPassed({ integrity: "ok", foreignKeyViolations: 1 }), false);
  assert.equal(databaseCheckPassed({ integrity: "failed", foreignKeyViolations: 0 }), false);
});

test("maintenance actions require both dashboard and updater permission and intact history", () => {
  assert.equal(maintenanceAccess(true, true, null), true);
  assert.equal(maintenanceAccess(true, undefined, null), true);
  assert.equal(maintenanceAccess(false, true, null), false);
  assert.equal(maintenanceAccess(true, false, null), false);
  assert.equal(maintenanceAccess(true, true, "history write failed"), false);
});

test("long database reads pause status polling without hiding update progress", () => {
  assert.equal(pausesUpdaterPolling("database-check"), true);
  assert.equal(pausesUpdaterPolling("backup-export"), true);
  assert.equal(pausesUpdaterPolling("backup"), false);
  assert.equal(pausesUpdaterPolling("online"), false);
});

test("maintenance history uses clear localized operation, stage, and outcome labels", () => {
  assert.equal(operationKindLabel("automatic_backup"), "自动备份");
  assert.equal(operationKindLabel("inventory_update"), "库存版本更新");
  assert.equal(operationStateLabel("recovered"), "中断待核实");
  assert.equal(operationStateLabel("failed"), "失败");
  assert.equal(operationStageLabel("migrating"), "升级数据副本");
  assert.equal(operationStageLabel("verified"), "发布签名验证通过");
  assert.equal(operationStageLabel("unknown"), "处理中");
});

test("transitioning or stale status never reports a stopped or healthy service", () => {
  assert.match(serviceHeadline("starting", false, false), /正在启动/);
  assert.match(serviceHeadline("stopping", false, false), /正在停止/);
  assert.match(serviceHeadline("not_installed", false, false), /尚未安装/);
  assert.match(serviceHeadline("running", true, true), /无法读取/);
});

test("the selected maintenance receipt survives other work and invalidates a prior check on restore", () => {
  const restore = {
    operationId: "42",
    kind: "database_restore",
    stage: "migrating",
    state: "running",
    error: null,
  };
  const backup = {
    operationId: "43",
    kind: "manual_backup",
    stage: "complete",
    state: "succeeded",
    error: null,
  };
  assert.equal(maintenanceResult([backup], "42")?.pending, true);
  assert.equal(maintenanceResult([restore, backup], "42")?.pending, true);
  const rolledBack = { ...restore, stage: "rolled_back", state: "failed" };
  assert.match(maintenanceResult([rolledBack, backup], "42")!.message, /失败，原数据已恢复并核验/);
  assert.equal(maintenanceResult([rolledBack, backup], "43")?.warning, false);
  assert.equal(databaseRevision([rolledBack]), databaseRevision([rolledBack, backup]));
  assert.notEqual(databaseRevision([restore]), databaseRevision([rolledBack]));
  const upgrade = { ...rolledBack, kind: "inventory_update" };
  assert.match(maintenanceResult([upgrade, backup], "42")!.message, /库存版本更新失败/);
});
