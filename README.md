# 溯格 SUGRID 新版工作台

源码使用 `sugrid-personalized-home` 的 `rebuild/frontend-core` 分支。旧版 `sugrid-inventory` 用户请在独立目录检出新版。数据库、备份及本机配置留在各自的机器上，拉取代码后需指定本机数据库。以下步骤适用于源码运行方式，Windows 服务管理器的安装包走独立升级流程。

## 已使用新版数据库

先记下当前提交号、服务的工作目录和 `INVENTORY_DB_PATH` 实际路径，停止写入并留存整库备份。数据库已经是 45 时，同一分支可使用 `git pull --ff-only`，安装依赖并构建后指向原来的 45 库。默认路径按运行目录解析为 `data/inventory.db`，服务只打开已有的 45 库。若健康检查失败，先核对服务进程实际使用的路径与版本。

## 从旧版切换

1. 本机验收使用 Node.js 24。在新版目录执行 `npm ci --include=dev`、`npm run build`。核对旧服务实际使用的 SQLite 文件，约定停写时段，停止旧服务及其他写入程序，保留旧代码和旧库。一直保持停写到核对完成。正在使用 WAL 时仅复制 `.db` 主文件可能漏掉已提交记录。
2. 用旧库的绝对路径和一个全新的目标文件执行迁移。示例中的路径按本机实际情况设置，目标目录须支持硬链接。工具检查版本 36 至 45 的迁移历史、结构和约束，在副本上升级。`--backup` 将同一时点的升级前快照保留在目标文件旁，后缀为 `.before-upgrade.db`。

```powershell
$sourceDb = 'D:\SUGRID\old\inventory.db'
$newDb = 'D:\SUGRID\workspace-data\inventory-v45.db'
node scripts/migrate-inventory.cjs --source $sourceDb --target $newDb --backup
```

3. 退出码应为 0。核对报告中的 `sourceVersion`、`targetVersion`、`integrity` 为 `ok`、`foreignKeyViolations` 为 0、`before` 与 `after` 的明细和金额一致。金额单位为分。`tables` 列出旧表的记录数，内置 SKU 和迁移记录可能增加。核对备份文件并将其另存到独立备份位置。若发现并发写入、旧库异常、目标或备份文件已存在，请先查明原因，重新选择空目标路径执行。
4. 在启动新版的同一进程环境指定新库绝对路径。生产环境关闭 `INVENTORY_TEST_MODE`，QA 验收专用 `INVENTORY_TEST_MODE=1` 和独立的 `-qa.db` 文件。

```powershell
$env:INVENTORY_DB_PATH = $newDb
npm start
```

5. 默认监听 `127.0.0.1:3118`。确认 `/api/health` 返回 `status=ok` 和 `database=ready`，核对原账号、仓库范围、采购草稿、设备去向、销售金额、押金及收款、售后、调拨、工作簿和标签，确认后再开放写入。数据管理中的 JSON 和 CSV 用于交换指定业务记录，整库恢复使用 SQLite 备份。

## 回退

尚未开放新版写入时，停新版，使用原代码和停写时保留的旧库恢复服务。也可将已核对的升级前快照复制到全新的数据库路径，按快照版本启动对应旧代码，核验健康和业务合计。若新版已产生业务写入，先停写并单独备份最新库，核对和处理切换后的增量，再决定回退时点。直接切回旧快照会丢失切换后的新增业务。
