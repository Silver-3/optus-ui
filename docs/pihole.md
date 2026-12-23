# Pi-hole integration

Optional integration with a Pi-hole instance (developed and verified against
**v6.4.3**). It is **off by default**: with no `PIHOLE_HOST` in the
environment, the UI never mentions Pi-hole and no Pi-hole code path runs.

Everything the UI shows from Pi-hole goes through `server.py` — the app's CSP
(`connect-src 'self'`) means a browser tab can never talk to Pi-hole directly.

## Enable it

Add to `.env` (or export the variables, or pass CLI flags — the precedence is
CLI flag > environment > `.env`):

```
PIHOLE_HOST=pi.hole            # host[:port], or a full URL; scheme optional, default http
PIHOLE_PASSWORD=...            # web password or an app password
PIHOLE_TLS_VERIFY=1            # only for https:// instances (default: on)
```

CLI equivalents: `--pihole`, `--pihole-password`, `--pihole-verify-tls`.

**Password notes.** In Pi-hole's web UI, *Settings → App passwords* can
create credentials that are **read-only by default** unless
`webserver.api.app_sudo` is enabled there. If you want this UI to flip the
blocking toggle, either use your main web password or enable API sudo for the
app password. A read-only credential still powers every read-only card; the
toggle will just report the 403.

## How the session works

Pi-hole v6's API is session-based (`POST /api/auth` → sid, sent as the
`X-FTL-SID` header; sessions are **per source IP** and capped). `server.py`
therefore keeps **one shared server-side session** for all browsers:

- The sid lives in the `Pihole` object and is refreshed lazily on 401
  (re-login + one retry).
- Unauthenticated calls to Pi-hole endpoints return **401** through the proxy
  just like the gateway API does — except `/api/pihole/status` when the
  integration is off, which answers `{configured:false}` with a 200 so the
  login page never sees an error.

## Routes

| Route | What it does |
|---|---|
| `GET /api/pihole/status` | Local aggregation, **never returns a server error**: when the integration is off it answers `{configured:false}` (200, even unauthenticated); when configured it needs a UI session like every other API route, and reports reachability problems as `{reachable:false, error:"…"}` instead of an HTTP error. The UI uses `configured` to hide every Pi-hole card. |
| `/api/pihole/<path…>` | Passthrough to Pi-hole `/api/<path…>`. JSON is forwarded as-is (unlike the gateway proxy there is no form conversion). `GET`/`POST`/`PUT`/`DELETE`/`PATCH` are proxied. |
| Writes via the proxy | Require the `X-UI: 1` header, same rule as the gateway API — a drive-by form POST from another origin can't toggle your DNS. |

A Pi-hole error response (e.g. `{error:{key,message}}`) is forwarded verbatim,
so the UI can show the real message.

### Endpoints the UI actually uses

| Pi-hole endpoint | Used by | Shown as |
|---|---|---|
| `GET /api/auth` + `X-FTL-SID` | (session) | — |
| `GET /api/info` (version) | status | `version.core.local.version` |
| `GET /api/dns/blocking` | status | `blocking`: `"enabled"` / `"disabled"` / `"enabled_until"` string |
| `GET /api/dhcp/leases` | LAN + Hosts pages | "DHCP leases" card (`leases[]` with `ip`, `hwaddr`, `name`, `expires`); on Hosts the lease table also corrects the Type column — devices it lists are "DHCP · Pi-hole", not "static lease" |
| `GET /api/config/dns` | DNS + Hosts + Dashboard | upstream resolvers; local records from `config.dns.hosts` — also the device-name lookup for both device lists |
| `GET /api/stats/summary` | DNS + Dashboard | `queries.total/blocked/percent_blocked/unique_domains` |
| `GET /api/clients` | Hosts + Dashboard | "Clients seen by Pi-hole" card (`clients[]` with `client`, `name`, `comment`, `date_modified`; the card hides when the list is empty); client names are a device-name source |
| `GET /api/network/devices` | Hosts + Dashboard | Device-name lookup: the hostnames Pi-hole observed per MAC and per IP (mDNS/DHCP names like `chris-desktop.lan`) — feeds the same device-name maps |
| `POST /api/dns/blocking` | DNS page toggle | body `{blocking: bool, timer: null}` — the **only** Pi-hole write this UI performs |

## UI rules

- **Provenance:** every card or stat fed by Pi-hole carries a **Pi-hole** pill.
- **Device names:** the gateway never learns the hostnames of devices it
  doesn't serve DHCP to, so its device lists (Dashboard "Recently seen
  devices", Hosts "Known devices") fall back to Pi-hole, most-deliberate
  source first: a local DNS record for the IP (the names users deliberately
  assign), the gateway's own hostname, a Pi-hole client name, a
  network-device hostname from `/api/network/devices` (what Pi-hole actually
  observed, e.g. `chris-desktop.lan`), then the DHCP lease's requested
  hostname. The DHCP lease table is the truth for devices Pi-hole serves —
  they show as **DHCP · Pi-hole** instead of "static lease".
- **Graceful degradation:** a Pi-hole failure never breaks a page. Cards are
  skipped when `configured:false`; when Pi-hole is configured but unreachable
  the card shows a warning note instead of data.
- **One write, one place:** the blocking toggle (DNS page) sits behind a
  confirm dialog. Nothing else in the UI mutates Pi-hole state.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| No Pi-hole cards anywhere | `PIHOLE_HOST` unset, or `/api/pihole/status` says `configured:false` |
| Card shows "didn't answer" | Pi-hole down, wrong host/port, or TLS mismatch (try `PIHOLE_TLS_VERIFY=0` for self-signed certs) |
| Toggle reports 401/403 | App password without API sudo — use the main password or enable sudo for the app password |
| 401 in the browser console | Your optus-ui session expired — re-login; the Pi-hole session is managed server-side |