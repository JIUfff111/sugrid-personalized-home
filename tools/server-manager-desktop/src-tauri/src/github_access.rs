use reqwest::{Client, StatusCode, header};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    sync::OnceLock,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::async_runtime::Mutex;

const RELEASES_URL: &str =
    "https://api.github.com/repos/JIUfff111/sugrid-personalized-home/releases?per_page=100";
const USER_URL: &str = "https://api.github.com/user";
const CACHE_TTL: Duration = Duration::from_secs(60);
const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const MAX_ERROR_BYTES: usize = 8192;

#[cfg(not(feature = "updater-qa"))]
const CREDENTIAL_TARGET: &str = "SUGRID.ServerManager.GitHub";
#[cfg(feature = "updater-qa")]
const CREDENTIAL_TARGET: &str = "SUGRID.ServerManager.GitHub.QA";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubConnection {
    pub connected: bool,
    pub login: Option<String>,
}

struct Credential {
    login: String,
    token: String,
}

struct CachedReleases {
    received_at: Instant,
    bytes: Vec<u8>,
    etag: Option<header::HeaderValue>,
}

impl CachedReleases {
    fn reusable(&self, fresh: bool, requested_at: Instant) -> bool {
        self.received_at.elapsed() < CACHE_TTL && (!fresh || self.received_at >= requested_at)
    }
}

#[derive(Default)]
struct ReleaseState {
    identity: Option<[u8; 32]>,
    cache: Option<CachedReleases>,
    retry: Option<(u64, String)>,
    rate_limit: Option<(u64, String)>,
}

impl ReleaseState {
    fn clear_connection(&mut self) {
        self.identity = None;
        self.cache = None;
        self.retry = None;
    }

    fn check_rate_limit(&self) -> Result<(), String> {
        if let Some((until, error)) = &self.rate_limit {
            if *until > now_seconds() {
                return Err(retry_error(*until, error, now_seconds()));
            }
        }
        Ok(())
    }
}

fn state() -> &'static Mutex<ReleaseState> {
    static STATE: OnceLock<Mutex<ReleaseState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(ReleaseState::default()))
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn client() -> Result<Client, String> {
    static CLIENT: OnceLock<Result<Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            Client::builder()
                .user_agent("SUGRID-Server-Manager")
                .timeout(Duration::from_secs(30))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|_| "无法初始化 GitHub 网络连接，请检查系统代理配置。".into())
        })
        .clone()
}

fn authorized_request(url: &str, token: &str) -> Result<reqwest::RequestBuilder, String> {
    if url != RELEASES_URL && url != USER_URL {
        return Err("GitHub 认证请求地址无效。".into());
    }
    let mut authorization = header::HeaderValue::from_str(&format!("Bearer {token}"))
        .map_err(|_| "GitHub 访问令牌格式无效，请重新粘贴。".to_string())?;
    authorization.set_sensitive(true);
    Ok(client()?
        .get(url)
        .header(header::AUTHORIZATION, authorization)
        .header(header::ACCEPT, "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28"))
}

fn validate_token(token: &str) -> Result<&str, String> {
    let token = token.trim();
    if token.is_empty() || token.len() > 2048 || !token.bytes().all(|byte| byte.is_ascii_graphic())
    {
        return Err("请填写有效的 GitHub 访问令牌。".into());
    }
    Ok(token)
}

async fn read_body(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| {
        "Cannot check GitHub releases: 读取 GitHub 响应中断，请检查网络后重试。".to_string()
    })? {
        if bytes.len().saturating_add(chunk.len()) > limit {
            return Err("GitHub 响应超过允许大小，请稍后重试。".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn header_number(headers: &header::HeaderMap, name: &str) -> Option<u64> {
    headers.get(name)?.to_str().ok()?.parse().ok()
}

fn response_error(
    status: StatusCode,
    headers: &header::HeaderMap,
    body: &[u8],
    token: &str,
    now: u64,
) -> (String, Option<u64>) {
    let message = serde_json::from_slice::<serde_json::Value>(body)
        .ok()
        .and_then(|value| value.get("message")?.as_str().map(str::to_owned))
        .unwrap_or_default()
        .replace(token, "[已隐藏]")
        .chars()
        .filter(|character| !character.is_control())
        .take(300)
        .collect::<String>();
    let request_id = headers
        .get("x-github-request-id")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || *character == ':')
        .take(80)
        .collect::<String>();
    let primary_limit = header_number(headers, "x-ratelimit-remaining") == Some(0);
    let rate_limited = matches!(status.as_u16(), 403 | 429)
        && (primary_limit
            || headers.contains_key("retry-after")
            || status == StatusCode::TOO_MANY_REQUESTS
            || message.to_ascii_lowercase().contains("rate limit"));
    let (mut error, cooldown) = if status == StatusCode::UNAUTHORIZED {
        (
            "GitHub 授权无效或已过期，请在 GitHub 连接中更换访问令牌。".into(),
            None,
        )
    } else if rate_limited {
        let reset_wait = header_number(headers, "x-ratelimit-reset")
            .filter(|_| primary_limit)
            .map(|reset| reset.saturating_sub(now))
            .unwrap_or(0);
        let wait = reset_wait
            .max(header_number(headers, "retry-after").unwrap_or(60))
            .clamp(1, 86400);
        (
            "GitHub 认证请求达到限流额度，已暂停查询。".into(),
            Some(now.saturating_add(wait)),
        )
    } else if status == StatusCode::FORBIDDEN {
        (
            "GitHub 拒绝此次访问，请检查令牌权限、账号状态及代理访问规则。".into(),
            None,
        )
    } else {
        (
            format!("GitHub 版本服务返回 HTTP {}。", status.as_u16()),
            None,
        )
    };
    if !message.is_empty() {
        error.push_str(&format!(" {message}"));
    }
    if !request_id.is_empty() {
        error.push_str(&format!(" 请求编号 {request_id}"));
    }
    (error, cooldown)
}

fn retry_error(until: u64, error: &str, now: u64) -> String {
    format!(
        "{error} 请在 {} 秒后重试。",
        until.saturating_sub(now).max(1)
    )
}

pub async fn status() -> Result<GithubConnection, String> {
    let _guard = state().lock().await;
    Ok(connection(read_credential(CREDENTIAL_TARGET)?.as_ref()))
}

fn connection(credential: Option<&Credential>) -> GithubConnection {
    GithubConnection {
        connected: credential.is_some(),
        login: credential.map(|credential| credential.login.clone()),
    }
}

async fn verify_token(token: &str) -> Result<String, (String, Option<u64>)> {
    let response = authorized_request(USER_URL, token)
        .map_err(|error| (error, None))?
        .send()
        .await
        .map_err(|_| {
            (
                "无法连接 GitHub 验证授权，请检查网络和系统代理后重试。".to_string(),
                None,
            )
        })?;
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = read_body(response, MAX_ERROR_BYTES)
        .await
        .map_err(|error| (error, None))?;
    if !status.is_success() {
        return Err(response_error(
            status,
            &headers,
            &bytes,
            token,
            now_seconds(),
        ));
    }
    #[derive(Deserialize)]
    struct User {
        login: String,
    }
    let user: User = serde_json::from_slice(&bytes)
        .map_err(|_| ("GitHub 账号响应无效，请稍后重新连接。".to_string(), None))?;
    if user.login.is_empty()
        || user.login.len() > 100
        || !user
            .login
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    {
        return Err(("GitHub 账号响应无效，请稍后重新连接。".into(), None));
    }
    Ok(user.login)
}

pub async fn connect(token: String) -> Result<GithubConnection, String> {
    connect_for(CREDENTIAL_TARGET, state(), token).await
}

async fn connect_for(
    target: &str,
    state: &Mutex<ReleaseState>,
    token: String,
) -> Result<GithubConnection, String> {
    let token = validate_token(&token)?;
    let mut guard = state.lock().await;
    guard.check_rate_limit()?;
    let login = match verify_token(token).await {
        Ok(login) => login,
        Err((error, Some(until))) => {
            guard.rate_limit = Some((until, error.clone()));
            return Err(retry_error(until, &error, now_seconds()));
        }
        Err((error, None)) => return Err(error),
    };
    let credential = Credential {
        login,
        token: token.to_owned(),
    };
    write_credential(target, &credential)?;
    guard.clear_connection();
    Ok(connection(Some(&credential)))
}

pub async fn disconnect() -> Result<GithubConnection, String> {
    let mut guard = state().lock().await;
    delete_credential(CREDENTIAL_TARGET)?;
    guard.clear_connection();
    Ok(connection(None))
}

pub async fn release_bytes(fresh: bool) -> Result<Vec<u8>, String> {
    release_bytes_for(CREDENTIAL_TARGET, state(), fresh).await
}

async fn release_bytes_for(
    target: &str,
    state: &Mutex<ReleaseState>,
    fresh: bool,
) -> Result<Vec<u8>, String> {
    let requested_at = Instant::now();
    let mut guard = state.lock().await;
    let credential =
        read_credential(target)?.ok_or("请先在版本更新页连接 GitHub，再查询或下载在线版本。")?;
    let identity: [u8; 32] = Sha256::digest(credential.token.as_bytes()).into();
    if guard.identity != Some(identity) {
        guard.clear_connection();
        guard.identity = Some(identity);
    }
    if let Some(cache) = &guard.cache {
        if cache.reusable(fresh, requested_at) {
            return Ok(cache.bytes.clone());
        }
    }
    guard.check_rate_limit()?;
    if let Some((until, error)) = &guard.retry {
        if *until > now_seconds() {
            return Err(retry_error(*until, error, now_seconds()));
        }
    }
    let mut request = authorized_request(RELEASES_URL, &credential.token)?;
    if let Some(etag) = guard.cache.as_ref().and_then(|cache| cache.etag.clone()) {
        request = request.header(header::IF_NONE_MATCH, etag);
    }
    let response = match request.send().await {
        Ok(response) => response,
        Err(_) => {
            let error =
                "Cannot check GitHub releases: 无法连接 GitHub 版本服务，请检查网络和系统代理。"
                    .to_string();
            guard.retry = Some((now_seconds() + 5, error.clone()));
            return Err(error);
        }
    };
    let status = response.status();
    let headers = response.headers().clone();
    if status == StatusCode::NOT_MODIFIED {
        let cache = guard
            .cache
            .as_mut()
            .ok_or("GitHub 缓存响应无效，请重新连接后重试。")?;
        cache.received_at = Instant::now();
        let bytes = cache.bytes.clone();
        guard.retry = None;
        return Ok(bytes);
    }
    let bytes = read_body(
        response,
        if status.is_success() {
            MAX_RESPONSE_BYTES
        } else {
            MAX_ERROR_BYTES
        },
    )
    .await?;
    if !status.is_success() {
        let (error, cooldown) =
            response_error(status, &headers, &bytes, &credential.token, now_seconds());
        return Err(match cooldown {
            Some(until) => {
                guard.rate_limit = Some((until, error.clone()));
                retry_error(until, &error, now_seconds())
            }
            None => {
                guard.retry = Some((now_seconds() + 5, error.clone()));
                error
            }
        });
    }
    if !serde_json::from_slice::<serde_json::Value>(&bytes).is_ok_and(|value| value.is_array()) {
        return Err("GitHub 版本列表格式无效，请检查代理响应后重试。".into());
    }
    guard.cache = Some(CachedReleases {
        received_at: Instant::now(),
        bytes: bytes.clone(),
        etag: headers.get(header::ETAG).cloned(),
    });
    guard.retry = None;
    Ok(bytes)
}

#[cfg(windows)]
fn read_credential(target: &str) -> Result<Option<Credential>, String> {
    use windows_sys::Win32::{Foundation::ERROR_NOT_FOUND, Security::Credentials::*};
    let target: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
    let mut pointer: *mut CREDENTIALW = std::ptr::null_mut();
    if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut pointer) } == 0 {
        let error = std::io::Error::last_os_error();
        return if error.raw_os_error() == Some(ERROR_NOT_FOUND as i32) {
            Ok(None)
        } else {
            Err("无法读取 Windows 凭据管理器，请确认当前 Windows 账号可用。".into())
        };
    }
    // CredReadW owns this allocation until CredFree, including the nested pointers.
    let result = unsafe {
        let credential = &*pointer;
        let token = if credential.CredentialBlob.is_null() || credential.CredentialBlobSize > 2048 {
            None
        } else {
            String::from_utf8(
                std::slice::from_raw_parts(
                    credential.CredentialBlob,
                    credential.CredentialBlobSize as usize,
                )
                .to_vec(),
            )
            .ok()
        };
        let mut login = Vec::new();
        if !credential.UserName.is_null() {
            for index in 0..=100 {
                let character = *credential.UserName.add(index);
                if character == 0 {
                    break;
                }
                login.push(character);
            }
        }
        let login = String::from_utf16(&login).unwrap_or_default();
        CredFree(pointer.cast());
        token
            .filter(|token| validate_token(token).is_ok())
            .filter(|_| !login.is_empty() && login.len() <= 100)
            .map(|token| Credential { login, token })
            .ok_or_else(|| "保存的 GitHub 凭据无效，请断开后重新连接。".to_string())
    };
    result.map(Some)
}

#[cfg(windows)]
fn write_credential(target: &str, credential: &Credential) -> Result<(), String> {
    use windows_sys::Win32::Security::Credentials::*;
    let mut target: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
    let mut login: Vec<u16> = credential.login.encode_utf16().chain(Some(0)).collect();
    let mut blob = credential.token.as_bytes().to_vec();
    let native = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_mut_ptr(),
        CredentialBlobSize: blob.len() as u32,
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        UserName: login.as_mut_ptr(),
        ..Default::default()
    };
    let success = unsafe { CredWriteW(&native, 0) } != 0;
    blob.fill(0);
    if success {
        Ok(())
    } else {
        Err("无法将 GitHub 授权保存到 Windows 凭据管理器，原连接已保留。".into())
    }
}

#[cfg(windows)]
fn delete_credential(target: &str) -> Result<(), String> {
    use windows_sys::Win32::{Foundation::ERROR_NOT_FOUND, Security::Credentials::*};
    let target: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
    if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } != 0
        || std::io::Error::last_os_error().raw_os_error() == Some(ERROR_NOT_FOUND as i32)
    {
        Ok(())
    } else {
        Err("无法删除 Windows 中的 GitHub 凭据，请重试。".into())
    }
}

#[cfg(not(windows))]
fn read_credential(_: &str) -> Result<Option<Credential>, String> {
    Err("GitHub 连接需要在 Windows 桌面管理器中配置。".into())
}
#[cfg(not(windows))]
fn write_credential(_: &str, _: &Credential) -> Result<(), String> {
    Err("GitHub 连接需要在 Windows 桌面管理器中配置。".into())
}
#[cfg(not(windows))]
fn delete_credential(_: &str) -> Result<(), String> {
    Err("GitHub 连接需要在 Windows 桌面管理器中配置。".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_require_nonempty_bounded_ascii_without_embedded_whitespace() {
        assert_eq!(
            validate_token("  github_pat_example\n").unwrap(),
            "github_pat_example"
        );
        for token in ["", " ", "abc def", "abc\r\nx", "令牌"] {
            assert!(validate_token(token).is_err());
        }
        assert!(validate_token(&"x".repeat(2049)).is_err());
    }

    #[test]
    fn authentication_is_sensitive_and_only_allowed_for_fixed_api_urls() {
        let request = authorized_request(RELEASES_URL, "github_pat_test")
            .unwrap()
            .build()
            .unwrap();
        assert_eq!(
            request.headers()[header::AUTHORIZATION],
            "Bearer github_pat_test"
        );
        assert!(request.headers()[header::AUTHORIZATION].is_sensitive());
        assert_eq!(request.headers()["X-GitHub-Api-Version"], "2022-11-28");
        assert!(authorized_request("https://github.com/release.zip", "test").is_err());
        assert!(
            authorized_request("https://api.github.com.attacker.invalid/user", "test").is_err()
        );
    }

    #[test]
    fn primary_limit_honors_reset_and_does_not_echo_secrets() {
        let mut headers = header::HeaderMap::new();
        headers.insert("x-ratelimit-remaining", "0".parse().unwrap());
        headers.insert("x-ratelimit-reset", "4600".parse().unwrap());
        headers.insert("x-github-request-id", "ABCD:1234".parse().unwrap());
        let (error, until) = response_error(
            StatusCode::FORBIDDEN,
            &headers,
            br#"{"message":"rate limit github_pat_private"}"#,
            "github_pat_private",
            1000,
        );
        assert_eq!(until, Some(4600));
        assert!(error.contains("限流"));
        assert!(error.contains("ABCD:1234"));
        assert!(!error.contains("github_pat_private"));
    }

    #[test]
    fn secondary_limit_honors_retry_after_and_other_forbidden_is_distinct() {
        let mut headers = header::HeaderMap::new();
        headers.insert("retry-after", "120".parse().unwrap());
        assert_eq!(
            response_error(StatusCode::FORBIDDEN, &headers, b"{}", "secret", 1000).1,
            Some(1120)
        );
        let (error, cooldown) = response_error(
            StatusCode::FORBIDDEN,
            &header::HeaderMap::new(),
            b"{}",
            "secret",
            1000,
        );
        assert_eq!(cooldown, None);
        assert!(!error.contains("限流"));
        assert!(error.contains("代理"));
        assert!(
            response_error(StatusCode::UNAUTHORIZED, &headers, b"{}", "secret", 1000)
                .0
                .contains("更换")
        );
    }

    #[test]
    fn status_serialization_exposes_only_connection_and_login() {
        let credential = Credential {
            login: "example-user".into(),
            token: "never-return-token".into(),
        };
        let json = serde_json::to_string(&connection(Some(&credential))).unwrap();
        assert!(!json.contains("never-return-token"));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&json).unwrap(),
            serde_json::json!({"connected":true,"login":"example-user"})
        );
    }

    #[test]
    fn fresh_install_revalidates_metadata_while_concurrent_checks_share_fresh_response() {
        let old = Instant::now() - Duration::from_secs(1);
        let requested = Instant::now();
        let mut cache = CachedReleases {
            received_at: old,
            bytes: b"[]".to_vec(),
            etag: None,
        };
        assert!(cache.reusable(false, requested));
        assert!(!cache.reusable(true, requested));
        cache.received_at = Instant::now();
        assert!(cache.reusable(true, requested));
        cache.received_at = Instant::now() - CACHE_TTL - Duration::from_secs(1);
        assert!(!cache.reusable(false, requested));
    }

    #[cfg(windows)]
    #[test]
    fn missing_credentials_fail_locally_before_any_online_request() {
        let target = format!("SUGRID.ServerManager.GitHub.Missing.{}", std::process::id());
        tauri::async_runtime::block_on(async {
            let local = Mutex::new(ReleaseState::default());
            let error = release_bytes_for(&target, &local, false).await.unwrap_err();
            assert!(error.contains("连接 GitHub"));
            assert!(local.lock().await.identity.is_none());
        });
    }

    #[test]
    fn token_verification_obeys_server_cooldown_before_contacting_github() {
        tauri::async_runtime::block_on(async {
            let local = Mutex::new(ReleaseState {
                rate_limit: Some((now_seconds() + 120, "验证限流测试".into())),
                ..ReleaseState::default()
            });
            let error = connect_for("unused-test-target", &local, "github_pat_fake".into())
                .await
                .err()
                .unwrap();
            assert!(error.contains("验证限流测试"));
            assert!(error.contains("秒后重试"));
        });
    }

    #[test]
    fn connection_reset_preserves_server_cooldown_and_clears_local_retry() {
        let until = now_seconds() + 120;
        let mut local = ReleaseState {
            identity: Some([1; 32]),
            cache: Some(CachedReleases {
                received_at: Instant::now(),
                bytes: b"[]".to_vec(),
                etag: None,
            }),
            retry: Some((until, "临时网络失败".into())),
            rate_limit: Some((until, "服务器限流".into())),
        };
        local.clear_connection();
        assert!(local.identity.is_none());
        assert!(local.cache.is_none());
        assert!(local.retry.is_none());
        assert_eq!(local.rate_limit, Some((until, "服务器限流".into())));
        assert!(local.check_rate_limit().unwrap_err().contains("服务器限流"));
        local.rate_limit = Some((now_seconds().saturating_sub(1), "已过期限流".into()));
        assert!(local.check_rate_limit().is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn both_endpoints_share_cooldown_across_identity_initialization_and_cache_reuse() {
        let target = format!(
            "SUGRID.ServerManager.GitHub.CooldownTest.{}.{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = delete_credential(&self.0);
            }
        }
        let _cleanup = Cleanup(target.clone());
        write_credential(
            &target,
            &Credential {
                login: "cooldown-test".into(),
                token: "github_pat_cooldown_test".into(),
            },
        )
        .unwrap();
        tauri::async_runtime::block_on(async {
            for source in ["发布列表限流", "账号验证限流"] {
                let mut headers = header::HeaderMap::new();
                headers.insert("retry-after", "120".parse().unwrap());
                let body = serde_json::json!({ "message": source }).to_string();
                let (error, until) = response_error(
                    StatusCode::FORBIDDEN,
                    &headers,
                    body.as_bytes(),
                    "github_pat_cooldown_test",
                    now_seconds(),
                );
                let local = Mutex::new(ReleaseState {
                    rate_limit: Some((until.unwrap(), error)),
                    ..ReleaseState::default()
                });
                let connect_error = connect_for(&target, &local, "github_pat_replacement".into())
                    .await
                    .err()
                    .unwrap();
                assert!(connect_error.contains(source));
                let release_error = release_bytes_for(&target, &local, false)
                    .await
                    .unwrap_err();
                assert!(release_error.contains(source));
                assert!(local.lock().await.identity.is_some());
                assert_eq!(
                    read_credential(&target).unwrap().unwrap().token,
                    "github_pat_cooldown_test"
                );
                local.lock().await.cache = Some(CachedReleases {
                    received_at: Instant::now(),
                    bytes: b"[]".to_vec(),
                    etag: None,
                });
                assert_eq!(release_bytes_for(&target, &local, false).await.unwrap(), b"[]");
                assert!(
                    release_bytes_for(&target, &local, true)
                        .await
                        .unwrap_err()
                        .contains(source)
                );
            }
        });
    }

    #[cfg(windows)]
    #[test]
    fn windows_credential_roundtrip_is_isolated_and_deletion_is_idempotent() {
        let target = format!(
            "SUGRID.ServerManager.GitHub.Test.{}.{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = delete_credential(&self.0);
            }
        }
        let _cleanup = Cleanup(target.clone());
        assert!(read_credential(&target).unwrap().is_none());
        write_credential(
            &target,
            &Credential {
                login: "test-user".into(),
                token: "github_pat_test_credential".into(),
            },
        )
        .unwrap();
        let saved = read_credential(&target).unwrap().unwrap();
        assert_eq!(saved.login, "test-user");
        assert_eq!(saved.token, "github_pat_test_credential");
        delete_credential(&target).unwrap();
        delete_credential(&target).unwrap();
        assert!(read_credential(&target).unwrap().is_none());
    }

    #[test]
    #[ignore = "requires an explicitly supplied ephemeral GitHub token and live network"]
    fn authenticated_live_github_query() {
        let token = std::env::var("SUGRID_GITHUB_LIVE_TOKEN").expect("live token required");
        let target = format!(
            "SUGRID.ServerManager.GitHub.LiveTest.{}",
            std::process::id()
        );
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = delete_credential(&self.0);
            }
        }
        let _cleanup = Cleanup(target.clone());
        tauri::async_runtime::block_on(async {
            let local = Mutex::new(ReleaseState::default());
            let connected = connect_for(&target, &local, token.clone()).await.unwrap();
            assert!(connected.connected);
            let response = authorized_request(RELEASES_URL, &token)
                .unwrap()
                .send()
                .await
                .unwrap();
            assert!(response.status().is_success());
            assert!(header_number(response.headers(), "x-ratelimit-limit").unwrap_or(0) >= 5000);
            let bytes = read_body(response, MAX_RESPONSE_BYTES).await.unwrap();
            assert!(
                serde_json::from_slice::<serde_json::Value>(&bytes)
                    .unwrap()
                    .is_array()
            );
            let first = release_bytes_for(&target, &local, false).await.unwrap();
            let first_received_at = local.lock().await.cache.as_ref().unwrap().received_at;
            assert_eq!(
                release_bytes_for(&target, &local, false).await.unwrap(),
                first
            );
            assert_eq!(
                local.lock().await.cache.as_ref().unwrap().received_at,
                first_received_at
            );
            assert_eq!(
                release_bytes_for(&target, &local, true).await.unwrap(),
                first
            );
            assert!(local.lock().await.cache.as_ref().unwrap().received_at > first_received_at);
            assert!(
                connect_for(&target, &local, "invalid_test_token".into())
                    .await
                    .is_err()
            );
            assert!(read_credential(&target).unwrap().unwrap().token == token);
            delete_credential(&target).unwrap();
            assert!(
                release_bytes_for(&target, &local, false)
                    .await
                    .unwrap_err()
                    .contains("连接 GitHub")
            );
        });
    }
}
