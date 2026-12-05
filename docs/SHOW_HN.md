# Show HN draft

**Title:** Show HN: tinyBLR – A tiny live replica of Bengaluru airport

**URL:** https://<your-deployment>  (fill in once deployed)

**First comment:**

Hi HN! After seeing Tiny SFO last week I wanted the same for my city, Bengaluru.

tinyBLR is an isometric pixel-art model of Kempegowda International Airport
(BLR), drawn from OpenStreetMap, with live aircraft from the community-run
adsb.lol ADS-B feed. Planes
land, roll out and taxi in real time; aircraft on a runway snap to its
centreline, and everything between 5-second polls is dead-reckoned so it moves
smoothly. Click one to follow it.

The runways, taxiways, aprons, both terminals (T2's garden roof included),
jet bridges and roads all come from OpenStreetMap. When live data is down, the
simulated planes taxi along the real taxiway network to the real gates.

Things I enjoyed:

- The server is a few hundred lines of std-only Rust (no crates at all). It
  polls upstream once for all viewers and caches, so adsb.lol sees one request
  every 5 s whatever the traffic.
- The front end is plain JS modules and one canvas, with no build step. It
  renders the world at half resolution and scales it up for the pixel look.
- When live data is unavailable, it falls back to a deterministic simulation
  derived from the clock, so everyone sees the same sky.
- There are small Easter eggs: a cow that stops traffic on the approach road,
  autos that honk, and a filter coffee stall with airport pricing.

What's real: aircraft (when live) and the airport layout (OSM). What's
simulated: road traffic, and aircraft when the feed is unavailable.

I'd love feedback, especially from anyone who knows KIA well. If something is
wrong on the map, fixing it in OpenStreetMap fixes it here too.

Code (MIT): https://github.com/himanshu13ps/tinyBLR

## Posting checklist

- [ ] Deploy to Fly.io (README "Deploy to Fly.io"). Check that https://tinyblr.fly.dev/api/health shows `has_data: true`.
- [ ] Post Tuesday–Thursday, ~8–10am US Eastern (6:30–8:30pm IST).
- [ ] Stay in the comments for the first 2–3 hours.
