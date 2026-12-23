// Dashboard — overview of the gateway at a glance.

import { api, all, ok } from "../api.js";
import { h, icon, card, kv, statCard, pill, statusPill, fmt, spinner, toast, table, deviceCell } from "../ui.js";
import { status as phStatus, get as phGet, deviceMaps } from "../pihole.js";

export async function dashboard(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner("Checking the gateway…"));

  const [dev, status, ipv4, eth, stats, ssidStatus, hosts, ntp, led, landing, cellR, phSt, phStats, phDnsCfg, phClients, phNet] = await all([
    () => api.get("/api/v1/device"),
    () => api.get("/api/v1/wan/status"),
    () => api.get("/api/v1/wan/ipv4"),
    () => api.get("/api/v1/wan/ethernet"),
    () => api.get("/api/v1/wan/ip/stats"),
    () => api.get("/api/v1/wireless/ssid_status"),
    () => api.get("/api/v1/hosts"),
    () => api.get("/api/v1/ntp"),
    () => api.get("/api/v1/optus/led"),
    () => api.get("/api/v1/optus/landing"),
    () => api.get("/api/v1/optus/cellular"),
    () => api.get("/api/pihole/status"),
    () => phGet("/stats/summary"),
    () => phGet("/config/dns"),
    () => phGet("/clients"),
    () => phGet("/network/devices"),
  ]);

  if (!ok(dev)) {
    view.replaceChildren(h("div", { class: "card" }, h("div", { class: "card-body" },
      h("p", { class: "field-error" }, dev.__error || "Can't read device info."))));
    return;
  }

  const d = dev.device || {};
  const wanUp = ok(status) && String(status.status).toLowerCase() === "up";
  const addr = ok(ipv4) ? ipv4.wan?.ipv4?.address : null;
  const gw = ok(landing) ? landing.device?.connection_type : null;
  // Cellular backup badge state — this is an LTE gateway: while the fixed
  // (FTTH/ethernet) WAN runs, the mobile interface is DORMANT; any other
  // status, or a network actually in use, means the internet failed over
  // to cellular because the fixed link went down.
  const cell = ok(cellR) ? (cellR.cellular?.interfaces || null) : null;
  const cellStatus = cell ? String(cell.status || "").toUpperCase() : "";
  const cellActive = cell !== null
    && (!["", "DORMANT", "DOWN", "OFF", "DISABLED", "UNKNOWN"].includes(cellStatus)
        || Boolean(cell.network_in_use || cell.current_access_technology));
  const cellBadge = cell === null ? null : cellActive
    ? h("span", { class: "row wrap" },
        pill("Cellular", "warn"),
        h("span", { class: "muted small" }, "fixed WAN down — on backup"))
    : pill("Cellular backup · idle", "muted");
  const ethInfo = ok(eth) ? eth.wan?.ethernet : null;
  const rx = ok(stats) ? Number(stats.wan?.ip?.stats?.rx?.bytes || 0) : 0;
  const tx = ok(stats) ? Number(stats.wan?.ip?.stats?.tx?.bytes || 0) : 0;
  const hostList = ok(hosts) ? (hosts.hosts?.list || []) : [];
  const activeHosts = hostList.filter(x => String(x.active) === "true").length;
  const ntpInfo = ok(ntp) ? ntp.ntp : null;
  const ph = ok(phSt) && phSt.configured ? phSt : null;
  const phQ = ok(phStats) ? ((phStats.summary || phStats).queries || {}) : {};
  const phBlocking = ph ? (ph.blocking === "enabled" || ph.blocking === true) : false;
  // Pi-hole names for devices the gateway has no hostname for (DNS records
  // first, then client names, then network-device hostnames) — empty
  // lookups when Pi-hole is off/down.
  const maps = deviceMaps(phDnsCfg, phClients, null, phNet);

  const statsRow = h("div", { class: "grid auto" },
    statCard({
      label: "Internet", value: wanUp ? "Connected" : "Down",
      sub: (gw || cellBadge)
        ? h("div", { class: "row wrap" },
            gw ? h("span", { class: "muted small" }, `Connection type: ${gw}`) : null,
            cellBadge)
        : undefined,
      icon: "globe", tone: wanUp ? "ok" : "bad",
    }),
    statCard({
      label: "WAN IP address", value: addr || "—",
      sub: ok(ipv4) ? `Gateway ${ipv4.wan?.ipv4?.gateway || "—"}` : undefined,
      icon: "link", tone: "info",
    }),
    statCard({
      label: "Uptime", value: fmt.uptime(d.uptime),
      sub: `Boots: ${d.numberofboots ?? "—"} · Temp ${d.temperature?.current ?? "?"}°C`,
      icon: "clock", tone: "accent",
    }),
    statCard({
      label: "Data used", value: `${fmt.bytes(rx)} ↓  ${fmt.bytes(tx)} ↑`,
      sub: "Since last boot (WAN interface)",
      icon: "activity", tone: "info",
    }),
    statCard({
      label: "Wi-Fi", value: ok(ssidStatus) ? `${ssidStatus["2_4g"] === "UP" ? "2.4 GHz" : ""}${ssidStatus["2_4g"] === "UP" && ssidStatus["5g"] === "UP" ? " + " : ""}${ssidStatus["5g"] === "UP" ? "5 GHz" : ""}` || "Off" : "—",
      sub: ok(ssidStatus) ? `Guest: ${ssidStatus["2_4g_guest"] === "UP" || ssidStatus["5g_guest"] === "UP" ? "on" : "off"}` : undefined,
      icon: "wifi", tone: ok(ssidStatus) && (ssidStatus["2_4g"] === "UP" || ssidStatus["5g"] === "UP") ? "ok" : "warn",
    }),
    statCard({
      label: "Devices", value: String(activeHosts),
      sub: `${hostList.length} known`,
      icon: "devices", tone: "accent",
    }),
    ph ? statCard({
      label: "Pi-hole DNS",
      value: ph.reachable === false ? "Unreachable" : phBlocking ? "Blocking" : "Paused",
      sub: phQ.total
        ? `${fmt.num(phQ.blocked)} of ${fmt.num(phQ.total)} queries blocked`
        : (ph.error || undefined),
      icon: "shield",
      tone: ph.reachable === false ? "bad" : phBlocking ? "ok" : "warn",
    }) : null,
  );

  const sysCard = card({
    title: "Gateway", icon: "server",
    subtitle: ok(led) ? `LEDs — power ${led.led?.power}, WAN ${led.led?.wan}, Wi-Fi ${led.led?.wifi}` : undefined,
    actions: [h("button", { class: "btn small", type: "button", onclick: () => ctx.reload() }, icon("refresh"), "Refresh")],
    children: kv([
      ["Model", `${d.modelname || "—"} (${d.hardware_version || "—"})`],
      ["Gateway name", ok(landing) ? "FAST5393LTE" : "—"],
      ["Firmware", h("span", { class: "mono" }, d.running?.version || d.main?.version || "—")],
      ["Serial number", h("span", { class: "mono" }, d.serialnumber || "—")],
      ["WAN MAC", h("span", { class: "mono" }, d.wan_mac_address || "—")],
      ["Local time", ntpInfo ? `${ntpInfo.now} (${ntpInfo.time_zone || ""})` : "—"],
      ["NTP", ntpInfo ? pill(ntpInfo.status || (ntpInfo.enable === "true" || ntpInfo.enable === true ? "enabled" : "disabled")) : "—"],
      ["Ethernet link", ethInfo ? `${ethInfo.state} · ${ethInfo.bitrate} Mbps ${ethInfo.mode}` : "—"],
    ]),
  });

  const recent = card({
    title: "Recently seen devices", icon: "devices",
    children: table({
      columns: [
        { label: "Device", render: r => deviceCell(r, maps) },
        { label: "IP", key: "ipaddress", cls: "mono" },
        { label: "Link", render: r => pill(r.link || "—") },
        { label: "Last seen", render: r => fmt.ago(r.lastseen) },
      ],
      rows: hostList
        .slice().sort((a, b) => String(b.lastseen || "").localeCompare(String(a.lastseen || "")))
        .slice(0, 8),
    }),
  });

  view.replaceChildren(statsRow, sysCard, recent);
}