// Hosts — known devices, ARP table, per-device details.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, pill, statusPill, spinner, toast, table, fmt, refreshBtn, deviceCell,
} from "../ui.js";
import { status as phStatus, get as phGet, badge as phBadge, agoEpoch, deviceMaps } from "../pihole.js";

function linkPill(link) {
  const l = String(link || "").toLowerCase();
  const tone = l === "wifi" ? "accent" : l === "mesh" ? "info" : l === "ethernet" || l === "lan" ? "ok" : "muted";
  return pill(link || "—", tone);
}

export async function hostsPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [hosts, arp, phSt, phClients, phDnsCfg, phLeases, phNet] = await all([
    () => api.get("/api/v1/hosts"),
    () => api.get("/api/v1/hosts/arp_table"),
    () => api.get("/api/pihole/status"),
    () => phGet("/clients"),
    () => phGet("/config/dns"),
    () => phGet("/dhcp/leases"),
    () => phGet("/network/devices"),
  ]);

  const list = ok(hosts) ? (hosts.hosts?.list || []) : [];
  const arpList = ok(arp) ? (arp.hosts?.list || []) : [];
  const active = list.filter(x => String(x.active) === "true");
  const ph = ok(phSt) && phSt.configured ? phSt : null;
  const phLive = ph && ph.reachable !== false;
  const gwIps = new Set(list.map(x => String(x.ipaddress || "")));

  /* Pi-hole local DNS records ("ip name" strings from /config/dns) */
  const phRecords = (ok(phDnsCfg) ? (phDnsCfg.config?.dns?.hosts || []) : []).map(s => {
    const i = String(s).indexOf(" ");
    return i < 0 ? { ip: String(s), name: "" }
                 : { ip: String(s).slice(0, i), name: String(s).slice(i + 1).trim() };
  });
  const phClientsList = ok(phClients) ? (phClients.clients || []) : [];

  /* Name + lease lookups from Pi-hole: the gateway has no hostnames for
     devices Pi-hole's DHCP serves, and its type field mislabels them as
     static — DNS records, network-device hostnames, client names and lease
     hostnames fill the gap, the lease table corrects the type. Empty maps
     when Pi-hole is off/unreachable. */
  const maps = deviceMaps(phDnsCfg, phClients, phLeases, phNet);

  const summary = h("div", { class: "grid auto" },
    h("div", { class: "stat" }, h("div", { class: "stat-icon ok" }, icon("check")),
      h("div", { class: "stat-main" }, h("div", { class: "stat-label" }, "Active now"),
        h("div", { class: "stat-value" }, String(active.length)))),
    h("div", { class: "stat" }, h("div", { class: "stat-icon info" }, icon("devices")),
      h("div", { class: "stat-main" }, h("div", { class: "stat-label" }, "Known devices"),
        h("div", { class: "stat-value" }, String(list.length)))),
    h("div", { class: "stat" }, h("div", { class: "stat-icon accent" }, icon("wifi")),
      h("div", { class: "stat-main" }, h("div", { class: "stat-label" }, "On Wi-Fi"),
        h("div", { class: "stat-value" }, String(list.filter(x => x.link === "WiFi").length)))),
    h("div", { class: "stat" }, h("div", { class: "stat-icon warn" }, icon("mesh")),
      h("div", { class: "stat-main" }, h("div", { class: "stat-label" }, "Via mesh"),
        h("div", { class: "stat-value" }, String(list.filter(x => x.link === "Mesh").length)))),
  );

  const hostsCard = card({
    title: "Known devices", icon: "devices",
    subtitle: "Everything the gateway has ever seen, with links and addresses",
    actions: [refreshBtn(() => ctx.reload())],
    children: table({
      columns: [
        { label: "Device", render: r => deviceCell(r, maps) },
        { label: "IP address", render: r => h("span", { class: "mono" }, r.ipaddress || "—") },
        { label: "Connection", render: r => linkPill(r.link) },
        { label: "Type", render: r => {
            // Pi-hole's lease table is the truth for devices it serves — the
            // gateway labels them static even though Pi-hole's DHCP is leasing.
            const ip = String(r.ipaddress || "").trim();
            const mac = String(r.macaddress || "").trim().toLowerCase();
            if (maps.leasedIp.has(ip) || maps.leasedMac.has(mac)) {
              return pill("DHCP · Pi-hole", "info");
            }
            return pill(r.type === "STATIC" ? "static lease" : "dynamic",
                        r.type === "STATIC" ? "info" : "muted");
          } },
        { label: "Signal", render: r => {
            const rssi = Number(r.wireless?.rssi0 || 0);
            return rssi ? `${rssi} dBm` : h("span", { class: "faint" }, "—");
          } },
        { label: "Active", render: r => pill(String(r.active) === "true" ? "yes" : "no", String(r.active) === "true" ? "ok" : "muted") },
        { label: "Last seen", render: r => fmt.ago(r.lastseen) },
      ],
      rows: list.slice().sort((a, b) => String(b.lastseen || "").localeCompare(String(a.lastseen || ""))),
    }),
  });

  /* Pi-hole cards (only when the integration is configured and answering) */
  let phRecordsCard = null;
  if (phLive && phRecords.length) {
    phRecordsCard = card({
      title: "DNS records", icon: "dns",
      subtitle: `${phRecords.length} local name → address mappings held by Pi-hole`,
      actions: [phBadge(), refreshBtn(() => ctx.reload())],
      children: table({
        columns: [
          { label: "Address", render: r => h("span", { class: "mono" }, r.ip) },
          { label: "Name", render: r => r.name || h("span", { class: "faint" }, "—") },
          { label: "", render: r => gwIps.has(r.ip) ? pill("on gateway", "info") : null },
        ],
        rows: phRecords,
      }),
    });
  }

  let phClientsCard = null;
  if (phLive && phClientsList.length) {
    phClientsCard = card({
      title: "Clients seen by Pi-hole", icon: "eye",
      subtitle: `${phClientsList.length} devices Pi-hole has query history for`,
      actions: [phBadge(), refreshBtn(() => ctx.reload())],
      children: table({
        columns: [
          { label: "Client", render: r => h("div", {},
              h("div", { class: "cell-main" }, r.name || r.client || "Unknown device"),
              r.hardware?.mac ? h("div", { class: "cell-sub mono" }, r.hardware.mac) : null) },
          { label: "IP", render: r => h("span", { class: "mono" }, r.client || r.ip || "—") },
          { label: "Comment", render: r => r.comment || h("span", { class: "faint" }, "—") },
          { label: "Last seen", render: r => agoEpoch(r.date_modified || r.date_added) },
        ],
        rows: phClientsList,
      }),
    });
  }

  const arpCard = card({
    title: "ARP table", icon: "lan",
    subtitle: `${arpList.length} entries — MAC ↔ IP mappings currently resolved`,
    children: table({
      columns: [
        { label: "IP", render: r => h("span", { class: "mono" }, r.ipaddress) },
        { label: "MAC", render: r => h("span", { class: "mono" }, r.macaddress) },
        { label: "Interface", render: r => r.Layer1Interface ? pill(String(r.Layer1Interface).split("/").pop()) : h("span", { class: "faint" }, "—") },
        { label: "Active", render: r => pill(String(r.active) === "true" ? "yes" : "no", String(r.active) === "true" ? "ok" : "muted") },
      ],
      rows: arpList,
    }),
  });

  view.replaceChildren(summary, hostsCard, phRecordsCard, phClientsCard, arpCard);
}