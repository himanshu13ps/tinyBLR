//! tinyBLR server: serves the static front end from ./web and a shared,
//! cached live-flights feed at /api/flights. Zero dependencies.
//!
//!   TINYBLR_PORT        port to listen on (default 8080)
//!   TINYBLR_WEB_ROOT    directory with index.html (default ./web)
//!   TINYBLR_OFFLINE=1   never call upstream; clients run the built-in simulation
//!   TINYBLR_SOURCE_URL  use only this ADS-B endpoint (adsb.lol/adsb.fi v2 format)
//!                       instead of adsb.lol with adsb.fi as fallback
//!   TINYBLR_RADIUS_NM   radius around KIA to fetch (default 40)
//!   TINYBLR_POLL_SECS   poll interval (default 5, min 2)

mod http;
mod upstream;

use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::Arc;
use std::thread;

use http::{Request, Response};
use upstream::{Cache, Config};

fn main() {
    let port: u16 = std::env::var("TINYBLR_PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(8080);
    let root = Arc::new(PathBuf::from(std::env::var("TINYBLR_WEB_ROOT").unwrap_or_else(|_| "web".into())));
    let offline = std::env::var("TINYBLR_OFFLINE").map(|v| v == "1").unwrap_or(false);

    if !root.join("index.html").exists() {
        eprintln!("[tinyblr] {} has no index.html; run from the repo root or set TINYBLR_WEB_ROOT", root.display());
        std::process::exit(1);
    }

    let cfg = Config::from_env();
    let cache = Cache::default();
    if offline {
        cache.store_err("server started with TINYBLR_OFFLINE=1".into());
        println!("[tinyblr] offline mode: clients will simulate flights");
    } else {
        let names: Vec<&str> = cfg.sources.iter().map(|s| s.name.as_str()).collect();
        println!("[tinyblr] polling {} every {:?}", names.join(", then "), cfg.interval);
        upstream::spawn_poller(cfg.clone(), cache.clone());
    }

    let listener = TcpListener::bind(("0.0.0.0", port)).unwrap_or_else(|e| {
        eprintln!("[tinyblr] cannot bind port {port}: {e}");
        std::process::exit(1);
    });
    println!("[tinyblr] http://localhost:{port}");

    let max_age = cfg.max_age;
    for stream in listener.incoming().flatten() {
        let root = Arc::clone(&root);
        let cache = cache.clone();
        thread::spawn(move || {
            http::handle_connection(stream, |req: &Request| match req.path.as_str() {
                "/api/flights" => {
                    cache.wait_for_first_poll(std::time::Duration::from_secs(7)); // page gives up at 8 s
                    Response::json(cache.flights_json(max_age))
                }
                "/api/health" => Response::json(cache.health_json()),
                p => http::serve_file(&root, p),
            })
        });
    }
}
