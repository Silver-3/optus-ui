// Pi-hole integration helpers.
//
// All Pi-hole traffic goes through server.py's /api/pihole/ proxy — the app's
// CSP (connect-src 'self') means the browser can never call pi.hole directly.
// Every card fed by Pi-hole carries a "Pi-hole" pill so data provenance is
// always visible. When the integration isn't configured (or Pi-hole can't be
// reached) pages simply skip their Pi-hole cards.

import { api } from "./api.js";
import { pill, fmt } from "./ui.js";

const PREFIX = "/api/pihole";

let cache = null;     // last /api/pihole/status object
let cacheAt = 0;      // when it was fetched
const TTL = 30_000;   // re-check after 30s so toggles/reboots show up

// GET /api/pihole/status — gates every Pi-hole card. Never throws: failures
// come back as {configured:false} so pages just don't render the cards.
export async function status(force = false) {
  if (!force && cache && Date.now() - cacheAt < TTL) return cache;
  try {
    cache = await api.get(`${PREFIX}/status`);
    cacheAt = Date.now();
  } catch {
    cache = { configured: false };
  }
  return cache;
}

// Read a Pi-hole endpoint; errors become {__error} so the all()/ok() pattern
// from api.js keeps working (one dead endpoint can't sink a page).
export function get(path) {
  return api.get(PREFIX + path).catch(e => ({ __error: String(e?.message || e) }));
}

// Drop the cached status (call after a write, before reloading the page).
export function invalidate() {
  cache = null;
}

// Write a Pi-hole endpoint — errors propagate so callers can toast them.
export function post(path, body) {
  return api.post(PREFIX + path, body);
}

// Provenance badge for every card fed by Pi-hole.
export function badge() {
  return pill("Pi-hole", "accent");
}

// Pi-hole timestamps are unix epochs; fmt.ago() wants an ISO string.
export function agoEpoch(sec) {
  if (!sec) return "—";
  const d = new Date(Number(sec) * 1000);
  return isNaN(d.getTime()) ? "—" : fmt.ago(d.toISOString());
}
