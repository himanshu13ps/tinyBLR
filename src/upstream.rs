//! Polls the ADS-B aggregator once for everyone and caches the answer, so a
//! thousand viewers still mean one upstream request every few seconds.

use std::process::Command;
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Kempegowda International Airport (VOBL) aerodrome reference point.
pub const KIA_LAT: f64 = 13.1979;
pub const KIA_LON: f64 = 77.7063;

#[derive(Clone)]
pub struct Config {
    pub url: String,
    pub interval: Duration,
    /// Data older than this is reported as unavailable (client falls back to sim).
    pub max_age: Duration,
}

impl Config {
    pub fn from_env() -> Self {
        let radius_nm: u32 = std::env::var("TINYBLR_RADIUS_NM").ok().and_then(|v| v.parse().ok()).unwrap_or(40);
        let url = std::env::var("TINYBLR_SOURCE_URL").unwrap_or_else(|_| {
            format!("https://api.adsb.lol/v2/lat/{KIA_LAT}/lon/{KIA_LON}/dist/{radius_nm}")
        });
        let secs: u64 = std::env::var("TINYBLR_POLL_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(5).max(2);
        Config { url, interval: Duration::from_secs(secs), max_age: Duration::from_secs(60) }
    }
}

#[derive(Default)]
struct Snapshot {
    body: Option<String>,
    fetched_unix_ms: u128,
    fetched_at: Option<Instant>,
    last_error: Option<String>,
    polls: u64,
    failures: u64,
}

#[derive(Clone, Default)]
pub struct Cache(Arc<RwLock<Snapshot>>);

impl Cache {
    pub fn store_ok(&self, body: String) {
        let mut s = self.0.write().unwrap();
        s.body = Some(body);
        s.fetched_unix_ms = now_unix_ms();
        s.fetched_at = Some(Instant::now());
        s.last_error = None;
        s.polls += 1;
    }

    pub fn store_err(&self, err: String) {
        let mut s = self.0.write().unwrap();
        s.last_error = Some(err);
        s.polls += 1;
        s.failures += 1;
    }

    /// JSON for /api/flights. `data` is the upstream document passed through untouched.
    pub fn flights_json(&self, max_age: Duration) -> String {
        let s = self.0.read().unwrap();
        match (&s.body, s.fetched_at) {
            (Some(body), Some(at)) if at.elapsed() <= max_age => format!(
                "{{\"mode\":\"live\",\"source\":\"adsb.lol (ODbL)\",\"fetched\":{},\"age_ms\":{},\"data\":{}}}",
                s.fetched_unix_ms,
                at.elapsed().as_millis(),
                body
            ),
            _ => format!(
                "{{\"mode\":\"unavailable\",\"error\":{}}}",
                json_string(s.last_error.as_deref().unwrap_or("no data yet"))
            ),
        }
    }

    pub fn health_json(&self) -> String {
        let s = self.0.read().unwrap();
        format!(
            "{{\"ok\":true,\"polls\":{},\"failures\":{},\"has_data\":{},\"last_error\":{}}}",
            s.polls,
            s.failures,
            s.body.is_some(),
            s.last_error.as_deref().map(json_string).unwrap_or_else(|| "null".into())
        )
    }
}

pub fn now_unix_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

pub fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Cheap sanity check before we splice the upstream body into our own JSON:
/// it must be one object, contain an aircraft array, and have balanced
/// brackets outside of strings. Not a full parser, but enough to never emit
/// broken JSON to clients.
pub fn looks_like_adsb_json(body: &str) -> bool {
    let t = body.trim();
    if !(t.starts_with('{') && t.ends_with('}')) || !t.contains("\"ac\"") {
        return false;
    }
    let (mut depth, mut in_str, mut esc) = (0i64, false, false);
    for b in t.bytes() {
        if in_str {
            match (esc, b) {
                (true, _) => esc = false,
                (false, b'\\') => esc = true,
                (false, b'"') => in_str = false,
                _ => {}
            }
            continue;
        }
        match b {
            b'"' => in_str = true,
            b'{' | b'[' => depth += 1,
            b'}' | b']' => {
                depth -= 1;
                if depth < 0 {
                    return false;
                }
            }
            _ => {}
        }
    }
    depth == 0 && !in_str
}

fn fetch(url: &str) -> Result<String, String> {
    let out = Command::new("curl")
        .args(["-sS", "--fail", "--compressed", "--max-time", "8", "--max-filesize", "8000000"])
        .args(["-H", "User-Agent: tinyBLR/0.1 (+https://github.com/himanshu13ps/tinyBLR)"])
        .arg(url)
        .output()
        .map_err(|e| format!("could not run curl: {e}"))?;
    if !out.status.success() {
        let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if msg.is_empty() { format!("curl exited with {}", out.status) } else { msg });
    }
    let body = String::from_utf8(out.stdout).map_err(|_| "upstream sent non-UTF-8".to_string())?;
    if looks_like_adsb_json(&body) {
        Ok(body)
    } else {
        Err("upstream response was not ADS-B JSON".into())
    }
}

pub fn spawn_poller(cfg: Config, cache: Cache) {
    thread::spawn(move || {
        let mut backoff = cfg.interval;
        loop {
            match fetch(&cfg.url) {
                Ok(body) => {
                    cache.store_ok(body);
                    backoff = cfg.interval;
                }
                Err(e) => {
                    eprintln!("[tinyblr] upstream error: {e}");
                    cache.store_err(e);
                    backoff = (backoff * 2).min(Duration::from_secs(120));
                }
            }
            thread::sleep(backoff);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_adsb_documents() {
        assert!(looks_like_adsb_json(r#"{"ac":[{"hex":"800c1b","flight":"IGO6E21 "}],"now":1}"#));
        assert!(looks_like_adsb_json(r#"{"ac":[],"msg":"a } in a string"}"#));
        assert!(!looks_like_adsb_json(r#"{"ac":[}"#));
        assert!(!looks_like_adsb_json("<html>rate limited</html>"));
        assert!(!looks_like_adsb_json(r#"{"aircraft":[]}"#));
        assert!(!looks_like_adsb_json(r#"{"ac":"]"}{"#));
    }

    #[test]
    fn flights_json_reports_unavailable_then_live() {
        let c = Cache::default();
        assert!(c.flights_json(Duration::from_secs(60)).starts_with("{\"mode\":\"unavailable\""));
        c.store_err("boom \"quoted\"".into());
        assert!(c.flights_json(Duration::from_secs(60)).contains("boom \\\"quoted\\\""));
        c.store_ok(r#"{"ac":[]}"#.into());
        let j = c.flights_json(Duration::from_secs(60));
        assert!(j.starts_with("{\"mode\":\"live\""));
        assert!(j.ends_with("\"data\":{\"ac\":[]}}"));
        // Expired data falls back to unavailable.
        std::thread::sleep(Duration::from_millis(5));
        assert!(c.flights_json(Duration::from_millis(1)).contains("unavailable"));
    }

    #[test]
    fn json_string_escapes_controls() {
        assert_eq!(json_string("a\"b\\c\n\u{1}"), "\"a\\\"b\\\\c\\n\\u0001\"");
    }
}
