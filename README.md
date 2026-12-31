# 溯格 SUGRID 新版工作台

源码使用 `sugrid-personalized-home` 的 `rebuild/frontend-core` 分支。旧版 `sugrid-inventory` 的命令行用户请从「命令行首次切换」开始，脚本会创建独立目录并设置数据库路径。数据库、备份及本机配置留在各自的机器上。Windows 服务管理器的安装包走独立升级流程。

## 已使用新版数据库

更新前先记下当前提交号和服务的工作目录，停止写入并留存整库备份。确认更新版本仍使用 V45 数据库后，在新版工作目录依次运行 `git pull --ff-only`、`npm ci --include=dev`、`npm run build`、`npm start`。

- 通过首次切换脚本升级的机器，请同时备份新目录的 `data/source.json`。启动器按此配置沿用监听地址和端口，正式环境固定使用新目录的 `data/inventory.db`，即使终端仍设置着旧库路径。
- 手动迁移的机器，请记录并沿用原先的 `INVENTORY_DB_PATH`。默认路径按运行目录解析为 `data/inventory.db`。若健康检查失败，先核对服务进程实际使用的路径与版本。

## 命令行首次切换

适用于旧项目用 `npm start` 运行的机器。准备好 Git、Node.js 24 和 npm，保留旧项目依赖。先在旧窗口用 Ctrl+C 停止服务及其他写入程序，核对当前终端的 `INVENTORY_DB_PATH` 和旧项目生产环境配置。切换前后的两个库独立，切换期间持续停写。

在旧项目根目录运行下面的命令。示例使用本机已检出的新版仓库，`--local` 从脚本所在仓库的 `rebuild/frontend-core` 分支检出已提交版本，新目录的 origin 指向 GitHub。

```powershell
node "D:\Pro\Codex\sugrid-workspace\scripts\upgrade-source.cjs" --local
```

发布到 GitHub 后，也可单独复制新版的 `scripts/upgrade-source.cjs` 到本机，在旧项目根目录执行 `node <脚本路径>`，默认拉取 GitHub 新版分支。其他工作目录下使用 `--source "旧项目绝对路径"`。以前通过启动参数指定监听地址时，追加原参数，例如 `--hostname 127.0.0.1 --port 3000`。脚本沿用旧项目环境中的 HOSTNAME、PORT、SESSION_COOKIE_SECURE，未配置时监听 `0.0.0.0:3000`。

脚本在旧目录旁创建同名加 `-workspace` 的新目录，安装锁定依赖、构建、备份并迁移数据库副本，核对原库写入、业务合计、新进程身份、健康接口与登录资源。看到「升级成功」后保持窗口打开。正式库为新目录的 `data/inventory.db`，同目录有 `inventory.db.before-upgrade.db`、`upgrade-report.json` 和 `source.json`。请将备份另存，核对库存与单据后再恢复使用。

日常启动时进入新目录执行 `npm start`。更新代码时按「已使用新版数据库」操作。首次切换脚本拒绝覆盖已存在的目录。

开放写入前发生错误，脚本停止自己启动的进程，失败目录以 `.failed-...` 留存，原项目保持停服，可在旧目录按原命令启动。若被强制中断，先核对两个目录和端口。已有 `data/source.json` 表示已切换，应从新版继续，缺少该文件时先核实现场再保留并改名未完成目录。已产生新写入的处理见「回退」。

## 将命令行版交给服务器管理器

仅适用于已用首次切换脚本升级的本机目录。需要支持「接管命令行版」的 Windows 管理器和兼容当前数据库的签名网站包。两者独立发布。接管目标应为空安装，已有网站、安装库或备份的机器请先核对现有安装。

1. 留存整库备份，保留升级后项目的原路径和 `data/source.json`、`data/upgrade-report.json`。在运行窗口按 Ctrl+C 并停止其他写入。
2. 在管理器「版本更新」选择签名网站包，选择「接管命令行版」，选中升级后的 `-workspace` 项目根目录。核对库路径、账号数、设备数、采购单数和端口后确认。
3. 等到管理器显示接管成功，从「概览」打开库存网站，使用原账号登录。安装版使用端口 `3000`。核对库存、单据和「数据库与备份」中的 `inventory.before-handoff-…db` 后再开放业务。
4. 此后从管理器更新库存网站。安装库位于 `%ProgramData%\SUGRID\Inventory\data\inventory.db`。原命令行库留在接管时点，启动配置改名为 `source-managed.json`，该目录的 `npm start` 停用。

若接管中断，先等待更新服务完成回退。若原目录仍显示已停用，用管理器重新选择同一目录，核对后选择「重新接管」或「恢复命令行」。一旦安装版产生新数据，回退前须先备份安装库并核对增量。

## 手动从旧版切换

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

## Windows 安装包验收

在干净的 Windows x64 检出目录安装依赖并运行 `npm run build:windows`。构建输出候选目录、40 位提交号与 `candidate.json` 的 SHA256。将三者关联到同一份构建记录。候选目录仅含清单和应用文件，已有数据库的升级范围为 V36 至 V45。新服务器首次建库由新版管理器引导完成。

在受保护的签包环境中使用同一提交的打包工具，按构建记录传入候选目录、提交号、清单摘要和已确定的 X.Y.Z 版本号。环境提供 `SUGRID_INVENTORY_SIGNING_KEY_PKCS8_B64` 和与管理器一致的 `SUGRID_INVENTORY_VERIFY_KEY_HEX`。输出路径须位于候选目录之外，使用支持硬链接的文件系统和空目标路径。

```powershell
npm run package:windows -- $candidate $commit $digest $version .\build\sugrid-inventory-windows-x64.zip
```

签包会逐文件核对内容，复核数据库范围、签名和验签公钥，再写出 ZIP 和整包摘要。隔离测试更新器提供 `verify-package`，正式更新器在安装时验签。发布前在隔离环境完成首装、升级、恢复和回滚。

从 `0.3.0` 起，`sugrid-personalized-home` 的同一源码提交对应 `manager-vX.Y.Z` 管理器和 `inventory-vX.Y.Z` 网站的独立发布记录。安装包名为 `SUGRID-Server-Manager-Setup.exe`，签名网站包名为 `sugrid-inventory-windows-x64.zip`。旧仓 `sugrid-inventory` 同步提供用于切换渠道的管理器安装包，两个渠道的安装包 SHA-256 必须一致。旧版用户先升级管理器，再通过新版管理器更新网站。

## 回退

尚未开放新版写入时，停新版，使用原代码和停写时保留的旧库恢复服务。也可将已核对的升级前快照复制到全新的数据库路径，按快照版本启动对应旧代码，核验健康和业务合计。若新版已产生业务写入，先停写并单独备份最新库，核对和处理切换后的增量，再决定回退时点。直接切回旧快照会丢失切换后的新增业务。
