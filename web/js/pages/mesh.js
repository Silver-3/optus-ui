// Mesh — Easy Mesh topology: gateway + extenders, backhaul links, attached stations.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, pill, spinner, table, note, fmt, refreshBtn,
} from "../ui.js";

function qualityPill(q) {
  const s = String(q || "").toUpperCase();
  const tone = s === "GOOD" || s === "EXCELLENT" ? "ok" : s === "MEDIUM" ? "warn" : s === "BAD" ? "bad" : "muted";
  return pill(s || "—", tone);
}

export async function meshPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [v1, v2] = await all([
    () => api.get("/api/v1/oper/easymesh"),
    () => api.get("/api/v2/easymesh/meshdevices"),
  ]);

  const devices = ok(v2) ? (v2.meshDevices || []) :
    ok(v1) ? (v1.meshdevices || []).map(d => ({ ...d, deviceId: d.deviceid, type: d.type })) : [];

  const gateway = devices.find(d => String(d.type).toLowerCase() === "gateway");
  const extenders = devices.filter(d => String(d.type).toLowerCase() !== "gateway");

  const summary = card({
    title: "Easy Mesh", icon: "mesh",
    subtitle: `${devices.length} device${devices.length === 1 ? "" : "s"} in the mesh network`,
    actions: [refreshBtn(() => ctx.reload())],
    children: [
      kv([
        ["Mesh enabled", pill(gateway?.enable !== false ? "yes" : "no", "ok")],
        ["Gateway", gateway ? `${gateway.model || gateway.modelname || "—"} · ${gateway.serialNumber || gateway.serialnumber || ""}` : "—"],
        ["Extenders", extenders.length ? extenders.map(e => e.model || e.modelname).join(", ") : h("span", { class: "faint" }, "none paired")],
      ]),
      note("Mesh nodes can be rebooted or factory-reset from the stock gateway UI — those actions aren't exposed here.", ""),
    ],
  });

  const devCards = devices.map((d) => {
    const isGw = String(d.type).toLowerCase() === "gateway";
    const bh = d.backhaul || {};
    const radios = d.wifiRadios || [];
    const stations = radios.flatMap(r => (r.ssids || []).flatMap(s => s.stations || []));

    const stationTable = stations.length ? table({
      columns: [
        { label: "Device", render: s => h("div", {},
            h("div", { class: "cell-main" }, s.hostName && !s.hostName.includes(":") ? s.hostName : h("span", { class: "mono" }, s.macAddress)),
          ) },
        { label: "IP", render: s => s.ipv4Address ? h("span", { class: "mono" }, s.ipv4Address) : h("span", { class: "faint" }, "—") },
        { label: "Signal", render: s => {
            const dbm = Number(s.signalStrength || 0);
            return dbm ? h("span", { class: "mono" }, `${dbm} dBm`) : "—";
          } },
        { label: "Quality", render: s => qualityPill(s.linkQuality) },
        { label: "Rate", render: s => s.rate ? `${(Number(s.rate) / 1000).toFixed(1)} Mbps` : "—" },
      ],
      rows: stations,
    }) : h("p", { class: "muted small" }, "No clients associated to this node.");

    return card({
      title: `${d.model || d.modelname || "Mesh device"}${isGw ? " (gateway)" : ""}`,
      icon: isGw ? "server" : "mesh",
      subtitle: `${d.manufacturer || ""} · SN ${d.serialNumber || d.serialnumber || "—"}`,
      actions: [pill(isGw ? "gateway" : "extender", isGw ? "ok" : "info")],
      children: [
        kv([
          ["MAC", h("span", { class: "mono" }, d.deviceId || d.deviceid || "—")],
          ["Firmware", h("span", { class: "mono small" }, d.softwareVersion || d.softwareversion || "—")],
          ["Uptime", d.upTime || d.uptime ? fmt.uptime(Number(d.upTime || d.uptime)) : "—"],
          ...(isGw ? [] : [
            ["Backhaul link", bh.linkType && bh.linkType !== "NONE"
              ? h("span", {},
                  bh.linkType,
                  bh.band ? ` ${bh.band}` : "",
                  " · ", qualityPill(bh.linkQuality),
                  bh.signalStrength ? h("span", { class: "faint" }, ` · ${bh.signalStrength} dBm`) : null,
                  bh.dataRate ? ` · ${(bh.dataRate / 1000).toFixed(1)} Mbps` : null)
              : h("span", { class: "faint" }, "not connected")],
          ]),
          ["Radios", radios.length
            ? radios.map(r => r.channel && r.channel !== "0" ? `${r.band} ch${r.channel}` : r.band).join(", ")
            : "—"],
        ]),
        h("div", { class: "card-section-title" }, "Associated clients"),
        stationTable,
      ],
    });
  });

  view.replaceChildren(summary, ...devCards);
}