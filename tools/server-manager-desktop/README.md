# 溯格服务器管理器

此目录独立构建 Windows 桌面程序、库存服务宿主和库存更新器。自 `0.3.0` 起，管理器从 `JIUfff111/sugrid-personalized-home` 查询 `manager-v` 和 `inventory-v` 两条发布线。旧版管理器通过 `JIUfff111/sugrid-inventory` 的同版安装包完成首次切换，再从新版渠道更新库存网站。

## GitHub 连接

自 `0.3.1` 起，在「版本更新 → GitHub 连接」配置个人访问令牌后查询和下载在线版本。点击「创建令牌」在系统浏览器打开 GitHub，创建细粒度令牌，仓库范围选择 `Public repositories (read-only)`，附加权限保持 `No access`，再粘贴到管理器验证。

授权验证成功后，令牌保存到当前 Windows 用户的凭据管理器。更换令牌验证失败时保留原连接，断开连接会删除该凭据。QA 构建使用独立凭据。版本查询共享一分钟缓存，安装前重新向 GitHub 验证发布信息，遇限流按响应等待后重试。导入本地签名包和安装已验证缓存沿用现有维护权限。

## 本地预览

在本目录执行以下命令。打开 `http://127.0.0.1:3007/` 可查看六个页面和确认框。浏览器显示示例数据，维护命令仅在 Tauri 桌面程序中可用。

```powershell
npm ci
npm run dev
```

桌面端在 Windows 上使用 WebView2、Rust MSVC 和 Visual Studio C++ 构建工具。首次编译前用 `node scripts/prepare-tauri-resources.mjs` 建立资源目录。常规检查如下。

```powershell
npm run lint
npm test
npm run test:installer
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

## 安装与数据

升级既有安装时先更新管理器，再用管理器安装对应的签名网站包。安装器沿用 `cc.sugrid.servermanager`、`SUGRIDInventory`、`SUGRIDInventoryUpdater` 和原安装目录。库存服务使用端口 `3000`，安装库位于 `%ProgramData%\SUGRID\Inventory\data\inventory.db`。源码部署的数据库由工作台项目单独管理。

安装器记录原服务状态，检查有无待恢复事务，再更新管理程序与服务宿主。已登记的维护账号和网站运行目录沿用原配置。服务注册成功后才登记管理器版本。已安装更高版本时拒绝降级。

全新服务器首次安装网站时，管理器引导设置 `admin` 密码，更新器通过签名包中的独立初始化程序建立总仓、内置 SKU 和系统管理员。已有安装记录、数据或备份时，更新器会拒绝首装。已装网站缺库时，从「数据库与备份」恢复原库。

## 接管命令行版

首次安装网站时，已完成命令行升级的用户在「版本更新」选择在线、缓存或离线签名包，再选「接管命令行版」。按[工作台切换步骤](../../README.md#将命令行版交给服务器管理器)停止原服务，选择原路径下的升级后项目根目录。操作需要 Windows 维护账号或管理员，并对原目录有读取数据和改名启动配置的权限。

更新器核对 `data/source.json`、`data/upgrade-report.json` 和 V45 起的本机数据库，要求数据库版本在网站包支持范围内。预检后若数据库、WAL 或启动配置有变化，重新选目录核对。接管沿用原账号，保留来源库，在安装目录登记 `inventory.before-handoff-…db` 备份。随后的业务写入只进入安装库。

切换期间等待管理器核验服务身份、版本和数据库。接管失败时，先查看回退结果。若进程在停用命令行启动后中断，更新服务重启并回退后，重新选择相同来源。管理器核对本机恢复记录后可「重新接管」或「恢复命令行」。恢复配置后在该目录执行 `npm start`。

## 网站更新与打包

网站更新先核对包签名、文件清单和数据库版本范围。停服后备份当前数据，迁移副本，切换应用和数据库，再校验服务实例、版本与数据库健康。恢复旧备份通过管理器的「数据库与备份」提交。旧宿主的直接 `restore` 命令已禁用。自动恢复时若健康检查失败，更新器保留事务记录供排查。

`npm run desktop:build` 用于正式打包。构建环境需配置对应发布线的 `SUGRID_INVENTORY_VERIFY_KEY_HEX` 验签公钥并清除 `SUGRID_UPDATER_QA_ROOT`。构建脚本从当前 Cargo 目标目录取宿主和更新器，安装器包含这两个组件。网站包单独构建和签名。

## 隔离验收

`updater-qa` 使用 `SUGRIDInventoryQA`、`SUGRIDInventoryUpdaterQA`、独立管道和端口 `3300`。构建前创建独立目录并将其绝对路径传给 `SUGRID_UPDATER_QA_ROOT`，配置专用测试验签公钥。三项程序须使用同一套测试参数。服务就绪后可运行真实管道测试。

```powershell
cargo test --locked --features updater-qa,tauri/custom-protocol --manifest-path src-tauri/Cargo.toml
cargo test --locked --lib --features updater-qa,tauri/custom-protocol --manifest-path src-tauri/Cargo.toml live_manager_reads -- --ignored
```

Windows 验收使用全新目录、含交易数据的 V36 测试库和目标 V45 的签名网站包。覆盖首装、管理员登录、重复首装拦截、迁移与切换中断、取消、健康校验失败、跨版本备份恢复、运行及停服状态下的安装和注册失败。核对业务表的原字段、采购草稿、库存流水、完整性和外键。当前网站候选包支持的已有库版本范围为 36 至 45。正式发行文件须在独立 Windows 实例上分别验证全新安装和从旧版升级。
