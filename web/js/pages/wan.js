// WAN / internet connection — status, IPv4 config, IPv6, bridge mode, routes.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, statCard, pill, statusPill, fmt, spinner, toast, table,
  note, formCard, confirmDialog, refreshBtn,
} from "../ui.js";

export async function wanPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [status, ipv4, ipv6, eth, stats, v6enable, bridge, routes, landing] = await all([
    () => api.get("/api/v1/wan/status"),
    () => api.get("/api/v1/wan/ipv4"),
    () => api.get("/api/v1/wan/ipv6"),
    () => api.get("/api/v1/wan/ethernet"),
    () => api.get("/api/v1/wan/ip/stats"),
    () => api.get("/api/v1/ipv6/enable"),
    () => api.get("/api/v1/bridge-mode"),
    () => api.get("/api/v1/routing/ipv4_forwarding"),
    () => api.get("/api/v1/optus/landing"),
  ]);

  const st = ok(status) ? status.status : "?";
  const connType = ok(landing) ? landing.device?.connection_type : null;
  const cur = ok(ipv4) ? (ipv4.wan?.ipv4 || {}) : {};
  const v6 = ok(ipv6) ? (ipv6.wan?.ipv6 || {}) : {};
  const ethInfo = ok(eth) ? (eth.wan?.ethernet || {}) : {};
  const rx = ok(stats) ? (stats.wan?.ip?.stats?.rx || {}) : {};
  const tx = ok(stats) ? (stats.wan?.ip?.stats?.tx || {}) : {};
  const rxBytes = ok(stats) ? Number(stats.wan?.ip?.stats?.rx?.bytes || 0) : 0;
  const txBytes = ok(stats) ? Number(stats.wan?.ip?.stats?.tx?.bytes || 0) : 0;
  const bridgeInfo = ok(bridge) ? bridge : {};
  const routeList = ok(routes) ? (routes.ipv4_forwarding?.rules || []) : [];

  /* -- status strip */
  const statusRow = h("div", { class: "grid auto" },
    statCard({ label: "WAN status", value: String(st), sub: `Up for ${fmt.uptime(status?.lastchange)} · type ${connType || "?"}`, icon: "globe", tone: String(st).toLowerCase() === "up" ? "ok" : "bad" }),
    statCard({ label: "IPv4 address", value: cur.address || "—", sub: `Netmask ${cur.subnet || "—"}`, icon: "link", tone: "info" }),
    statCard({ label: "Gateway", value: cur.gateway || "—", sub: `Addressing: ${cur.addressing_type || "—"}`, icon: "server", tone: "accent" }),
    statCard({ label: "Ethernet link", value: `${ethInfo.state || "?"}`, sub: `${ethInfo.bitrate || 0} Mbps · ${ethInfo.mode || ""} · ${ethInfo.mac || ""}`, icon: "lan", tone: String(ethInfo.state).toUpperCase() === "UP" ? "ok" : "warn" }),
  );

  /* -- IPv4 configuration form */
  const v4Form = formCard({
    title: "IPv4 connection", icon: "globe",
    subtitle: "How the gateway obtains its internet address",
    fields: [
      { name: "addressing_type", label: "Addressing type", type: "select", value: cur.addressing_type || "DHCP",
        options: ["DHCP", "STATIC", "PPPoE"], hint: "PPPoE needs a username/password — use the stock UI for that." },
      { name: "address", label: "IP address", type: "ip", value: cur.address || "", showIf: v => v.addressing_type !== "DHCP" },
      { name: "subnet", label: "Subnet mask", type: "text", value: cur.subnet || "", placeholder: "255.255.192.0", showIf: v => v.addressing_type !== "DHCP" },
      { name: "gateway", label: "Default gateway", type: "ip", value: cur.gateway || "", showIf: v => v.addressing_type !== "DHCP" },
    ],
    onSubmit: async (v) => {
      if (v.addressing_type !== "DHCP" && !(await confirmDialog({
        title: "Change WAN addressing?", danger: true, requireText: "STATIC",
        text: "Switching away from DHCP can take the internet down until the settings are correct.",
        confirmText: "Apply",
      }))) return;
      const body = { addressing_type: v.addressing_type };
      if (v.addressing_type !== "DHCP") Object.assign(body, { address: v.address, subnet: v.subnet, gateway: v.gateway });
      await api.put("/api/v1/wan/ipv4", body);
      toast("WAN IPv4 settings saved — the connection may re-negotiate.");
      ctx.reload();
    },
  });

  /* -- IPv6 + bridge mode */
  const v6Card = card({
    title: "IPv6", icon: "globe",
    children: [
      kv([
        ["Enabled", ok(v6enable) ? ((v6enable.ipv6?.enabled ? "Yes" : "No")) : "—"],
        ["Address", v6.address ? h("span", { class: "mono" }, v6.address) : h("span", { class: "faint" }, "—")],
        ["Prefix length", v6.prefix || "—"],
      ]),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn small", type: "button",
          disabled: !ok(v6enable),
          onclick: async (e) => {
            const btn = e.currentTarget;
            const on = !(v6enable.ipv6?.enabled);
            if (!(await confirmDialog({
              title: on ? "Enable IPv6?" : "Disable IPv6?",
              text: on ? "The gateway will start requesting an IPv6 address from the ISP."
                       : "IPv6 will be turned off for the whole LAN.",
              confirmText: on ? "Enable" : "Disable", danger: !on,
            }))) return;
            btn.disabled = true;
            try {
              await api.put("/api/v1/ipv6/enable", { enabled: on ? 1 : 0 });
              toast("IPv6 setting saved.");
              ctx.reload();
            } finally { btn.disabled = false; }
          },
        }, ok(v6enable) && v6enable.ipv6?.enabled ? "Disable IPv6" : "Enable IPv6")),
    ],
  });

  const bridgeCard = card({
    title: "Bridge mode", icon: "lan",
    subtitle: "Hand the whole public connection to your own router",
    children: [
      note("In bridge mode the gateway stops routing (no NAT, no Wi-Fi DHCP). You'll manage the internet from your own router instead. Your admin UI will move to the bridge gateway IP.", "warn"),
      kv([
        ["Bridge mode", pill(bridgeInfo.BridgeModeFlag === "true" ? "Enabled" : "Disabled")],
        ["Bridge gateway IP", h("span", { class: "mono" }, bridgeInfo.BridgeModeGatewayIP || "—")],
      ]),
      h("div", { class: "form-actions" },
        h("button", {
          class: `btn small ${bridgeInfo.BridgeModeFlag === "true" ? "" : "danger"}`, type: "button",
          onclick: async (e) => {
            const on = bridgeInfo.BridgeModeFlag !== "true";
            if (!(await confirmDialog({
              title: on ? "Enable bridge mode?" : "Disable bridge mode?",
              text: on ? "Wi-Fi and routing on this gateway will stop. Make sure your own router is ready."
                       : "The gateway will resume routing and DHCP on the LAN.",
              requireText: on ? "BRIDGE" : null, danger: on, confirmText: on ? "Enable bridge mode" : "Disable",
            }))) return;
            e.currentTarget.disabled = true;
            try {
              await api.put("/api/v1/bridge-mode", {
                BridgeModeFlag: on ? "true" : "false",
                BridgeModeGatewayIP: bridgeInfo.BridgeModeGatewayIP || "0.0.0.0",
              });
              toast(on ? "Bridge mode enabled — the gateway is reconfiguring…" : "Bridge mode disabled.");
              setTimeout(() => ctx.reload(), 4000);
            } finally { e.currentTarget.disabled = false; }
          },
        }, bridgeInfo.BridgeModeFlag === "true" ? "Disable bridge mode" : "Enable bridge mode…")),
    ],
  });

  /* -- traffic + routes */
  const trafficCard = card({
    title: "WAN traffic", icon: "activity", subtitle: "Counters since last boot",
    children: kv([
      ["Received", `${fmt.bytes(rxBytes)} in ${fmt.num(rx.packets)} packets`],
      ["Sent", `${fmt.bytes(txBytes)} in ${fmt.num(tx.packets)} packets`],
      ["Errors / discards", `${fmt.num(rx.packetserrors)} / ${fmt.num(rx.packetsdiscards)} (rx)`],
    ]),
  });

  const routesCard = card({
    title: "Static routes", icon: "nat",
    subtitle: "IPv4 forwarding table",
    actions: [refreshBtn(() => ctx.reload())],
    children: table({
      columns: [
        { label: "Destination", render: r => h("span", { class: "mono" }, `${r.destipaddress}/${r.destsubnetmask}`) },
        { label: "Gateway", render: r => h("span", { class: "mono" }, r.gatewayipaddress) },
        { label: "Interface", key: "interface" },
        { label: "Metric", render: r => h("span", { class: "mono" }, String(r.forwardingmetric)) },
        { label: "Origin", render: r => pill(r.origin) },
        { label: "Status", render: r => statusPill(r.status) },
      ],
      rows: routeList,
    }),
  });

  view.replaceChildren(
    statusRow,
    v4Form.el,
    h("div", { class: "grid cols-2" }, v6Card, bridgeCard),
    trafficCard,
    routesCard,
  );
}