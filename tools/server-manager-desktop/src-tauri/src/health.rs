use serde_json::Value;

fn decode_health_body(response: &str) -> Result<Value, String> {
    let (head, body) = response
        .split_once("\r\n\r\n")
        .ok_or("Inventory HTTP health response is malformed.")?;
    if !head.starts_with("HTTP/1.1 200") && !head.starts_with("HTTP/1.0 200") {
        return Err("Inventory HTTP health check did not return 200.".into());
    }
    let chunked = head.lines().any(|line| {
        line.split_once(':').is_some_and(|(name, value)| {
            name.eq_ignore_ascii_case("transfer-encoding")
                && value.trim().eq_ignore_ascii_case("chunked")
        })
    });
    let json_bytes = if chunked {
        let mut cursor = body.as_bytes();
        let mut decoded = Vec::new();
        loop {
            let end = cursor
                .windows(2)
                .position(|bytes| bytes == b"\r\n")
                .ok_or("Inventory HTTP chunk length is malformed.")?;
            let size_text = std::str::from_utf8(&cursor[..end])
                .map_err(|_| "Inventory HTTP chunk length is invalid.")?;
            let size = usize::from_str_radix(size_text.split(';').next().unwrap_or(""), 16)
                .map_err(|_| "Inventory HTTP chunk length is invalid.")?;
            cursor = &cursor[end + 2..];
            if size == 0 {
                break;
            }
            if size > 64 * 1024 || decoded.len() + size > 64 * 1024 || cursor.len() < size + 2 {
                return Err("Inventory HTTP chunk is incomplete or too large.".into());
            }
            decoded.extend_from_slice(&cursor[..size]);
            if &cursor[size..size + 2] != b"\r\n" {
                return Err("Inventory HTTP chunk separator is malformed.".into());
            }
            cursor = &cursor[size + 2..];
        }
        decoded
    } else {
        body.as_bytes().to_vec()
    };
    serde_json::from_slice(&json_bytes)
        .map_err(|_| "Inventory HTTP health response is invalid JSON.".into())
}

pub fn verify_response(
    response: &str,
    instance: &str,
    expected_version: Option<&str>,
) -> Result<(), String> {
    let health = decode_health_body(response)?;
    if instance.is_empty()
        || health.get("status").and_then(Value::as_str) != Some("ok")
        || health.get("database").and_then(Value::as_str) != Some("ready")
        || health.get("serviceInstance").and_then(Value::as_str) != Some(instance)
        || expected_version
            .is_some_and(|version| health.get("version").and_then(Value::as_str) != Some(version))
    {
        return Err("Inventory HTTP health does not match the installed release.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_stale_runtime_and_nested_success_fields() {
        let body = r#"{"status":"ok","database":"ready","version":"1.0.0","serviceInstance":"qa"}"#;
        let response = format!("HTTP/1.1 200 OK\r\n\r\n{body}");
        assert!(verify_response(&response, "qa", Some("1.0.0")).is_ok());
        assert!(verify_response(&response, "qa", Some("1.0.1")).is_err());
        assert!(verify_response(&response, "other", None).is_err());
        assert!(verify_response(&response.replace("ready", "missing"), "qa", None).is_err());
        let nested = format!("HTTP/1.1 200 OK\r\n\r\n{{\"other\":{body}}}");
        assert!(verify_response(&nested, "qa", None).is_err());
    }

    #[test]
    fn health_parser_accepts_chunked_json_and_rejects_truncated_chunks() {
        let body =
            br#"{"status":"ok","database":"ready","version":"1.0.0","serviceInstance":"qa"}"#;
        let response = format!(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{}\r\n0\r\n\r\n",
            body.len(),
            std::str::from_utf8(body).unwrap()
        );
        assert_eq!(decode_health_body(&response).unwrap()["version"], "1.0.0");
        assert!(
            decode_health_body(
                "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n10\r\nshort\r\n0\r\n\r\n"
            )
            .is_err()
        );
    }
}
