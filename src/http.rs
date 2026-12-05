//! A deliberately tiny HTTP/1.1 server: GET/HEAD only, one request per
//! connection, static files plus a couple of JSON routes.

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

#[derive(Debug, PartialEq)]
pub struct Request {
    pub method: String,
    pub path: String,
}

pub struct Response {
    pub status: u16,
    pub content_type: &'static str,
    pub body: Vec<u8>,
    pub cache: &'static str,
}

impl Response {
    pub fn json(body: String) -> Self {
        Response { status: 200, content_type: "application/json", body: body.into_bytes(), cache: "no-store" }
    }
    pub fn text(status: u16, msg: &str) -> Self {
        Response { status, content_type: "text/plain; charset=utf-8", body: msg.as_bytes().to_vec(), cache: "no-store" }
    }
}

/// Parse the request line ("GET /path?query HTTP/1.1"). Query strings are dropped.
pub fn parse_request_line(line: &str) -> Option<Request> {
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next()?;
    let version = parts.next()?;
    if !version.starts_with("HTTP/1.") {
        return None;
    }
    let path = target.split(['?', '#']).next().unwrap_or("/");
    if !path.starts_with('/') {
        return None;
    }
    Some(Request { method, path: percent_decode(path)? })
}

fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Map a URL path to a file under `root`, refusing anything that escapes it.
pub fn resolve_static(root: &Path, url_path: &str) -> Option<PathBuf> {
    let rel = url_path.trim_start_matches('/');
    let rel = if rel.is_empty() || rel.ends_with('/') { format!("{rel}index.html") } else { rel.to_string() };
    let rel_path = Path::new(&rel);
    if rel.contains('\0') || rel_path.components().any(|c| !matches!(c, Component::Normal(_))) {
        return None;
    }
    Some(root.join(rel_path))
}

pub fn content_type_for(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

pub fn serve_file(root: &Path, url_path: &str) -> Response {
    let Some(path) = resolve_static(root, url_path) else {
        return Response::text(400, "bad path");
    };
    match fs::read(&path) {
        Ok(body) => Response { status: 200, content_type: content_type_for(&path), body, cache: "public, max-age=60" },
        Err(_) => Response::text(404, "not found"),
    }
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Error",
    }
}

/// Read one request from the stream, route it with `handler`, write the reply.
pub fn handle_connection<F>(mut stream: TcpStream, handler: F)
where
    F: Fn(&Request) -> Response,
{
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s.take(16 * 1024),
        Err(_) => return,
    });
    let mut line = String::new();
    if reader.read_line(&mut line).is_err() {
        return;
    }
    // Drain headers (we don't need any of them).
    let mut hdr = String::new();
    loop {
        hdr.clear();
        match reader.read_line(&mut hdr) {
            Ok(0) | Err(_) => break,
            Ok(_) if hdr == "\r\n" || hdr == "\n" => break,
            Ok(_) => {}
        }
    }
    let (resp, head_only) = match parse_request_line(line.trim_end()) {
        None => (Response::text(400, "bad request"), false),
        Some(req) if req.method == "GET" || req.method == "HEAD" => (handler(&req), req.method == "HEAD"),
        Some(_) => (Response::text(405, "method not allowed"), false),
    };
    let header = response_head(&resp);
    let _ = stream.write_all(header.as_bytes());
    if !head_only {
        let _ = stream.write_all(&resp.body);
    }
    let _ = stream.flush();
}

/// Status line and headers. JSON API responses may be read by pages on other
/// origins (e.g. the GitHub Pages copy of the front end), so they allow CORS.
pub fn response_head(resp: &Response) -> String {
    let cors = if resp.content_type == "application/json" { "Access-Control-Allow-Origin: *\r\n" } else { "" };
    format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: {}\r\n{}X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        resp.status,
        reason(resp.status),
        resp.content_type,
        resp.body.len(),
        resp.cache,
        cors
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_responses_allow_cross_origin_reads() {
        let api = response_head(&Response::json("{}".into()));
        assert!(api.contains("Access-Control-Allow-Origin: *\r\n"));
        let text = response_head(&Response::text(404, "nope"));
        assert!(!text.contains("Access-Control"));
    }

    #[test]
    fn parses_request_line_and_drops_query() {
        let r = parse_request_line("GET /api/flights?x=1 HTTP/1.1").unwrap();
        assert_eq!(r, Request { method: "GET".into(), path: "/api/flights".into() });
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse_request_line("hello").is_none());
        assert!(parse_request_line("GET foo HTTP/1.1").is_none());
        assert!(parse_request_line("GET / SPDY/3").is_none());
    }

    #[test]
    fn decodes_percent_escapes() {
        let r = parse_request_line("GET /a%20b.js HTTP/1.1").unwrap();
        assert_eq!(r.path, "/a b.js");
        assert!(parse_request_line("GET /%zz HTTP/1.1").is_none());
    }

    #[test]
    fn static_paths_cannot_escape_root() {
        let root = Path::new("/srv/web");
        assert_eq!(resolve_static(root, "/"), Some(PathBuf::from("/srv/web/index.html")));
        assert_eq!(resolve_static(root, "/js/main.js"), Some(PathBuf::from("/srv/web/js/main.js")));
        assert_eq!(resolve_static(root, "/../etc/passwd"), None);
        assert_eq!(resolve_static(root, "/js/../../x"), None);
        // An encoded traversal decodes to ".." and is refused the same way.
        let r = parse_request_line("GET /%2e%2e/secret HTTP/1.1").unwrap();
        assert_eq!(resolve_static(root, &r.path), None);
    }

    #[test]
    fn content_types() {
        assert_eq!(content_type_for(Path::new("a.js")), "text/javascript; charset=utf-8");
        assert_eq!(content_type_for(Path::new("a.json")), "application/json");
        assert_eq!(content_type_for(Path::new("a")), "application/octet-stream");
    }
}
