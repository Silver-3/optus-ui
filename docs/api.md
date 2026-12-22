# Optus Sagemcom F@st 5393 — REST API Reference

Reverse-engineered map of the router's web API, probed live on **2026-12-22**.

| | |
|---|---|
| Device | Sagemcom **F@st 5393** (`FAST5393LTE-A`, gateway id `FAST5393LTE`) |
| Firmware | `SGKY10001970` (recovery `SGKY10001870`) |
| Base URL | `http://192.168.0.1` — **plain HTTP, no TLS** |
| API root | `/api/v1/...` (some `/api/v2/...` routes also live) |
| Login user | `optus` (fixed); password = the one on the base sticker (here: `ADMIN_PASSWORD` in `.env`) |
| Content type | `application/x-www-form-urlencoded` (not JSON) |
| Session | cookie-based; every endpoint except the login pair returns **401** without a valid session |

**Legend**

- **Method markers:** `[✓]` = verified live (probed or confirmed working) · `[js]` = inferred from the web-UI JavaScript bundle (the method the official UI calls) · `[✗]` = route exists in firmware but returns **404 on this unit** (other models/feature flags)
- Write endpoints were **not** probed (to avoid changing router state); their methods come from analysis of the UI bundle. Destructive endpoints (factory reset, restore, WPS PINs, reboots) were never called.
- Error responses are JSON: `{"exception":{"domain":"<path>","code":"<n>","errors":[{"name":"","reason":"..."}]}}`

---

## 1. Authentication

The web UI logs in with a salted double-SHA-512 challenge:

1. `POST /api/v1/login-params` with `login=optus` → response sets `salt` and `nonce` cookies (send `nonce=0` initially).
2. Compute `crypt = sha512-crypt(password, salt)` (e.g. `openssl passwd -6 -salt "$SALT" "$PASS"`), strip the leading `$6$` → `dn`. Generate a random 19-digit `cnonce`.
   - `step1 = sha512hex("optus:" + nonce + ":" + dn)`
   - `auth_key = sha512hex(step1 + ":0:" + cnonce)`
3. `POST /api/v1/login` with `login=optus&auth_key=...&cnonce=...` → sets the session cookie and `__Host-csrf_token`.
4. Send all cookies back on every request; for **write** requests also send `X-CSRF-Token: <__Host-csrf_token>`.

| Method | Route | What it does |
|---|---|---|
| POST | `/api/v1/login-params` | `[✓]` Login step 1 — returns `salt` + `nonce` cookies |
| POST | `/api/v1/login` | `[✓]` Login step 2 — `auth_key` + `cnonce` → session cookie + CSRF token |
| POST | `[js]` `/api/v1/webguisession-login` | Alternate web-GUI session login (not probed) |
| POST | `[js]` `/api/v1/logout` | End the session (not probed — kills your own session) |
| GET | `/api/v1/authenticated` | `[✓]` Is the current session authenticated? → `[{"authenticated":"true"}]` |
| POST | `[js]` `/api/v1/change-password` | Change the admin password (never probed) |
| GET/POST | `/api/v1/session-timeout` | `[✓]` GET → `{"timeout":600}` (idle session timeout, seconds); POST sets it |
| GET | `/api/v1/get_user` | Current UI user (not probed) |
| GET | `/api/v1/user-state/{id}` | `[✗]` User login state |
| GET | `/api/v1/profile` | `[✗]` UI profile |

## 2. Device & maintenance

| Method | Route | What it does |
|---|---|---|
| GET | `/api/v1/device` | `[✓]` Full device info: model, serial, firmware versions (main/running/reco/bootloader), uptime, boot count, temperature, display/luminosity, connection flags (ipv4/ipv6/ftth/mobile) |
| GET | `/api/v1/device/features` | `[✓]` Feature flags per module (`wifi`, `guest`, `bandsteering`, `voip`, `firewall`, `dyndns`, `dlna`, `parental_control`, `bridge_mode`, `ipv6`, `acs`, …) — drives which UI pages appear |
| GET | `/api/v1/optus/landing` | `[✓]` Serial, hardware version, firmware, uptime, `connection_type` (`FTTH` on this unit) |
| GET | `/api/v1/app/gateway` | `[✓]` Gateway model name → `[{"gateway":"FAST5393LTE"}]` |
| POST | `/api/v1/device/reboot` | `[✓]` **Reboot the router** — confirmed working live. Connection drops for a few minutes |
| POST | `[js]` `/api/v1/device/factory` | **Factory reset** — destructive, never called |
| GET | `/api/v1/device/delays` | `[✓]` Reset/reboot delays → `{"reset_delay":90,"reboot_delay":60}` |
| GET | `/api/v1/device/log` | `[✓]` System log entries (`date`, `log` level, `module`, `param`) |
| GET | `/api/v1/device/log-level` | `[✓]` Current log level → `[{"log_level":"Debug"}]` |
| GET/POST | `[js]` `/api/v1/device/files` | `[✗ GET→405]` Upload device files (e.g. certs/firmware) — POST only |
| GET | `/api/v1/device/log-parameters` | `[✗]` Log parameters |
| GET | `/api/v1/deviceInfo` | `[✗]` Device info (alias) |
| GET/POST | `[js]` `/api/v1/ntp` | `[✓]` NTP config — enabled, server `time01.syd.optus.net...`, sync status; POST to change |
| GET | `/api/v1/available_timezones` | `[✗]` Timezone list |
| GET | `/api/v1/BackupManagement/backupFileURL` | `[⚠ GET→500]` URL of a config backup file |
| POST | `[js]` `/api/v1/BackupManagement/backup` | Request a config backup (never probed) |
| POST | `[js]` `/api/v1/BackupManagement/restore` | **Restore config from backup** — destructive, never called |
| GET | `/api/v1/FirmwareUpgrade` | `[✗ GET→405]` Check/request firmware upgrade (`?requested=true`); actual upload is `POST /cgi-bin/upload_firmware.cgi` (multipart) |
| GET | `/api/v1/GuiUpgrade` | UI/firmware upgrade page data (never probed) |
| GET/POST | `/api/v1/acs` | `[⚠ GET→500]` TR-069 ACS (Optus auto-configuration server) status |
| GET | `/api/v1/assistance` | `[✗]` Assistance/info page data |
| GET | `/api/v1/home` | `[✗]` Home dashboard data |
| GET | `/api/v1/led` | `[✗]` LED brightness (model has no display LED control; feature flag off) |

## 3. WAN / internet connection

| Method | Route | What it does |
|---|---|---|
| GET | `/api/v1/wan/status` | `[✓]` WAN link status → `[{"status":"Up","lastchange":"2747"}]` |
| GET/PUT | `/api/v1/wan/ipv4` | `[✓]` WAN IPv4 config — addressing type (DHCP/STATIC/PPPoE), address, subnet, gateway, DNS |
| GET/PUT | `/api/v1/wan/ipv6` | `[✓]` WAN IPv6 (address/prefix/enable — disabled on this unit) |
| GET | `/api/v1/wan/ethernet` | `[✓]` Ethernet WAN link: state, bitrate (1000), mode (FULL), MAC |
| GET | `/api/v1/wan/ip/stats` | `[✓]` WAN rx/tx packet & byte counters (with error/discard counts) |
| GET/PUT | `/api/v1/ipv6/enable` | `[✓]` Global IPv6 enable flag |
| GET/PUT | `/api/v1/bridge-mode` | `[✓]` Bridge mode flag + gateway IP (currently off) |
| GET | `/api/v1/network_parameters` | `[⚠ GET→500]` Network parameters |
| GET | `/api/v1/ethwan` | `[✗]` Ethernet WAN (other models) |
| GET/PUT | `[js]` `/api/v1/wan/gpon`, `/api/v1/wan/gpon/ploam_password` | `[✗]` GPON WAN / PLOAM password (Fibre GPON models) |

## 4. Cellular / LTE (backup WAN)

This unit is an LTE gateway; it currently runs on FTTH (ethernet WAN) so the cellular interface is `DORMANT`.

| Method | Route | What it does |
|---|---|---|
| GET | `/api/v1/optus/cellular` | `[✓]` Cellular interface overview: id, status (`DORMANT`), access technology, signal |
| GET/PUT | `/api/v1/optus/cellular/lock` | `[✓]` Cellular band/carrier lock → `[{"lock":"ENABLED"}]` |
| GET | `/api/v2/cellular/interface/1` | `[✓]` Detailed cellular interface: IMEI, firmware, status, registration |
| GET/PUT | `[js]` `/api/v1/cellular/interface/{id}` | `[✗ GET→405]` v1 cellular interface config — write-only |
| GET | `/api/v1/cellular/access_point` | `[✓]` APN list (id, enable, apn name) |
| POST/PUT | `[js]` `/api/v1/cellular/access_point/{id}` | Edit/add APN (never probed) |
| GET | `/api/v1/cellular/network_type` | `[✓]` Cellular network type (empty when no LTE session) |
| GET | `/api/v1/cellular/provider` | `[✓ 204]` Cellular provider (no content when idle) |
| GET | `/api/v1/cellular/interface/usim/status` | `[✓]` SIM card status |
| GET | `/api/v1/cellular/interface_5g` | `[✗]` 5G interface |
| GET/PUT | `[js]` `/api/v1/cellular-backup/interface` | `[✗]` Cellular backup interface toggle |

## 5. LAN, DHCP, DNS & routing

| Method | Route | What it does |
|---|---|---|
| GET/PUT | `/api/v1/dhcp` | `[✓]` DHCP server config (state, enable, address pool min/max) |
| GET | `/api/v1/dhcp/leases` | `[✓]` DHCP lease list |
| GET/POST/PUT | `/api/v1/dhcp/clients` | `[✓]` Static DHCP clients (reserved IPs) |
| PUT/DELETE | `[js]` `/api/v1/dhcp/clients/{id}` | `[✗ GET→405]` Edit/remove a static client |
| GET | `/api/v1/dhcp/default` | `[✗]` Default DHCP config |
| GET | `/api/v1/lan/stats` | `[✓]` LAN interfaces (eth0…) with MAC, status, counters |
| GET/PUT | `/api/v1/routing/ipv4_forwarding` | `[✓]` Static routes (dest, mask, gateway, metric) |
| GET | `/api/v1/lan/ipv6` | `[✗]` LAN IPv6 |
| GET | `/api/v1/dns` | `[✓]` DNS server summary (primary/secondary v4/v6) |
| GET/PUT | `/api/v1/dns/ipv4` | `[✓]` IPv4 DNS config — mode (STATIC/DHCP), provider list (openDNS…), servers |
| GET/PUT | `/api/v1/dns/ipv6` | `[✓]` IPv6 DNS (disabled here) |
| PUT | `/api/v1/dns/dynamic_dns` | `[✗ GET→405]` Configure dynamic DNS (write-only) |
| GET/POST/PUT/DELETE | `/api/v1/dns/dynamic_dns_clients` | `[✓]` Dynamic DNS client entries (DynDNS, ChangeIP, …) |
| GET | `/api/v1/dns/dynamic_dns_servers` | `[✓]` Supported DDNS providers list |
| GET/PUT | `[js]` `/api/v1/dns/dynamic_dns/config` | `[✗]` DDNS config (v1 variant) |
| — | `/api/v2/dynamic-dns/{clients,servers,clients/hostname}` | `[✗]` v2 DDNS routes (other models) |

## 6. NAT, firewall, port forwarding

All four NAT rule operations are **confirmed working**.

| Method | Route | What it does |
|---|---|---|
| GET/PUT | `/api/v1/nat` | `[✓]` NAT enable flag |
| GET | `/api/v1/nat/rules` | `[✓]` **List port-forward rules** — id, enable, description, service, protocol, internalIP/Port, externalPort/EndPort |
| POST | `/api/v1/nat/rules` | `[✓]` **Add a port-forward rule** — form fields: `enable`, `description`, `service=OTHER`, `protocol` (TCP/UDP/BOTH), `ipaddress`, `externalPort`, `internalPort`, `externalEndPort`, optional `ipremote` |
| PUT | `/api/v1/nat/rules/{id}` | `[✓]` **Edit/toggle a rule** (partial form works for enable toggle) |
| DELETE | `/api/v1/nat/rules/{id}` | `[✓]` **Delete a rule** |
| GET/PUT | `/api/v1/nat/dmz` | `[✓]` DMZ host config (ipaddress, state) |
| GET | `/api/v1/upnp/igd` | `[✓]` UPnP-IGD state (enable, uuid, port entries) |
| GET/PUT | `/api/v1/advanced/upnp` | `[✓]` UPnP enable → `[{"UPNPEnable":true}]` |
| GET/PUT | `/api/v1/firewall` | `[✓]` Firewall state & security level (this unit: level 2) |
| GET/POST/PUT/DELETE | `/api/v1/firewall/rules` | `[✓]` Custom firewall rules (chain, protocol, ports, action) |
| GET/PUT | `[js]` `/api/v1/firewall/pingrespond` | `[⚠ GET→500]` Respond-to-ping (ICMP echo) setting |
| GET | `[js]` `/api/v1/firewall/portblacklist` | `[⚠ GET→500]` Port blacklist |
| GET | `/api/v1/port_triggering` | `[⚠ GET→500]` Port-triggering rules |
| POST | `/api/v1/port_triggering` / `/api/v1/add_port_triggering` | `[js]` Add port-triggering rule |
| POST | `[js]` `/api/v1/enable_port_triggering` | Enable/disable a triggering rule |
| PUT/DELETE | `[js]` `/api/v1/port_triggering/{id}`, `/api/v1/delete_port_triggering_rule/{id}` | `[✗ GET→405]` Edit/remove triggering rule |
| GET | `/api/v1/port_mirroring` | `[✗]` Port mirroring |
| GET/PUT | `[js]` `/api/v2/advanced/nat-alg` | `[✗]` NAT ALG settings (SIP/PPTP etc.) |

## 7. Wireless

| Method | Route | What it does |
|---|---|---|
| GET | `/api/v1/wireless` | `[✓]` All radios in one response (2.4 GHz + 5 GHz config blocks) |
| GET/PUT | `/api/v2/wireless/24` | `[✓]` **2.4 GHz radio + SSID config** (enable, standard, channel, SSID, password, isolation…) |
| GET/PUT | `/api/v2/wireless/5` | `[✓]` **5 GHz radio + SSID config** |
| GET/PUT | `/api/v2/wireless/guest24` | `[✓]` 2.4 GHz **guest** network config |
| GET/PUT | `/api/v2/wireless/guest5` | `[✓]` 5 GHz guest network config |
| GET | `/api/v2/wireless/stats/24` · `/stats/5` | `[✓]` Per-band radio statistics (bitrate, rx/tx) |
| GET | `/api/v2/wireless/assoclist/24` · `/assoclist/5` | `[✓]` Clients associated per band (host list) |
| GET | `/api/v1/wireless/ssid_status` | `[✓]` Band up/down flags (`2_4g`, `5g`, guests, `5g_bh` backhaul) |
| GET | `/api/v1/ssid_default` | `[✓]` Whether SSIDs are at defaults + their values |
| GET/PUT | `/api/v1/wireless/bandsteering` | `[✓]` Band steering enable |
| GET/POST/PUT | `/api/v1/wireless/wps` | `[✓]` WPS config (enabled per band, methods: PushButton,PIN) |
| POST | `[js]` `/api/v1/wireless/wps/pushbutton` | Start WPS push-button session (action — never probed) |
| POST | `[js]` `/api/v1/wireless/wps/clientpin` · `/gwpin` | WPS client/gateway PIN enrolment (actions — never probed) |
| — | `/api/v2/wireless/pairing/wps/{pushbutton,clientpin,gwpin}/:alias` | `[✗]` v2 WPS pairing (other models) |
| GET | `/api/v1/wireless/acl` | `[⚠ GET→500]` Wi-Fi MAC-filter (ACL) status |
| POST/PUT/DELETE | `[js]` `/api/v1/wireless/acl/rules` | `[✗ GET→405]` MAC-filter rules — write-only |
| GET/PUT | `[js]` `/api/v1/wireless/guest/settings` | `[✗]` Legacy guest settings (use `guest24`/`guest5` instead) |
| GET | `/api/v1/wireless/high-channel` | `[✗]` High-channel selection |
| GET | `/api/v1/wireless/scheduler` (+ `/day/{id}`) | `[✗]` Wi-Fi on/off scheduler |
| GET/POST | `[js]` `/api/v2/wireless/wirelessScan/{scan,results/…}` | `[✗]` Wi-Fi site survey |
| GET/PUT | `[js]` `/api/v2/wireless/{ATFenable,stats,default,assoclist}/{band}` | ATFenable/default → `[✗]`; stats/assoclist work with `24`/`5` (above) |

## 8. Hosts & connected devices

| Method | Route | What it does |
|---|---|---|
| GET/POST | `/api/v1/hosts` | `[✓]` Known hosts (id, hostname, MAC, friendly name, IP) |
| DELETE | `[js]` `/api/v1/host/{id}` | `[✗]` Delete a known host |
| GET | `/api/v1/hosts/arp_table` | `[✓]` ARP table (MAC ↔ IP) |
| GET | `/api/v1/traffic_stats/devices_usage` | `[✓]` Per-device traffic usage stats |
| GET/POST/PUT/DELETE | `/api/v1/dlna/devices` | `[⚠ GET→500]` DLNA media devices |
| POST | `[js]` `/api/v1/containers/reset` | `[✗]` Reset containers |

## 9. Parental control & access security

| Method | Route | What it does |
|---|---|---|
| GET | `/api/v1/parental_control` | `[✓]` Parental control enable + schedules |
| POST | `[js]` `/api/v1/parental_control/device_schedule` | `[✗ GET→405]` Add a device schedule (write-only) |
| POST/PUT/DELETE | `[js]` `/api/v1/parental_control/device_schedule/config` | `[✗]` Edit/delete schedule |
| PUT | `[js]` `/api/v1/parental_control/enable` | `[✗]` Enable/disable parental control |
| GET/POST/PUT/DELETE | `/api/v1/parental_control/url_filters` | `[✓]` URL filter entries (list currently empty) |
| GET | `/api/v1/optus/security` | `[⚠ GET→500]` Optus security settings |
| GET/PUT | `/api/v1/oper/allowaccess` | `[✓]` Remote-management allow list (which WAN IPs may reach the UI) |
| GET/PUT | `/api/v1/remote-access-url` | `[✓]` Remote-access URL (empty) |
| GET/PUT | `[js]` `/api/v2/remote-access` (+ `/hosts`) | `[✗]` v2 remote access (other models) |

## 10. USB & media server

| Method | Route | What it does |
|---|---|---|
| GET | `/api/v1/usb/devices` | `[✓]` Attached USB devices (none currently) |
| GET/PUT | `/api/v1/usb/samba` | `[✓]` Samba share enable/readonly |
| GET | `[js]` `/api/v1/usb/samba/user(s)` | `[✗]` Samba users |
| GET/PUT | `/api/v1/usb/dlna` | `[✓]` DLNA media server config (enable, friendly name, port 9000) |
| PUT | `/api/v1/usb/dlna/settings` | `[✗ GET→405]` DLNA settings — write-only |
| GET | `[js]` `/api/v1/usb/volume/{id}` (+ `/config`, `/folder`) | `[✗]` USB volumes |
| GET/POST | `[js]` `/api/v1/usb/device/eject/{id}` | Eject USB device (action — never probed) |

## 11. VoIP

| Method | Route | What it does |
|---|---|---|
| GET | `/api/v1/voice` | `[✓]` VoIP enable + lines (callState, directory number) |
| — | `/api/v1/voice/{v1,v2}/{profiles,profile,lines,line,extensions,callblock,codec,callcontrol/maps}` | `[✗]` Sub-resources not present on this firmware |
| — | `/api/v1/voice/v2/sip/{clients,client,networks,network}` | `[✗]` SIP config |
| — | `/api/v1/voice/fxs/{,diagnostic}`, `/api/v1/voice/phones` | `[✗]` FXS ports / phones |

## 12. Diagnostics (internet utilities)

Each tool is a two-step **PUT** flow, verified live 2026-12-22 (and matching
the stock UI's JS bundle, which is served at `/main.<hash>.js`): `PUT
…/{tool}_config` sets the run parameters, then `PUT …/{tool}` with
`requested=true` starts the run; poll the state route until
`diagnosticsState` is terminal. The `*_config` and state routes reject **GET
and POST with 405** (write-only). `interface` is a validated uppercase enum —
the stock UI always sends `WAN`. States go `NONE → REQUESTED → COMPLETE |
ERROR_* (e.g. ERROR_CANNOTRESOLVEHOSTNAME) | CANCELED`.

| Method | Route | What it does |
|---|---|---|
| PUT | `/api/v1/internet_utilities/ping_config` | `[✓]` Set ping parameters — form: `host`, `numberOfRepetitions`, `interface=WAN` |
| GET/PUT | `/api/v1/internet_utilities/ping` | `[✓]` GET → ping state/results (`diagnosticsState`, success/failure counts, min/avg/max ms); PUT `requested=true` starts the run |
| PUT | `/api/v1/internet_utilities/nslookup_config` | `[✓]` Set lookup parameters — form: `host`, `interface=WAN` |
| GET/PUT | `/api/v1/internet_utilities/nslookup` | `[✓]` GET → state + `results_list` (status, answertype, ipaddresses); PUT `requested=true` starts it |
| PUT | `/api/v1/internet_utilities/traceroute_config` | `[✓]` Set traceroute parameters — form: `host`, `maxHopCount`, `interface=WAN` |
| GET/PUT | `/api/v1/internet_utilities/traceroute` | `[✓]` GET → state + `routeHops`; PUT `requested=true` starts it |
| — | `/api/v1/internet_utilities/speedtest` (+ `download`, `upload`, `*_config`) | `[✗]` Speed test (not present; base route deliberately not probed) |
| — | `/api/v1/internet_utilities/tcpdump/{interfaces,start,stop}` | `[✗]` Packet capture |

## 13. Mesh, events & misc

| Method | Route | What it does |
|---|---|---|
| GET | `/api/v1/oper/easymesh` | `[✓]` Easy Mesh status — this gateway as mesh device (id, manufacturer, model, serial) |
| GET | `/api/v2/easymesh/meshdevices` | `[✓]` Mesh device list (v2) |
| POST | `[js]` `/api/v2/easymesh/meshdevices/reboot` | Reboot a mesh node (action — never probed) |
| POST | `[js]` `/api/v2/easymesh/meshdevices/factory` | Factory-reset a mesh node (destructive — never called) |
| GET | `[js]` `/api/v2/easymesh/exclusionlist` | `[✗]` Mesh exclusion list |
| WS | `/api/ws` | WebSocket for live events; requires an authenticated session (returns 404 unauthenticated) |
| POST | `[js]` `/api/v1/events/subscribe` / `unsubscribe` | `[✗]` Event subscription (SSE-style; not on this firmware) |
| GET/POST | `/api/v1/ui/language` | `[⚠ GET→500]` UI language |
| GET | `/api/v1/session-count` | `[✗]` Session count |
| GET | `/api/v1/open` | `[✗]` Public/open info endpoint |
| GET/PUT | `[js]` `/api/v1/optus/led` (+ `/config`) | `[✓]` LED status (power/wan/wifi/voip/lte colours); `/config` sets brightness — `[✗ GET→405]` |
| GET | `/api/v1/docsis-info/{configuration,connection,network_parameters}` | `[✓]` DOCSIS/cable info — all empty on this unit (cable features disabled) |
| — | `/api/v1/matter/{devices,device,device/label}` | `[✗]` Matter smart-home devices |
| — | `/api/v1/containers` | `[✗]` Containers |

---

## Confirmed working

| What | How |
|---|---|
| Login | `POST /api/v1/login-params` → sha512-crypt challenge → `POST /api/v1/login` |
| Reboot | `POST /api/v1/device/reboot` |
| List port forwards | `GET /api/v1/nat/rules` |
| Add port forward | `POST /api/v1/nat/rules` (form: `enable`, `description`, `service=OTHER`, `protocol`, `ipaddress`, `externalPort`, `internalPort`, `externalEndPort`, optional `ipremote`) |
| Edit/toggle rule | `PUT /api/v1/nat/rules/{id}` |
| Delete rule | `DELETE /api/v1/nat/rules/{id}` |
| Diagnostics | `PUT /api/v1/internet_utilities/{ping,nslookup,traceroute}_config` → `PUT /api/v1/internet_utilities/{tool}` (`requested=true`) → poll GET for state |
| CSRF | send `X-CSRF-Token` (= `__Host-csrf_token` cookie) on writes |

## Notes & caveats

- **Plain HTTP only** — the password and session cookies travel unencrypted on the LAN. Don't expose port 80/443 of the router to the internet (check `/api/v1/oper/allowaccess` and remote-access settings).
- **Writes are form-encoded**, not JSON. The exact header set the UI uses: `Origin`, `Referer`, `X-CSRF-Token`.
- Some `{id}` routes behave oddly: `GET /api/v1/nat/rules/1` returned rule id 50 (the path id appears to be ignored on read); `GET /api/v1/nat/rules/50` returned 500. Use the collection endpoint and match on `id` from the response.
- `⚠ GET→500` routes exist but error on GET — they're typically write-only or need parameters; don't assume they're broken.
- `[✗]` routes are part of the firmware's full route table (shared across Sagemcom models) but aren't enabled on this unit — consistent with `/api/v1/device/features` (e.g. `3g_LTE: false`, `docsis: false`, `LED: false`).
- This map was built by: (1) extracting all API paths from the router's own JS bundle (`main.*.js`), (2) mapping UI call-sites to HTTP methods, (3) live-probing every route with GET. Destructive endpoints were never called.
