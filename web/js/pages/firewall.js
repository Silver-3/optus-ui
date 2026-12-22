// Firewall — security level, custom rules, remote-management access list.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, pill, statusPill, spinner, toast, table,
  note, formCard, confirmDialog, modal, refreshBtn,
} from "../ui.js";

const INTFS = ["LAN", "WAN", "IP_DATA"];

function firewallRuleModal(existing, reload) {
  const r = existing || {};
  const fc = formCard({
    fields: [
      { name: "description", label: "Description", type: "text", value: r.description || "", span: 2 },
      { name: "action", label: "Action", type: "select", value: r.action || "Accept",
        options: ["Accept", "Drop", "Reject"] },
      { name: "protocols", label: "Protocol", type: "select", value: r.protocols || "tcp",
        options: ["tcp", "udp", "icmp", "esp", "ah", "gre", "igmp"] },
      { name: "srcintf", label: "Source interface", type: "select", value: r.srcintf || "LAN", options: INTFS },
      { name: "dstintf", label: "Destination interface", type: "select", value: r.dstintf || "WAN", options: INTFS },
      { name: "srcip", label: "Source IP / net", type: "text", value: r.srcip && r.srcip !== "0.0.0.0" ? r.srcip : "",
        placeholder: "0.0.0.0 = any", span: 2 },
      { name: "dstip", label: "Destination IP", type: "text", value: r.dstip && r.dstip !== "0.0.0.0" ? r.dstip : "",
        placeholder: "0.0.0.0 = any", span: 2 },
      { name: "srcports", label: "Source ports", type: "text", value: r.srcports && r.srcports !== "0" ? r.srcports : "", placeholder: "0 = any" },
      { name: "dstports", label: "Destination ports", type: "text", value: r.dstports && r.dstports !== "0" ? r.dstports : "", placeholder: "0 = any, or 80,443" },
      { name: "enable", label: "Rule enabled", type: "toggle", value: existing ? !!Number(r.enable) : true, span: 2 },
    ],
    submitText: existing ? "Save rule" : "Add rule",
    onSubmit: async (v) => {
      const body = {
        description: v.description || "",
        action: v.action,
        protocols: v.protocols,
        srcintf: v.srcintf,
        dstintf: v.dstintf,
        srcip: v.srcip || "0.0.0.0",
        dstip: v.dstip || "0.0.0.0",
        srcports: v.srcports || "0",
        dstports: v.dstports || "0",
        enable: v.enable ? 1 : 0,
        ipprotocol: r.ipprotocol || "ipv4",
      };
      if (existing) {
        Object.assign(body, { id: existing.id, order: existing.order, srcipnot: existing.srcipnot ?? 0,
          dstipnot: existing.dstipnot ?? 0, srcportnot: existing.srcportnot || "false",
          dstportnot: existing.dstportnot || "false", srcportrangemax: existing.srcportrangemax || "0",
          dstportrangemax: existing.dstportrangemax || "0" });
        await api.put(`/api/v1/firewall/rules/${existing.id}`, body);
      } else {
        await api.post("/api/v1/firewall/rules", body);
      }
      toast("Firewall rule saved.");
      m.close();
      reload();
    },
  });
  const m = modal({ title: existing ? "Edit firewall rule" : "Add firewall rule", children: [fc.el], wide: true });
}

export async function firewallPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [fw, rules, allow, remoteUrl] = await all([
    () => api.get("/api/v1/firewall"),
    () => api.get("/api/v1/firewall/rules"),
    () => api.get("/api/v1/oper/allowaccess"),
    () => api.get("/api/v1/remote-access-url"),
  ]);

  const level = ok(fw) ? Number(fw.firewall?.level ?? 2) : 2;
  const ruleList = ok(rules) ? (rules.firewall?.rules || []) : [];
  const allowList = ok(allow) ? (allow.allowaccess?.list || []) : [];

  /* security level */
  const levelCard = card({
    title: "Security level", icon: "shield",
    subtitle: "How strict the built-in firewall is about inbound traffic",
    children: [
      kv([["Current level", pill(`Level ${level}`, level <= 2 ? "ok" : level === 3 ? "warn" : "bad")]]),
      formCard({
        fields: [
          { name: "level", label: "Level", type: "select", value: String(level), span: 2,
            options: [
              { value: "1", label: "1 — lowest (most inbound ports open)" },
              { value: "2", label: "2 — default for this gateway" },
              { value: "3", label: "3 — strict" },
              { value: "4", label: "4 — stricter" },
              { value: "5", label: "5 — highest (blocks almost everything inbound)" },
            ],
            hint: "Higher levels block more unsolicited inbound traffic. Port forwards keep working." },
        ],
        submitText: "Apply level",
        onSubmit: async (v) => {
          if (!(await confirmDialog({
            title: `Set firewall level to ${v.level}?`,
            text: "Some inbound connections may stop working immediately.",
            confirmText: "Apply", danger: Number(v.level) > level,
          }))) return;
          await api.put("/api/v1/firewall", { level: Number(v.level) });
          toast("Firewall level updated.");
          ctx.reload();
        },
      }).el,
    ],
  });

  /* rules */
  const rulesCard = card({
    title: "Custom rules", icon: "filter",
    subtitle: `${ruleList.length} rule${ruleList.length === 1 ? "" : "s"} — evaluated in order`,
    actions: [
      refreshBtn(() => ctx.reload()),
      h("button", { class: "btn small primary", type: "button", onclick: () => firewallRuleModal(null, () => ctx.reload()) },
        icon("plus"), "Add rule"),
    ],
    children: table({
      columns: [
        { label: "", render: r => h("button", {
            class: "btn-link", type: "button", title: "Toggle",
            onclick: async () => {
              try {
                await api.put(`/api/v1/firewall/rules/${r.id}`, { enable: Number(r.enable) ? 0 : 1 });
                toast("Rule updated.");
                ctx.reload();
              } catch (e) { toast(e.message, "bad"); }
            },
          }, pill(Number(r.enable) ? "on" : "off", Number(r.enable) ? "ok" : "muted")) },
        { label: "Action", render: r => pill(r.action, r.action === "Accept" ? "ok" : "bad") },
        { label: "Protocol", render: r => pill(String(r.protocols).toUpperCase()) },
        { label: "Source", render: r => h("span", { class: "mono small" },
            `${r.srcip || "any"}${r.srcports && r.srcports !== "0" ? `:${r.srcports}` : ""} · ${r.srcintf}`) },
        { label: "Destination", render: r => h("span", { class: "mono small" },
            `${r.dstip && r.dstip !== "0.0.0.0" ? r.dstip : "any"}${r.dstports && r.dstports !== "0" ? `:${r.dstports}` : ""} · ${r.dstintf}`) },
        { label: "", render: r => r.description ? h("span", { class: "cell-sub" }, r.description) : null },
        { label: "", render: r => h("div", { class: "row", style: "justify-content:flex-end" },
            h("button", { class: "btn ghost small", type: "button", title: "Edit", onclick: () => firewallRuleModal(r, () => ctx.reload()) }, icon("edit")),
            h("button", { class: "btn ghost small", type: "button", title: "Delete", onclick: async () => {
              if (!(await confirmDialog({ title: "Delete firewall rule?", text: r.description || `${r.protocols} ${r.srcintf}→${r.dstintf}`, confirmText: "Delete", danger: true }))) return;
              try { await api.del(`/api/v1/firewall/rules/${r.id}`); toast("Rule deleted."); ctx.reload(); }
              catch (e) { toast(e.message, "bad"); }
            } }, icon("trash"))) },
      ],
      rows: ruleList,
      rowClass: r => Number(r.enable) ? "" : "off",
    }),
  });

  /* remote management */
  const allowCard = card({
    title: "Remote management", icon: "user",
    subtitle: "Which external IPs may reach this admin UI from the internet",
    children: [
      allowList.length
        ? table({
            columns: [
              { label: "IP", render: r => h("span", { class: "mono" }, r.ipaddress || r.ip || JSON.stringify(r)) },
              { label: "", render: () => null },
            ],
            rows: allowList,
          })
        : h("p", { class: "muted small" }, "No external IPs are on the allow list."),
      kv([["Remote-access URL", ok(remoteUrl) ? h("span", { class: "mono small" }, JSON.stringify(remoteUrl)) : "—"]]),
      note("If this list is empty, remote management from the WAN is blocked — which is what you want. Keep it that way unless you know why you need it.", ""),
    ],
  });

  view.replaceChildren(levelCard, rulesCard, allowCard);
}