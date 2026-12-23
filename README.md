# <img src="web/favicon.svg" alt="Optus UI" width="32" height="32"> Optus UI

A complete replacement web UI for the gateway, built from scratch: a small
Python stdlib proxy server plus a dependency-free single-page app (vanilla
JS, no build step, no npm). It covers every API route documented in
[`docs/api.md`](docs/api.md).

## Run it

```sh
python3 server.py                        # http://127.0.0.1:8080
python3 server.py --host 0.0.0.0        # reachable from the LAN
python3 server.py --modem 192.168.0.1 --port 8080
```

Requirements: **python3 (stdlib only)** and the **openssl** binary (used for
the sha512-crypt login step). No pip installs, no node, no build.

Keep the admin password in `.env` (create it from `.env.example`; it's
gitignored) — `server.py` loads it automatically, and `UI_HOST`, `UI_PORT`,
`MODEM_HOST` and `MODEM_USER` can be set there too (real environment
variables and CLI flags take precedence):

```
ADMIN_PASSWORD=...
UI_HOST=0.0.0.0        # e.g. to expose the UI on the LAN
```

The password is read once at login and never stored. Open the URL, enter the
password, and you're in. Sessions live in the server's memory only — restarting
`server.py` logs everyone out.

### Run it as a service

`deploy/optus-ui.service` runs it under systemd: a dedicated `optusui` user,
read-only filesystem except the log dir, auto-restart on failure. One-time
setup on the target machine (full steps in the unit's header comments): copy
the project to `/opt/optus-ui`, create the user, `chmod 600 .env`,
`install -d` the `logs/` dir, give the watchdog's ping its capability
(`setcap cap_net_raw=ep /usr/bin/ping`), then
`systemctl enable --now optus-ui`.

## What's in it

| Area | Page | Notes |
|---|---|---|
| Overview | Dashboard, WAN / Internet | live status cards, connection type, stats |
| Wireless | Wi-Fi, Mesh, Cellular | 4 radios (2.4/5/guest), SSIDs, clients, band steering, WPS status, mesh topology |
| Network | LAN / DHCP, DNS, Hosts, NAT / Forwarding | DHCP leases, resolver config, static leases, port forwards, DMZ, UPnP |
| Security | Firewall, Parental control | firewall levels + rule table, URL filters, profiles |
| Advanced | USB, Voice, Diagnostics, System log | Samba/DLNA shares, VoIP lines, ping/traceroute/nslookup run *from the gateway*, recorded event-log history |
| Maintenance | Maintenance | firmware info, NTP, LED brightness, reboot, factory reset, backup/restore |

The sidebar shows live WAN/Wi-Fi status and polls every 30s. After a reboot the
UI watches for the gateway to come back and prompts you to re-login.

## System log (durable event history)

The gateway only keeps a small event buffer that is **cleared on every reboot**,
so it can't answer "why did the internet drop last night?". With `ADMIN_PASSWORD`
set, `server.py` runs a background **log recorder** that polls the gateway and
appends anything new to `logs/gateway.log` (gitignored). Each boot gets a
visible `==== BOOT n ====` separator, and WAN link up/down transitions are
recorded as synthetic events — the markers for an outage. The **System log**
page renders that file with level/text filtering; when recording is off it falls
back to the gateway's live buffer. Recording interval is `LOG_POLL` seconds
(default 60; `0` disables, or `--log-poll`). The file rotates itself once it
passes 4 MB.

## Internet watchdog (optional)

With `WATCHDOG=1` in `.env`, `server.py` also runs a background **watchdog**.
It pings `WATCH_TARGETS` (default `1.1.1.1 8.8.8.8`) every `WATCH_INTERVAL`
seconds; if the internet stays down for `WATCH_DOWN` seconds (default 60)
while the modem itself still answers — so a modem reboot or a lost local link
never counts — it logs in and reboots the gateway, then waits out
`WATCH_COOLDOWN` (default 600s; failed attempts cool down too, since the
gateway rate-limits logins).

Set `WATCH_WEBHOOK` to a Discord webhook URL and it posts, once per noticed
outage: *"Internet detected down, restarted modem. Back online after 2m 40s."*
— on recovery, after a triggered reboot only. Transient blips stay silent.
The link has only just come back when the notice posts, so a failed attempt
is retried (3 tries, 5s apart), and the failure line carries the server's own
error text — e.g. `HTTP 403 — {"message":"…"}` — rather than a bare status.

Every step is appended to `logs/gateway.log` as `WATCH` events, so the System
log page shows outage → reboot → recovery in one stream with the gateway's own
events. The webhook URL is a secret: keep it in `.env`, never in a committed
file.

## Pi-hole integration (optional)

If you run a [Pi-hole](https://pi-hole.net) as your DNS server, `server.py` can
fold it into the UI: DHCP leases on the LAN page, a blocking toggle + upstream
resolvers + query stats on the DNS page, Pi-hole's local DNS records and known
clients on the Hosts page, and a blocking/query stat card on the Dashboard.
Pi-hole's local DNS records (and client names) also name the devices in the
gateway's device lists — the gateway never learns the hostnames of devices
Pi-hole's DHCP serves — and Pi-hole's lease table corrects the Hosts page's
lease-type column. Everything Pi-hole-fed is marked with a **Pi-hole** pill,
and a Pi-hole outage never breaks a page — the cards just disappear or show a
warning.

It's off until you set `PIHOLE_HOST` (and `PIHOLE_PASSWORD`) in `.env`. One
write is exposed — pause/resume DNS blocking, behind a confirm dialog. Full
details, config and troubleshooting: [`docs/pihole.md`](docs/pihole.md).

## Architecture

```
browser ──► server.py (static SPA + auth proxy) ──► modem REST API
              │  · local login (challenge → sha512-crypt → session)
              │  · per-browser sessions, cookies kept in memory
              │  · JSON bodies → form-urlencoded (what the modem expects)
              │  · adds CSRF header + Origin/Referer on writes
              └  · multipart bodies passed through (backup restore)

browser ──► server.py ──► Pi-hole API   (optional; /api/pihole/* passthrough,
                                          one shared server-side session)

server.py ──► ping targets ──► modem reboot API + webhook
              (optional watchdog thread; WATCH events → logs/gateway.log)
```

- `server.py` — proxy + static server + log recorder + internet watchdog
  (stdlib only)
- `web/` — the SPA: `index.html`, `css/style.css`, `js/{app,api,ui,pihole}.js`,
  `js/pages/*.js` (one module per page)
- `logs/gateway.log` — the recorded event history (created at runtime, gitignored)
- `deploy/optus-ui.service` — systemd unit for running it as a service
- `docs/api.md` — the reverse-engineered API map this UI was built from
- `docs/pihole.md` — the Pi-hole integration: config, routes, troubleshooting

## Important caveats

**Write payload format.** The router's own JS bundle (`main.<hash>.js`) is
served at the firmware root and exposes the exact contracts the stock UI uses
— the diagnostics page was verified against it. Elsewhere, writes mirror the
*field names the GET endpoints return* as flat form-urlencoded objects. Nested
structures are flattened by dropping them; every page therefore sends flat
fields only. If a write is rejected, the gateway's error message is surfaced
verbatim in the UI.

**Diagnostics** (`/api/v1/internet_utilities/{ping,nslookup,traceroute}_config`)
are two-step PUT flows (verified live): set the config (`host`, tool-specific
fields, `interface=WAN`), then PUT the state route with `requested=true` to
run it, and poll the state endpoint for results. These routes reject GET/POST
with 405 — hence PUT.

**Deliberately not exposed** (unprobed and/or destructive — use the stock UI):

- Firmware upload (`POST /cgi-bin/upload_firmware.cgi`) — a wrong image can
  brick the modem
- Wi-Fi schedule editing
- Mesh-node reboot / factory reset
- APN editing beyond viewing

**Broken routes on this unit** (`[✗]` / `⚠` in `docs/api.md`, e.g. `BackupManagement/backupFileURL`
GET → 500, speedtest, tcpdump) degrade gracefully: pages catch the error and
show a note instead of crashing.

## Safety

- Testing was read-only: no writes, no reboots, no resets were performed
  against the live modem, and existing NAT rules were left untouched.
- Destructive actions (reboot, factory reset, restore) sit behind explicit
  confirmation dialogs; factory reset additionally requires typing
  `FACTORY RESET`.
- The proxy binds to `127.0.0.1` by default. If you expose it with
  `--host 0.0.0.0`, anyone on the LAN can reach the login page — the modem
  itself rate-limits logins, but put it behind a firewall/tunnel if you don't
  trust the LAN.
- The internet watchdog reboots the gateway automatically. It's off by
  default, but when enabled a sustained outage really does reboot the modem —
  check `WATCH_DOWN`/`WATCH_COOLDOWN` suit your network before turning it on.
- The modem speaks plain HTTP on the LAN; the proxy doesn't add TLS.
