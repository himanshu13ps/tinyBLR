// Passenger-facing flight labels: callsign IGO6526 -> "6E 6526", routes and
// search. Data: web/data/flights.json (scripts/build_flight_data.py, from the
// CC0 Virtual Radar Server standing data).
//
// Radio callsigns are not always the flight number: airlines give some
// flights lettered callsigns (IGO87MR) to avoid confusable numbers. Those
// can't be turned into a flight number from free data, so they keep the
// callsign, with the airline's IATA code alongside.

let data = { airlines: {}, airports: {}, routes: {} };

export function setFlightInfo(doc) {
  data = { airlines: doc.airlines || {}, airports: doc.airports || {}, routes: doc.routes || {} };
}

export async function loadFlightInfo(url = "data/flights.json") {
  const res = await fetch(url);
  if (!res.ok) throw new Error("flight info HTTP " + res.status);
  setFlightInfo(await res.json());
}

const CALLSIGN = /^([A-Z]{3})([0-9][0-9A-Z]{0,4})$/;

/** Label parts for a callsign. `flight` is the IATA flight number when it can
 *  be derived exactly ("6E 6526"), else null. */
export function flightLabel(callsign) {
  const cs = (callsign || "").trim().toUpperCase();
  const m = CALLSIGN.exec(cs);
  const airline = m ? data.airlines[m[1]] : null;
  let flight = null;
  if (m && airline && /^\d+$/.test(m[2])) flight = `${airline[0]} ${Number(m[2])}`;
  return {
    callsign: cs,
    flight,
    iata: airline ? airline[0] : "",
    airline: airline ? airline[1] : "",
    // What to show first: the flight number if known, else the callsign.
    primary: flight || cs,
    route: routeFor(cs),
  };
}

/** Crowd-sourced route for a callsign: { codes: ["BLR", "AMD"], cities, text }. */
export function routeFor(callsign) {
  const r = data.routes[(callsign || "").trim().toUpperCase()];
  if (!r) return null;
  const stops = r.split("-").map((icao) => data.airports[icao] || [icao, ""]);
  return {
    codes: stops.map((s) => s[0]),
    cities: stops.map((s) => s[1]),
    text: stops.map((s) => s[0]).join(" → "),
  };
}

const squash = (s) => String(s || "").toUpperCase().replace(/[\s-]/g, "");

/** Does aircraft p match a search like "6E6545", "6e 6545", "IGO87MR",
 *  "VT-ILW", "AMD" (a route airport) or an airline name? */
export function matchesQuery(p, query) {
  const q = squash(query);
  if (!q) return true;
  const l = flightLabel(p.callsign);
  const fields = [l.flight, l.callsign, p.reg, p.hex, p.type, l.airline];
  if (fields.some((f) => f && squash(f).includes(q))) return true;
  return !!l.route && q.length === 3 && l.route.codes.includes(q);
}

/** True for queries shaped like an IATA flight number ("6E6545"). */
export function looksLikeFlightNumber(query) {
  return /^[A-Z0-9]{2}\d{1,4}$/.test(squash(query));
}
