'use strict';

// Entry point invoked by the Windows LocalService host for an existing installation.
import('./migrate-inventory.cjs').then(({ upgradeStagedDatabase }) => {
  const report = upgradeStagedDatabase(process.env.INVENTORY_DB_PATH);
  console.log(`库存数据库副本 ${report.sourceVersion} → ${report.targetVersion}，已核对 ${Object.keys(report.tables).length} 张表，完整性及外键通过`);
}).catch(error => {
  console.error(`库存数据库副本升级失败 (${error.code || 'RECONCILIATION_FAILED'})`);
  process.exitCode = 1;
});
