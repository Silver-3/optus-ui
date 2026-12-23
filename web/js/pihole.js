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

     byIp, byMac        friendly names, most-deliberate source first:
                        1. Pi-hole local DNS records ("ip name" strings from
                           /config/dns) — names users deliberately assign;
                        2. client names from /clients (configured in Pi-hole);
                        3. network-device hostnames from /network/devices —
                           what Pi-hole actually observed on the network
                           (mDNS/DHCP hostnames like "chris-desktop.lan");
                        4. DHCP lease hostnames from /dhcp/leases — the name
                           a device requested when Pi-hole's server leased it
                           an address. The gateway never learns any of these,
                           so without them devices Pi-hole serves show as
                           "Unknown device". First source wins per key.
     leasedIp, leasedMac  addresses served by Pi-hole's DHCP server
                        (/dhcp/leases). Device lists use these to show the
                        real lease source instead of trusting the gateway's
                        own (often static-looking) type field.

   Every argument is a raw API response and may be missing or an error object
   ({__error}); missing data simply means fewer names. Keys are lowercased. */
export function deviceMaps(dnsCfg, clientsData, leasesData, netDevices) {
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
  // network devices — the hostnames Pi-hole observed per MAC and per IP
  // (its /network/devices table; where names like "chris-desktop.lan" live)
  for (const d of netDevices?.devices || []) {
    let name = "";
    for (const a of d.ips || []) {
      const nm = String(a.name ?? "").trim();
      if (!nm) continue;
      put(byIp, a.ip, nm);
      name = name || nm;
    }
    if (name) put(byMac, d.hwaddr, name);
  }
  // DHCP leases — which addresses Pi-hole's server is handing out, and the
  // hostname each one requested (the lease "name" is "*" for wildcard
  // reservations — not a real name)
  for (const l of leasesData?.leases || []) {
    if (l.ip) leasedIp.add(String(l.ip).trim());
    if (l.hwaddr) leasedMac.add(String(l.hwaddr).trim().toLowerCase());
    const nm = String(l.name ?? "").trim();
    if (nm && nm !== "*") {
      put(byIp, l.ip, nm);
      put(byMac, l.hwaddr, nm);
    }
  }

  return { byIp, byMac, leasedIp, leasedMac };
}
