// Hosts — known devices, ARP table, per-device details.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, pill, statusPill, spinner, toast, table, fmt, refreshBtn, deviceCell,
} from "../ui.js";

function linkPill(link) {
  const l = String(link || "").toLowerCase();
  const tone = l === "wifi" ? "accent" : l === "mesh" ? "info" : l === "ethernet" || l === "lan" ? "ok" : "muted";
  return pill(link || "—", tone);
}

export async function hostsPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [hosts, arp] = await all([
    () => api.get("/api/v1/hosts"),
    () => api.get("/api/v1/hosts/arp_table"),
  ]);

  const list = ok(hosts) ? (hosts.hosts?.list || []) : [];
  const arpList = ok(arp) ? (arp.hosts?.list || []) : [];
  const active = list.filter(x => String(x.active) === "true");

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
        { label: "Device", render: r => deviceCell(r) },
        { label: "IP address", render: r => h("span", { class: "mono" }, r.ipaddress || "—") },
        { label: "Connection", render: r => linkPill(r.link) },
        { label: "Type", render: r => pill(r.type === "STATIC" ? "static lease" : "dynamic", r.type === "STATIC" ? "info" : "muted") },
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

  view.replaceChildren(summary, hostsCard, arpCard);
}