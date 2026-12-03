# Show HN draft

**Title:** Show HN: tinyBLR – A tiny live replica of Bengaluru, with Silk Board traffic

**URL:** https://<your-deployment>  (fill in once deployed)

**First comment:**

Hi HN! After seeing Tiny SFO last week I wanted the same for my city, Bengaluru.

tinyBLR is an isometric pixel-art model of Kempegowda International Airport
(BLR) with live aircraft from the community-run adsb.lol ADS-B feed. Planes
land, roll out and taxi in real time; aircraft on a runway snap to its
centreline, and everything between 5-second polls is dead-reckoned so it moves
smoothly. Click one to follow it.

Below the map is Namma Metro. BMRCL doesn't publish live train positions, so
the Purple, Green and Yellow lines are simulated from the published headways,
in IST, for whoever is watching. Try `?at=09:15` for rush hour.

Things I enjoyed:

- The server is a few hundred lines of std-only Rust (no crates at all). It
  polls upstream once for all viewers and caches, so adsb.lol sees one request
  every 5 s whatever the traffic.
- The front end is plain JS modules and one canvas, with no build step. It
  renders the world at half resolution and scales it up for the pixel look.
- When live data is unavailable, it falls back to a deterministic simulation
  derived from the clock, so everyone sees the same sky.
- There are Easter eggs: a cow that stops traffic, autos that honk, a filter
  coffee stall with airport pricing, the Blue Line to the airport ("coming
  soon™"), and a Silk Board junction that never clears.

What's real: aircraft (when live). What's simulated: metro, road traffic.
What's drawn: the airport layout, roughly to scale.

I'd love feedback, especially from anyone who knows KIA's layout well enough
to tell me how wrong my runways are.

Code (MIT): https://github.com/himanshu13ps/tinyBLR

## Posting checklist

- [ ] Deploy (any VM or container host; the binary needs `curl`). Check that `/api/health` shows `has_data: true`.
- [ ] Calibrate runway positions against OpenStreetMap (`web/js/geo.js`).
- [ ] Post Tuesday–Thursday, ~8–10am US Eastern (6:30–8:30pm IST).
- [ ] Stay in the comments for the first 2–3 hours.
