//! Polls an ADS-B aggregator once for everyone and caches the answer, so a
//! thousand viewers still mean one upstream request every few seconds.
//! adsb.lol is the primary feed; adsb.fi is a fallback when it is down or
//! rate-limits us.

use std::process::Command;
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Kempegowda International Airport (VOBL) aerodrome reference point.
pub const KIA_LAT: f64 = 13.1979;
pub const KIA_LON: f64 = 77.7063;

#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub name: String,
    pub url: String,
}

#[derive(Clone)]
pub struct Config {
    /// Feeds in order of preference.
    pub sources: Vec<Source>,
    pub interval: Duration,
    /// Data older than this is reported as unavailable (client falls back to sim).
    pub max_age: Duration,
}

impl Config {
    pub fn from_env() -> Self {
        let radius_nm: u32 = std::env::var("TINYBLR_RADIUS_NM").ok().and_then(|v| v.parse().ok()).unwrap_or(40);
        let sources = match std::env::var("TINYBLR_SOURCE_URL") {
            Ok(url) => vec![Source { name: "custom".into(), url }],
            Err(_) => vec![
                Source {
                    name: "adsb.lol (ODbL)".into(),
                    url: format!("https://api.adsb.lol/v2/lat/{KIA_LAT}/lon/{KIA_LON}/dist/{radius_nm}"),
                },
                Source {
                    name: "adsb.fi".into(),
                    url: format!("https://opendata.adsb.fi/api/v2/lat/{KIA_LAT}/lon/{KIA_LON}/dist/{radius_nm}"),
                },
            ],
        };
        let secs: u64 = std::env::var("TINYBLR_POLL_SECS").ok().and_then(|v| v.parse().ok()).unwrap_or(5).max(2);
        Config { sources, interval: Duration::from_secs(secs), max_age: Duration::from_secs(60) }
    }
}

#[derive(Default)]
struct Snapshot {
    body: Option<String>,
    source: String,
    fetched_unix_ms: u128,
    fetched_at: Option<Instant>,
    last_error: Option<String>,
    polls: u64,
    failures: u64,
}

#[derive(Clone, Default)]
pub struct Cache(Arc<RwLock<Snapshot>>);

impl Cache {
    pub fn store_ok(&self, body: String, source: &str) {
        let mut s = self.0.write().unwrap();
        s.body = Some(body);
        s.source = source.to_string();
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
                "{{\"mode\":\"live\",\"source\":{},\"fetched\":{},\"age_ms\":{},\"data\":{}}}",
                json_string(&s.source),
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

    /// True once the first poll has finished (with data or an error).
    pub fn first_poll_done(&self) -> bool {
        self.0.read().unwrap().polls > 0
    }

    /// Right after a cold start (Fly wakes the machine on the first request)
    /// there is nothing cached yet: wait briefly for the first poll instead of
    /// telling that visitor "unavailable" and sending them to the simulation.
    pub fn wait_for_first_poll(&self, timeout: Duration) {
        let start = Instant::now();
        while !self.first_poll_done() && start.elapsed() < timeout {
            thread::sleep(Duration::from_millis(100));
        }
    }

    pub fn health_json(&self) -> String {
        let s = self.0.read().unwrap();
        format!(
            "{{\"ok\":true,\"polls\":{},\"failures\":{},\"has_data\":{},\"source\":{},\"last_error\":{}}}",
            s.polls,
            s.failures,
            s.body.is_some(),
            json_string(&s.source),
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

/// adsb.fi names the aircraft array "aircraft"; adsb.lol (and the front end)
/// call it "ac". Rename it so every source looks the same downstream.
pub fn normalize(body: String) -> String {
    if body.contains("\"ac\"") || !body.contains("\"aircraft\":") {
        return body;
    }
    body.replacen("\"aircraft\":", "\"ac\":", 1)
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
    let body = normalize(String::from_utf8(out.stdout).map_err(|_| "upstream sent non-UTF-8".to_string())?);
    if looks_like_adsb_json(&body) {
        Ok(body)
    } else {
        Err("upstream response was not ADS-B JSON".into())
    }
}

/// Which source to try first on poll number `poll`: stick with the one that
/// last worked, but go back to the preferred one every `retry_every` polls.
pub fn first_choice(current: usize, poll: u64, retry_every: u64) -> usize {
    if current != 0 && poll % retry_every == 0 {
        0
    } else {
        current
    }
}

pub fn spawn_poller(cfg: Config, cache: Cache) {
    thread::spawn(move || {
        let mut backoff = cfg.interval;
        let mut current = 0usize;
        let n = cfg.sources.len();
        for poll in 1u64.. {
            let start = first_choice(current, poll, 60);
            let mut errors = Vec::new();
            let mut ok = false;
            for k in 0..n {
                let i = (start + k) % n;
                let src = &cfg.sources[i];
                match fetch(&src.url) {
                    Ok(body) => {
                        if i != current {
                            println!("[tinyblr] now using {}", src.name);
                        }
                        cache.store_ok(body, &src.name);
                        current = i;
                        ok = true;
                        break;
                    }
                    Err(e) => errors.push(format!("{}: {e}", src.name)),
                }
            }
            if ok {
                backoff = cfg.interval;
            } else {
                let e = errors.join("; ");
                eprintln!("[tinyblr] upstream error: {e}");
                cache.store_err(e);
                backoff = (backoff * 2).min(Duration::from_secs(120));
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
        c.store_ok(r#"{"ac":[]}"#.into(), "adsb.fi");
        let j = c.flights_json(Duration::from_secs(60));
        assert!(j.starts_with("{\"mode\":\"live\""));
        assert!(j.ends_with("\"data\":{\"ac\":[]}}"));
        assert!(j.contains("\"source\":\"adsb.fi\""));
        // Expired data falls back to unavailable.
        std::thread::sleep(Duration::from_millis(5));
        assert!(c.flights_json(Duration::from_millis(1)).contains("unavailable"));
    }

    #[test]
    fn adsb_fi_documents_are_renamed_to_ac() {
        let fi = normalize(r#"{"now":1,"aircraft":[{"hex":"801768"}]}"#.into());
        assert_eq!(fi, r#"{"now":1,"ac":[{"hex":"801768"}]}"#);
        assert!(looks_like_adsb_json(&fi));
        let lol = r#"{"ac":[{"hex":"a","aircraft":1}]}"#.to_string();
        assert_eq!(normalize(lol.clone()), lol, "adsb.lol documents are untouched");
    }

    #[test]
    fn prefers_the_primary_feed_but_sticks_with_what_works() {
        assert_eq!(first_choice(0, 7, 60), 0);
        assert_eq!(first_choice(1, 7, 60), 1);
        assert_eq!(first_choice(1, 120, 60), 0);
    }

    #[test]
    fn waits_for_the_first_poll_only_until_it_lands() {
        let c = Cache::default();
        let t = Instant::now();
        c.wait_for_first_poll(Duration::from_millis(150));
        assert!(t.elapsed() >= Duration::from_millis(150), "nothing cached: waits out the timeout");
        let c2 = c.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(50));
            c2.store_ok(r#"{"ac":[]}"#.into(), "adsb.lol (ODbL)");
        });
        let t = Instant::now();
        c.wait_for_first_poll(Duration::from_secs(5));
        assert!(t.elapsed() < Duration::from_secs(2), "returns as soon as data arrives");
        assert!(c.flights_json(Duration::from_secs(60)).starts_with("{\"mode\":\"live\""));
    }

    #[test]
    fn json_string_escapes_controls() {
        assert_eq!(json_string("a\"b\\c\n\u{1}"), "\"a\\\"b\\\\c\\n\\u0001\"");
    }
}
