// LAN / DHCP — local network config, server, leases, reserved clients, ports.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, statCard, pill, statusPill, fmt, spinner, toast, table,
  note, formCard, confirmDialog, refreshBtn, modal,
} from "../ui.js";
import { status as phStatus, get as phGet, badge as phBadge, agoEpoch } from "../pihole.js";

function leaseRows(data) {
  if (!ok(data)) return [];
  return data.dhcp?.leases || data.leases || data.dhcp?.clients || data.clients || [];
}

export async function lanPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [dhcp, leases, clients, stats, phSt, phLeases] = await all([
    () => api.get("/api/v1/dhcp"),
    () => api.get("/api/v1/dhcp/leases"),
    () => api.get("/api/v1/dhcp/clients"),
    () => api.get("/api/v1/lan/stats"),
    () => api.get("/api/pihole/status"),
    () => phGet("/dhcp/leases"),
  ]);

  const d = ok(dhcp) ? (dhcp.dhcp || {}) : {};
  const reserved = ok(dhcp) ? (dhcp.reservedpools?.list || []) : [];
  const leaseList = leaseRows(leases);
  const clientList = leaseRows(clients);
  const lanMac = ok(stats) ? stats.lan?.macaddress : null;
  const ports = ok(stats) ? (stats.lan?.interfaces || []) : [];
  const ph = ok(phSt) && phSt.configured ? phSt : null;
  const phLeaseList = ok(phLeases) ? (phLeases.leases || []) : [];

  /* DHCP server form */
  const dhcpForm = formCard({
    title: "DHCP server", icon: "lan",
    subtitle: `LAN address pool — gateway is ${d.iprouter || "?"}`,
    fields: [
      { name: "enable", label: "DHCP server", type: "toggle", value: !!d.enable, span: 2,
        hint: "Hands out addresses on the LAN. Turn off only if another device does DHCP." },
      { name: "minaddress", label: "Pool start", type: "ip", value: d.minaddress || "", required: true },
      { name: "maxaddress", label: "Pool end", type: "ip", value: d.maxaddress || "", required: true },
      { name: "leasetime", label: "Lease time (seconds)", type: "number", value: d.leasetime ?? 86400, min: 60, max: 31536000,
        hint: "86400 = 1 day" },
      { name: "iprouter", label: "Router address", type: "ip", value: d.iprouter || "" },
    ],
    onSubmit: async (v) => {
      const oct = ip => String(ip).split(".").map(Number);
      const [a, b] = [oct(v.minaddress), oct(v.maxaddress)];
      const cmp = a.reduce((x, y, i) => x || y - b[i], 0);
      if (cmp >= 0) throw new Error("Pool start must be lower than pool end");
      if (!(await confirmDialog({
        title: "Apply DHCP changes?",
        text: "Devices may need to reconnect to the network to pick up the new settings.",
        confirmText: "Save",
      }))) return;
      await api.put("/api/v1/dhcp", {
        enable: !!v.enable, minaddress: v.minaddress, maxaddress: v.maxaddress,
        leasetime: Number(v.leasetime), iprouter: v.iprouter,
      });
      toast("DHCP settings saved.");
      ctx.reload();
    },
  });

  /* leases */
  const leasesCard = card({
    title: "DHCP leases", icon: "clock",
    subtitle: `${leaseList.length} active lease${leaseList.length === 1 ? "" : "s"}`,
    actions: [refreshBtn(() => ctx.reload())],
    children: table({
      columns: [
        { label: "IP", render: r => h("span", { class: "mono" }, r.ipaddress || r.ip || "—") },
        { label: "MAC", render: r => h("span", { class: "mono" }, r.macaddress || r.mac || "—") },
        { label: "Hostname", render: r => r.hostname || r.friendlyHostname || h("span", { class: "faint" }, "—") },
        { label: "Expires", render: r => r.leasetime || r.expires != null ? fmt.ago(r.expires || "") : "—" },
      ],
      rows: leaseList,
    }),
  });
  if (!leaseList.length) {
    leasesCard.querySelector(".card-body").replaceChildren(
      h("div", { class: "empty" }, icon("clock"),
        h("div", { class: "empty-title" }, "No active leases"),
        h("div", { class: "empty-text" }, d.enable
          ? "The DHCP server is on but hasn't handed out an address yet (or leases expired)."
          : "The DHCP server is disabled — see the form above. Static hosts are listed on the Hosts page.")));
  }

  /* reserved / static clients */
  const reservedCard = card({
    title: "Reserved addresses", icon: "lock",
    subtitle: "DHCP clients pinned to a fixed IP",
    actions: [refreshBtn(() => ctx.reload())],
    children: [
      table({
        columns: [
          { label: "IP", render: r => h("span", { class: "mono" }, r.ipaddress || r.ip || "—") },
          { label: "MAC", render: r => h("span", { class: "mono" }, r.macaddress || r.mac || "—") },
          { label: "Hostname", render: r => r.hostname || r.friendlyHostname || h("span", { class: "faint" }, "—") },
          { label: "", render: r => h("button", {
              class: "btn-link danger", type: "button",
              onclick: async () => {
                if (!(await confirmDialog({ title: "Remove reservation?", text: `${r.ipaddress || r.ip} — ${r.macaddress || r.mac}`, confirmText: "Remove", danger: true }))) return;
                try {
                  await api.del(`/api/v1/dhcp/clients/${r.id}`);
                  toast("Reservation removed.");
                  ctx.reload();
                } catch (e) { toast(e.message, "bad"); }
              },
            }, "Remove") },
        ],
        rows: [...reserved, ...clientList.filter(c => !reserved.includes(c))],
      }),
      h("div", { class: "form-actions" },
        h("button", { class: "btn small", type: "button", onclick: () => addReserved(() => ctx.reload()) }, icon("plus"), "Reserve an address")),
    ],
  });

  /* Pi-hole DHCP leases (only when the integration is configured) */
  let phCard = null;
  if (ph) {
    const phSub = ph.reachable === false
      ? `Pi-hole at ${ph.host} didn't answer${ph.error ? ` — ${ph.error}` : ""}`
      : `${phLeaseList.length} lease${phLeaseList.length === 1 ? "" : "s"} held by Pi-hole's DHCP server`
        + (ph.version ? ` · Pi-hole ${ph.version}` : "");
    phCard = card({
      title: "DHCP leases", icon: "clock",
      subtitle: phSub,
      actions: [phBadge(), refreshBtn(() => ctx.reload())],
      children: ph.reachable === false
        ? note(`Can't reach the Pi-hole — showing gateway data only.`, "warn")
        : table({
            columns: [
              { label: "IP", render: r => h("span", { class: "mono" }, r.ip || "—") },
              { label: "MAC", render: r => h("span", { class: "mono" }, String(r.hwaddr || "").toUpperCase() || "—") },
              { label: "Hostname", render: r => r.name || h("span", { class: "faint" }, "—") },
              { label: "Expires", render: r => agoEpoch(r.expires) },
            ],
            rows: phLeaseList,
          }),
    });
  }

  /* LAN ports */
  const portsCard = card({
    title: "LAN ports", icon: "lan",
    subtitle: lanMac ? `Gateway LAN MAC ${lanMac}` : undefined,
    children: table({
      columns: [
        { label: "Port", key: "name" },
        { label: "Link", render: r => statusPill(r.status) },
        { label: "Speed", render: r => r.status === "UP" ? `${r.curbitrate} Mbps (${r.maxbitrate}, ${r.duplex})` : "—" },
        { label: "Received", render: r => fmt.bytes(r.rx?.bytes) },
        { label: "Sent", render: r => fmt.bytes(r.tx?.bytes) },
      ],
      rows: ports,
    }),
  });

  view.replaceChildren(dhcpForm.el, h("div", { class: "grid cols-2" }, leasesCard, reservedCard),
    ...(phCard ? [phCard] : []), portsCard);
}

function addReserved(reload) {
  const fc = formCard({
    fields: [
      { name: "macaddress", label: "MAC address", type: "text", required: true, placeholder: "AA:BB:CC:DD:EE:FF", span: 2, maxlength: 17 },
      { name: "ipaddress", label: "IP address", type: "ip", required: true },
      { name: "hostname", label: "Hostname", type: "text" },
    ],
    submitText: "Reserve",
    onSubmit: async (v) => {
      await api.post("/api/v1/dhcp/clients", {
        macaddress: v.macaddress.toUpperCase(), ipaddress: v.ipaddress, hostname: v.hostname,
      });
      toast("Reservation added.");
      m.close();
      reload();
    },
  });
  const m = modal({ title: "Reserve a DHCP address", children: [fc.el] });
}