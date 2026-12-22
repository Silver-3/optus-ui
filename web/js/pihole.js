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

/* Build ip/mac lookups from Pi-hole data so device lists can name (and
   correctly type) devices the gateway itself knows nothing about:

     byIp, byMac        friendly names. Pi-hole local DNS records ("ip name"
                        strings from /config/dns) are indexed first — those are
                        the names users deliberately assign to IPs — then
                        client names from /clients fill the gaps. The gateway
                        never learns either, so without them devices Pi-hole
                        serves show as "Unknown device".
     leasedIp, leasedMac  addresses served by Pi-hole's DHCP server
                        (/dhcp/leases). Device lists use these to show the
                        real lease source instead of trusting the gateway's
                        own (often static-looking) type field.

   Every argument is a raw API response and may be missing or an error object
   ({__error}); missing data simply means fewer names. Keys are lowercased. */
export function deviceMaps(dnsCfg, clientsData, leasesData) {
  const byIp = new Map();     // "192.168.1.20" -> "living-tv"
  const byMac = new Map();    // "aa:bb:cc:dd:ee:ff" -> name
  const leasedIp = new Set();
  const leasedMac = new Set();
  const put = (map, key, val) => {
    const k = String(key ?? "").trim().toLowerCase();
    const v = String(val ?? "").trim();
    if (k && v && !map.has(k)) map.set(k, v);   // first source wins
  };

  // local DNS records — first token is the IP, the rest the name
  for (const s of dnsCfg?.config?.dns?.hosts || []) {
    const str = String(s).trim();
    const sp = str.indexOf(" ");
    if (sp < 0) continue;
    put(byIp, str.slice(0, sp), str.slice(sp + 1));
  }
  // clients — name per MAC, and per IP when the API carries one
  for (const c of clientsData?.clients || []) {
    put(byMac, c.hardware?.mac, c.name);
    for (const k of [c.client, c.ip]) {
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(String(k ?? "").trim())) put(byIp, k, c.name);
    }
  }
  // DHCP leases — which addresses Pi-hole's server is handing out
  for (const l of leasesData?.leases || []) {
    if (l.ip) leasedIp.add(String(l.ip).trim());
    if (l.hwaddr) leasedMac.add(String(l.hwaddr).trim().toLowerCase());
  }

  return { byIp, byMac, leasedIp, leasedMac };
}
