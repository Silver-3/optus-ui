// NAT / port forwarding — rules CRUD, DMZ, UPnP.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, pill, statusPill, spinner, toast, table,
  note, formCard, confirmDialog, modal, refreshBtn,
} from "../ui.js";

/* Field names for rule writes follow the confirmed-working pattern in docs/api.md. */
function ruleToForm(v, existing) {
  const f = {
    enable: existing ? String(existing.enable ? 1 : 0) : (v.enable ? "1" : "0"),
    description: v.description || "",
    service: "OTHER",
    protocol: v.protocol,
    ipaddress: v.ipaddress,
    externalPort: String(v.externalPort),
    internalPort: String(v.internalPort),
    externalEndPort: String(v.externalEndPort || 0),
  };
  if (v.ipremote) f.ipremote = v.ipremote;
  return f;
}

function ruleModal(existing, reload) {
  const r = existing || {};
  const fc = formCard({
    fields: [
      { name: "description", label: "Description", type: "text", value: r.description || "", required: true, span: 2,
        placeholder: "e.g. Game server" },
      { name: "protocol", label: "Protocol", type: "select", value: r.protocol || "TCP",
        options: ["TCP", "UDP", "BOTH"] },
      { name: "externalPort", label: "External port(s)", type: "ports", value: r.externalPort && r.externalPort !== "0" ? r.externalPort : "",
        required: true, placeholder: "80 or 8080-8090",
        hint: "Port, or a range for a block of ports" },
      { name: "ipaddress", label: "Internal IP", type: "ip", value: r.internalIP || "", required: true,
        placeholder: "192.168.0.100", hint: "The LAN device this forwards to" },
      { name: "internalPort", label: "Internal port", type: "ports", value: r.internalPort && r.internalPort !== "0" ? r.internalPort : "",
        required: true, placeholder: "80", hint: "Leave same as external for a 1:1 forward" },
      { name: "ipremote", label: "Remote IP limit (optional)", type: "ip", value: r.externalIP || "",
        hint: "Only accept connections from this external IP", span: 2 },
      { name: "enable", label: "Rule enabled", type: "toggle", value: existing ? !!Number(r.enable) : true, span: 2 },
    ],
    submitText: existing ? "Save rule" : "Add rule",
    onSubmit: async (v) => {
      // normalise "80" / "8080-8090" into start/end
      const parseRange = (s, fallbackSame = false) => {
        const m = String(s).trim().match(/^(\d+)(?:-(\d+))?$/);
        if (!m) throw new Error("Ports must be a number or a range like 8080-8090");
        return { start: Number(m[1]), end: m[2] ? Number(m[2]) : (fallbackSame ? Number(m[1]) : 0) };
      };
      const ext = parseRange(v.externalPort);
      const intp = parseRange(v.internalPort, true);
      if (ext.end && !intp.end) intp.end = ext.end;  // range forwards stay aligned
      const body = ruleToForm({ ...v, externalPort: ext.start, externalEndPort: ext.end, internalPort: intp.start }, existing);
      if (existing) await api.put(`/api/v1/nat/rules/${existing.id}`, body);
      else await api.post("/api/v1/nat/rules", body);
      toast(existing ? "Rule updated." : "Port forward added.");
      m.close();
      reload();
    },
  });
  const m = modal({
    title: existing ? "Edit port forward" : "Add port forward",
    children: [fc.el],
    wide: true,
  });
}

export async function natPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [nat, rules, dmz, upnp, igd] = await all([
    () => api.get("/api/v1/nat"),
    () => api.get("/api/v1/nat/rules"),
    () => api.get("/api/v1/nat/dmz"),
    () => api.get("/api/v1/advanced/upnp"),
    () => api.get("/api/v1/upnp/igd"),
  ]);

  const natOn = ok(nat) ? String(nat.nat?.enable) === "true" || Number(nat.nat?.enable) === 1 : true;
  const ruleList = ok(rules) ? (rules.nat?.rules || []).filter(r => r.service !== "DMZ") : [];
  const dmzInfo = ok(dmz) ? (dmz.nat?.dmz?.[0] || {}) : {};
  const upnpOn = ok(upnp) ? !!upnp.UPNPEnable : null;
  const igdInfo = ok(igd) ? (igd.upnp?.igd || {}) : {};

  /* NAT master toggle */
  const natCard = card({
    title: "NAT", icon: "nat",
    subtitle: "Network address translation — shares your one public IP across the LAN",
    children: [
      kv([["NAT", pill(natOn ? "Enabled" : "Disabled", natOn ? "ok" : "bad")]]),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn small", type: "button", disabled: !ok(nat),
          onclick: async (e) => {
            if (!(await confirmDialog({
              title: natOn ? "Disable NAT?" : "Enable NAT?",
              text: natOn ? "Without NAT, LAN devices lose internet access." : "LAN devices will share the public IP again.",
              confirmText: natOn ? "Disable" : "Enable", danger: natOn,
            }))) return;
            e.currentTarget.disabled = true;
            try {
              await api.put("/api/v1/nat", { enable: natOn ? "false" : "true" });
              toast("NAT updated.");
              ctx.reload();
            } finally { e.currentTarget.disabled = false; }
          },
        }, natOn ? "Disable NAT" : "Enable NAT")),
    ],
  });

  /* rules table */
  const rulesCard = card({
    title: "Port forwarding rules", icon: "link",
    subtitle: `${ruleList.length} rule${ruleList.length === 1 ? "" : "s"}`,
    actions: [
      refreshBtn(() => ctx.reload()),
      h("button", { class: "btn small primary", type: "button", onclick: () => ruleModal(null, () => ctx.reload()) },
        icon("plus"), "Add rule"),
    ],
    children: table({
      columns: [
        { label: "", render: r => h("button", {
            class: "btn-link", type: "button", title: "Toggle",
            onclick: async () => {
              try {
                await api.put(`/api/v1/nat/rules/${r.id}`, { enable: Number(r.enable) ? "0" : "1" });
                toast(Number(r.enable) ? "Rule disabled." : "Rule enabled.");
                ctx.reload();
              } catch (e) { toast(e.message, "bad"); }
            },
          }, pill(Number(r.enable) ? "on" : "off", Number(r.enable) ? "ok" : "muted")) },
        { label: "Description", render: r => h("div", { class: "cell-main" }, r.description || r.service || "—") },
        { label: "Protocol", render: r => pill(r.protocol) },
        { label: "External", render: r => h("span", { class: "mono" },
            r.externalEndPort && r.externalEndPort !== "0"
              ? `${r.externalPort}-${r.externalEndPort}` : (r.externalPort || "—")) },
        { label: "→ Internal", render: r => h("span", { class: "mono" },
            `${r.internalIP || "?"}:${r.internalPort && r.internalPort !== "0" ? r.internalPort : r.externalPort}`) },
        { label: "", render: r => h("div", { class: "row", style: "justify-content:flex-end" },
            h("button", { class: "btn ghost small", type: "button", title: "Edit", onclick: () => ruleModal(r, () => ctx.reload()) }, icon("edit")),
            h("button", { class: "btn ghost small", type: "button", title: "Delete", onclick: async () => {
              if (!(await confirmDialog({ title: "Delete rule?", text: r.description || `${r.protocol} ${r.externalPort} → ${r.internalIP}`, confirmText: "Delete", danger: true }))) return;
              try { await api.del(`/api/v1/nat/rules/${r.id}`); toast("Rule deleted."); ctx.reload(); }
              catch (e) { toast(e.message, "bad"); }
            } }, icon("trash"))) },
      ],
      rows: ruleList,
      rowClass: r => Number(r.enable) ? "" : "off",
    }),
  });

  /* DMZ */
  const dmzOn = String(dmzInfo.state).toUpperCase() === "ENABLED" || Number(dmzInfo.enable) === 1;
  const dmzCard = card({
    title: "DMZ", icon: "shield",
    subtitle: "Expose one LAN device to the internet completely",
    children: [
      note("DMZ sends every unsolicited inbound port to a single device — only use it for troubleshooting. A device in the DMZ ignores the port-forward rules above.", "warn"),
      kv([
        ["DMZ host", dmzOn ? h("span", { class: "mono" }, dmzInfo.ipaddress || "—") : h("span", { class: "faint" }, "disabled")],
        ["State", pill(dmzOn ? "Enabled" : "Disabled", dmzOn ? "warn" : "muted")],
      ]),
      formCard({
        fields: [
          { name: "ipaddress", label: "DMZ host IP", type: "ip", value: dmzInfo.ipaddress || "", required: true, span: 2 },
          { name: "state", label: "DMZ", type: "toggle", value: dmzOn, span: 2 },
        ],
        submitText: "Save DMZ",
        onSubmit: async (v) => {
          if (v.state && !(await confirmDialog({
            title: "Enable DMZ?", danger: true, requireText: "DMZ",
            text: `All inbound traffic will be sent to ${v.ipaddress}. This removes the firewall's protection for that device.`,
          }))) return;
          await api.put("/api/v1/nat/dmz", {
            ipaddress: v.ipaddress,
            state: v.state ? "ENABLED" : "DISABLED",
            enable: v.state ? "1" : "0",
          });
          toast("DMZ updated.");
          ctx.reload();
        },
      }).el,
    ],
  });

  /* UPnP */
  const upnpCard = card({
    title: "UPnP", icon: "key",
    subtitle: "Lets apps open ports on their own",
    children: [
      kv([
        ["UPnP", upnpOn == null ? "—" : pill(upnpOn ? "Enabled" : "Disabled", upnpOn ? "ok" : "muted")],
        ["Advertisement interval", igdInfo.adv_interval != null ? `${igdInfo.adv_interval}s` : "—"],
        ["TTL", igdInfo.adv_ttl != null ? String(igdInfo.adv_ttl) : "—"],
      ]),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn small", type: "button", disabled: upnpOn == null,
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              await api.put("/api/v1/advanced/upnp", { UPNPEnable: !upnpOn });
              toast("UPnP updated.");
              ctx.reload();
            } finally { e.currentTarget.disabled = false; }
          },
        }, upnpOn ? "Disable UPnP" : "Enable UPnP")),
    ],
  });

  view.replaceChildren(natCard, rulesCard, h("div", { class: "grid cols-2" }, dmzCard, upnpCard));
}