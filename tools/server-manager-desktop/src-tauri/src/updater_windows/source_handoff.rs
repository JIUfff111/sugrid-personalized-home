//! Only the caller may open files in the CLI checkout. Keep exclusive handles until the
//! signed service is healthy, including the WAL left by a stopped Node process.
use super::super::{ClientImpersonation, Request, State, wide, win_err, within_windows_directory};
use super::{
    INVENTORY_PORT, check_disk_space, database_schema_version, finalize_database,
    inspected_inventory_backup, require_fresh_install, root, updater_root, write_backup_manifest,
};
use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions},
    io::Read,
    net::TcpListener,
    os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr,
    sync::Arc,
};
use windows_sys::Win32::{
    Foundation::HANDLE,
    Security::{TOKEN_IMPERSONATE, TOKEN_QUERY},
    Storage::FileSystem::{
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_OPEN_REPARSE_POINT, MOVEFILE_WRITE_THROUGH,
        MoveFileExW,
    },
    System::Threading::{GetCurrentThread, OpenThreadToken, SetThreadToken},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
    hostname: String,
    port: u16,
    test_mode: bool,
    cookie_secure: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpgradeReport {
    destination: PathBuf,
    target_version: u32,
    integrity: String,
    foreign_key_violations: u32,
}

pub(crate) struct Source {
    directory: PathBuf,
    config_bytes: Vec<u8>,
    config: Config,
    managed: bool,
    database: File,
    wal: Option<File>,
    expected: Option<String>,
    operator: OwnedHandle,
}

fn read_file(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    let file = open_file(path)?;
    file.take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() as u64 > limit {
        return Err("命令行配置或升级报告过大，请核对来源目录。".into());
    }
    Ok(data)
}

fn open_file(path: &Path) -> Result<File, String> {
    let file = OpenOptions::new()
        .read(true)
        .share_mode(0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .map_err(|e| {
            format!(
                "无法独占读取 {}，请先停止命令行程序与其他写入。{e}",
                path.display()
            )
        })?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err("请选择本机项目目录中的普通文件。".into());
    }
    Ok(file)
}

fn exists(path: &Path) -> Result<bool, String> {
    path.try_exists().map_err(|e| e.to_string())
}

fn database_name() -> &'static str {
    if cfg!(feature = "updater-qa") {
        "workspace-qa.db"
    } else {
        "inventory.db"
    }
}

fn check_port(config: &Config) -> Result<(), String> {
    TcpListener::bind((config.hostname.as_str(), config.port)).map_err(|_| {
        format!(
            "命令行端口 {} 仍在使用或无法核对，请先停止原服务。",
            config.port
        )
    })?;
    Ok(())
}

fn config_for(data: &Path) -> Result<(Vec<u8>, Config, bool), String> {
    let ready = data.join("source.json");
    let parked = data.join("source-managed.json");
    let managed = exists(&parked)?;
    if exists(&ready)? == managed || exists(&data.join("source-pending.json"))? {
        return Err("请选择已完成升级的命令行项目根目录，核对 data 下的启动配置。".into());
    }
    let bytes = read_file(if managed { &parked } else { &ready }, 8192)?;
    let config: Config = serde_json::from_slice(&bytes).map_err(|_| "命令行启动配置无效。")?;
    if config.test_mode != cfg!(feature = "updater-qa") {
        return Err("测试库与正式环境不能混用。".into());
    }
    if config.port == 0
        || config.hostname.is_empty()
        || !matches!(
            config.cookie_secure.as_str(),
            "" | "true" | "false" | "0" | "1"
        )
    {
        return Err("请核对命令行监听地址、端口与 Cookie 设置。".into());
    }
    Ok((bytes, config, managed))
}

impl Source {
    fn open(
        directory: &Path,
        base: &Path,
        operator: OwnedHandle,
        expected: Option<String>,
    ) -> Result<Self, String> {
        let dir = directory
            .canonicalize()
            .map_err(|_| "找不到命令行项目目录。")?;
        if !directory.is_absolute()
            || !matches!(dir.components().next(),
            Some(std::path::Component::Prefix(prefix)) if matches!(prefix.kind(), std::path::Prefix::VerbatimDisk(_) | std::path::Prefix::Disk(_)))
            || within_windows_directory(&dir, base)
        {
            return Err("请选择安装目录以外的本机命令行项目。".into());
        }
        let data = dir.join("data");
        if data.canonicalize().map_err(|_| "项目缺少 data 目录。")? != data {
            return Err("数据目录不能重定向到其他位置。".into());
        }
        let (config_bytes, config, managed) = config_for(&data)?;
        let path = data.join(database_name());
        let report: UpgradeReport =
            serde_json::from_slice(&read_file(&data.join("upgrade-report.json"), 1024 * 1024)?)
                .map_err(|_| "缺少有效的命令行升级报告。")?;
        if report.integrity != "ok"
            || report.foreign_key_violations != 0
            || report.target_version < 45
            || !report.destination.is_absolute()
            || report.destination.canonicalize().ok().as_ref() != Some(&path)
        {
            return Err("升级报告与此目录的数据库不一致，请选择实际运行的新版目录。".into());
        }
        check_port(&config)?;
        let database = open_file(&path)?;
        if exists(&data.join(format!("{}-journal", database_name())))? {
            return Err("来源库有未处理的回滚日志，请先核对原项目。".into());
        }
        let wal_path = data.join(format!("{}-wal", database_name()));
        let wal = if exists(&wal_path)? {
            Some(open_file(&wal_path)?)
        } else {
            None
        };
        Ok(Self {
            directory: dir,
            config_bytes,
            config,
            managed,
            database,
            wal,
            expected,
            operator,
        })
    }

    pub(super) fn size(&self) -> Result<u64, String> {
        let db = self.database.metadata().map_err(|e| e.to_string())?.len();
        let wal = self
            .wal
            .as_ref()
            .map(File::metadata)
            .transpose()
            .map_err(|e| e.to_string())?;
        Ok(db.saturating_add(wal.map_or(0, |meta| meta.len())))
    }

    pub(super) fn snapshot(&self, target: &Path) -> Result<Value, String> {
        use sha2::{Digest, Sha256};
        let mut digest = Sha256::new();
        digest.update(self.directory.to_string_lossy().as_bytes());
        digest.update(&self.config_bytes);
        for (file, path) in [
            (Some(&self.database), target.to_owned()),
            (self.wal.as_ref(), target.with_extension("db-wal")),
        ] {
            let Some(mut file) = file else { continue };
            let mut copy = File::create_new(&path).map_err(|e| e.to_string())?;
            let written = std::io::copy(&mut file, &mut copy).map_err(|e| e.to_string())?;
            copy.sync_all().map_err(|e| e.to_string())?;
            drop(copy);
            digest.update(written.to_le_bytes());
            digest.update(super::file_sha256(&path)?);
        }
        let fingerprint = hex::encode(digest.finalize());
        if self.managed && !matches_recovery(&updater_root()?, &fingerprint) {
            return Err(
                "此目录已停用，找不到与本机回滚记录一致的来源，请先核实已接管的服务器。".into(),
            );
        }
        if self
            .expected
            .as_ref()
            .is_some_and(|value| value != &fingerprint)
        {
            return Err("预检后来源库或启动配置已变化，请重新选择目录并核对。".into());
        }
        // Rebuild SHM and checkpoint only in protected staging. The original files stay untouched.
        finalize_database(target)?;
        inspected_inventory_backup(target)?;
        let schema = database_schema_version(target)?.ok_or("未找到数据库版本。")?;
        if schema < 45 {
            return Err("请先完成命令行版升级。".into());
        }
        let counts = business_counts(target)?;
        let root = self.directory.to_string_lossy();
        let display = root.strip_prefix(r"\\?\").unwrap_or(&root);
        Ok(
            json!({"sourceRoot":display,"databasePath":Path::new(display).join("data").join(database_name()),
            "sourcePort":self.config.port,"servicePort":INVENTORY_PORT,"schemaVersion":schema,
            "userCount":counts.0,"inventoryCount":counts.1,"purchaseCount":counts.2,"fingerprint":fingerprint,"canResume":self.managed}),
        )
    }

    pub(super) fn record_intent(&self, job: &Path) -> Result<(), String> {
        let fingerprint = self.expected.as_deref().ok_or("请重新预检来源。")?;
        super::write_atomic(&job.join("handoff-fingerprint"), fingerprint.as_bytes())
    }

    // No privileged path operations in a directory controlled by the caller.
    pub(super) fn park(&self, paused: bool) -> Result<(), String> {
        if unsafe { SetThreadToken(ptr::null(), self.operator.as_raw_handle()) } == 0 {
            return Err(win_err("无法核对命令行目录维护身份"));
        }
        let _user = ClientImpersonation;
        let data = self.directory.join("data");
        let (config, _, managed) = config_for(&data)?;
        if config != self.config_bytes || data.canonicalize().map_err(|e| e.to_string())? != data {
            return Err("来源启动配置已改变，请重新核对。".into());
        }
        if paused && self.config.port != INVENTORY_PORT {
            check_port(&self.config)?;
        }
        if managed == paused {
            return Ok(());
        }
        let ready = data.join("source.json");
        let parked = data.join("source-managed.json");
        let (from, to) = if paused {
            (ready, parked)
        } else {
            (parked, ready)
        };
        if unsafe {
            MoveFileExW(
                wide(from.as_os_str()).as_ptr(),
                wide(to.as_os_str()).as_ptr(),
                MOVEFILE_WRITE_THROUGH,
            )
        } == 0
        {
            return Err(win_err("无法切换命令行启动配置，请检查项目目录写入权限"));
        }
        Ok(())
    }
}

pub(super) fn business_counts(path: &Path) -> Result<(u64, u64, u64), String> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    db.query_row(
        "SELECT (SELECT count(*) FROM users WHERE status <> 'deleted'),
        (SELECT count(*) FROM inventory WHERE deleted=0),
        (SELECT count(*) FROM purchase_orders WHERE deleted=0)
        WHERE EXISTS (SELECT 1 FROM users WHERE role='admin' AND status='active')",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .map_err(|_| "请核对来源业务表和可登录的管理员账号。".into())
}

pub(in super::super) fn handle(
    pipe: HANDLE,
    request: Request,
    state: &Arc<State>,
) -> Result<Value, String> {
    super::ensure_no_pending_recovery()?;
    let base = root()?;
    require_fresh_install(&base, None)?;
    let inspecting = request.command == "inspect-source";
    if state
        .operation
        .lock()
        .map_err(|_| "无法读取维护状态。")?
        .state
        == "running"
    {
        return Err("请等待当前维护完成。".into());
    }
    if request.initial_admin_hash.is_some()
        || inspecting != request.fingerprint.is_none()
        || request
            .fingerprint
            .as_ref()
            .is_some_and(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("接管需要单独预检命令行目录并保留原账号。".into());
    }
    let directory = Path::new(
        request
            .source_root
            .as_deref()
            .ok_or("请选择命令行项目根目录。")?,
    );
    let protected = base.canonicalize().map_err(|e| e.to_string())?;
    let source = {
        let _user = ClientImpersonation::begin(pipe)?;
        let mut token = ptr::null_mut();
        if unsafe {
            OpenThreadToken(
                GetCurrentThread(),
                TOKEN_IMPERSONATE | TOKEN_QUERY,
                1,
                &mut token,
            )
        } == 0
        {
            return Err(win_err("无法保留本次维护身份"));
        }
        Source::open(
            directory,
            &protected,
            unsafe { OwnedHandle::from_raw_handle(token) },
            request.fingerprint,
        )?
    };
    if request.command == "adopt-source" {
        return super::start_install(state, request.package_path.as_deref(), None, Some(source));
    }
    check_disk_space(0, source.size()?)?;
    let folder = updater_root()?.join(format!("inspect-{}-{}", std::process::id(), super::stamp()));
    fs::create_dir(&folder).map_err(|e| e.to_string())?;
    let result = source.snapshot(&folder.join("source.db"));
    fs::remove_dir_all(folder).map_err(|e| format!("无法清理接管预检副本：{e}"))?;
    let summary = result?;
    if inspecting {
        return Ok(summary);
    }
    if request.command != "resume-source" || !source.managed {
        return Err("此来源无需恢复启动配置。".into());
    }
    super::ensure_no_pending_recovery()?;
    require_fresh_install(&base, None)?;
    source.park(false)?;
    clear_recovery();
    Ok(json!({"resumed":true}))
}

fn matches_recovery(directory: &Path, fingerprint: &str) -> bool {
    fs::read(directory.join("handoff-recovery")).is_ok_and(|bytes| bytes == fingerprint.as_bytes())
}

pub(super) fn clear_recovery() {
    if let Err(error) =
        updater_root().and_then(|dir| super::remove_file_if_present(&dir.join("handoff-recovery")))
    {
        super::super::append_updater_log(&error);
    }
}

pub(super) fn backup_name(id: &str) -> String {
    format!("inventory.before-handoff-{id}.db")
}

pub(super) fn publish_backup(job: &Path, base: &Path, id: &str) -> Result<(), String> {
    let folder = job.join("handoff");
    let backups = base.join("backups");
    write_backup_manifest(&folder)?;
    for name in [backup_name(id), "manifest.json".to_owned()] {
        fs::hard_link(folder.join(&name), backups.join(&name))
            .map_err(|e| format!("无法登记接管前备份：{e}"))?;
    }
    Ok(())
}

pub(super) fn rollback_backup(job: &Path, base: &Path, id: &str) -> Result<(), String> {
    let intent = job.join("handoff-fingerprint");
    if exists(&intent)? {
        let fingerprint = fs::read(intent).map_err(|e| e.to_string())?;
        super::write_atomic(&base.join("updater/handoff-recovery"), &fingerprint)?;
    }
    let folder = job.join("handoff");
    for name in ["manifest.json".to_owned(), backup_name(id)] {
        let staged = folder.join(&name);
        let live = base.join("backups").join(name);
        if exists(&staged)?
            && exists(&live)?
            && same_file::is_same_file(staged, &live).map_err(|e| e.to_string())?
        {
            fs::remove_file(live).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::tests::test_root;
    use super::*;

    #[test]
    fn source_config_rejects_partial_or_mixed_deployments() {
        let data = test_root();
        let config = |qa: bool| {
            json!({"hostname":"127.0.0.1","port":3218,"testMode":qa,"cookieSecure":""}).to_string()
        };
        let ready = data.join("source.json");
        let parked = data.join("source-managed.json");
        fs::write(&ready, config(!cfg!(feature = "updater-qa"))).unwrap();
        assert!(config_for(&data).is_err());
        fs::write(&ready, config(cfg!(feature = "updater-qa"))).unwrap();
        assert!(!config_for(&data).unwrap().2);
        fs::write(&parked, "other").unwrap();
        assert!(config_for(&data).is_err());
        fs::remove_file(&parked).unwrap();
        fs::write(data.join("source-pending.json"), "pending").unwrap();
        assert!(config_for(&data).is_err());
        fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn snapshot_preserves_wal_rows_and_blocks_writers_and_stale_reviews() {
        let base = test_root();
        let data = base.join("data");
        fs::create_dir(&data).unwrap();
        let port = TcpListener::bind(("127.0.0.1", 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let config = json!({"hostname":"127.0.0.1","port":port,"testMode":cfg!(feature="updater-qa"),"cookieSecure":""});
        fs::write(data.join("source.json"), config.to_string()).unwrap();
        let path = data.join(database_name());
        let original = base.join("running.db");
        let writer = Connection::open(&original).unwrap();
        writer
            .execute_batch(
                "PRAGMA journal_mode=WAL;
          CREATE TABLE schema_migrations(version INTEGER); INSERT INTO schema_migrations VALUES(45);
          CREATE TABLE users(role TEXT, status TEXT); INSERT INTO users VALUES('admin','active');
          CREATE TABLE inventory(deleted INTEGER); CREATE TABLE purchase_orders(deleted INTEGER);
          PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO inventory VALUES (0),(0),(1);",
            )
            .unwrap();
        fs::copy(&original, &path).unwrap();
        fs::copy(
            original.with_extension("db-wal"),
            path.with_extension("db-wal"),
        )
        .unwrap();
        drop(writer);
        let report = json!({"integrity":"ok","foreignKeyViolations":0,"destination":path,"targetVersion":45});
        fs::write(data.join("upgrade-report.json"), report.to_string()).unwrap();
        let open = |expected| {
            // This test never impersonates a user or switches a live project.
            Source::open(
                &base,
                &base.join("managed"),
                File::open(&original).unwrap().into(),
                expected,
            )
        };
        let inspect = open(None).unwrap();
        assert!(OpenOptions::new().write(true).open(&path).is_err());
        let summary = inspect.snapshot(&base.join("snapshot.db")).unwrap();
        assert_eq!(summary["inventoryCount"], 2);
        assert_eq!(summary["servicePort"], INVENTORY_PORT);
        drop(inspect);
        fs::write(data.join("source.json"), format!("{config} ")).unwrap();
        let changed = open(Some(summary["fingerprint"].as_str().unwrap().into())).unwrap();
        assert!(
            changed
                .snapshot(&base.join("changed.db"))
                .unwrap_err()
                .contains("预检后")
        );
        drop(changed);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn recovery_removes_only_same_file_backup_links_and_records_the_parked_source() {
        let base = test_root();
        let job = base.join("updater/jobs/7");
        fs::create_dir_all(job.join("handoff")).unwrap();
        fs::create_dir_all(base.join("backups")).unwrap();
        fs::write(job.join("handoff-fingerprint"), "reviewed").unwrap();
        let name = backup_name("7");
        let staged = job.join("handoff").join(&name);
        fs::write(&staged, "snapshot").unwrap();
        fs::hard_link(&staged, base.join("backups").join(name)).unwrap();
        fs::write(job.join("handoff/manifest.json"), "ours").unwrap();
        fs::write(base.join("backups/manifest.json"), "unrelated").unwrap();
        rollback_backup(&job, &base, "7").unwrap();
        rollback_backup(&job, &base, "7").unwrap();
        assert!(!base.join("backups").join(backup_name("7")).exists());
        assert_eq!(
            fs::read_to_string(base.join("backups/manifest.json")).unwrap(),
            "unrelated"
        );
        assert!(matches_recovery(&base.join("updater"), "reviewed"));
        assert!(!matches_recovery(&base.join("updater"), "stale"));
        fs::remove_dir_all(base).unwrap();
    }
}
