use std::env;
use std::path::PathBuf;

fn validate_qa_root() {
    let root =
        PathBuf::from(env::var_os("SUGRID_UPDATER_QA_ROOT").expect("Set the isolated QA root"));
    assert!(root.is_absolute(), "QA requires an absolute directory");
    let root = root
        .canonicalize()
        .expect("Create the isolated QA directory before building");
    let data = PathBuf::from(env::var_os("PROGRAMDATA").expect("ProgramData is unavailable"))
        .canonicalize()
        .expect("Cannot resolve ProgramData");
    let production = data.join("SUGRID").join("Inventory");
    let production = production.canonicalize().unwrap_or(production);
    let production = PathBuf::from(production.to_string_lossy().to_lowercase());
    let resolved = PathBuf::from(root.to_string_lossy().to_lowercase());
    assert!(
        root.is_dir() && !resolved.starts_with(&production) && !production.starts_with(&resolved),
        "The QA data root must be separate from production inventory storage"
    );
}

fn main() {
    println!("cargo:rerun-if-env-changed=SUGRID_UPDATER_QA_ROOT");
    println!("cargo:rerun-if-env-changed=SUGRID_INVENTORY_VERIFY_KEY_HEX");
    if env::var_os("CARGO_FEATURE_UPDATER_QA").is_some() {
        validate_qa_root();
    } else if env::var("PROFILE").as_deref() == Ok("release") {
        assert!(
            env::var_os("SUGRID_UPDATER_QA_ROOT").is_none(),
            "Remove QA settings before building production binaries"
        );
        let key = env::var("SUGRID_INVENTORY_VERIFY_KEY_HEX").unwrap_or_default();
        assert!(
            key.len() == 64
                && key
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
            "Set the release verification public key before building production binaries"
        );
    }
    tauri_build::build()
}
