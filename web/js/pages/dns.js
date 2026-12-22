// DNS — resolver settings (IPv4/IPv6), upstream DNS, dynamic DNS clients.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, pill, spinner, toast, table, note, formCard, confirmDialog, modal, refreshBtn,
} from "../ui.js";

export async function dnsPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [v4, v6, upstream, ddns] = await all([
    () => api.get("/api/v1/dns/ipv4"),
    () => api.get("/api/v1/dns/ipv6"),
    () => api.get("/api/v1/dns"),
    () => api.get("/api/v1/dns/dynamic_dns_clients"),
  ]);

  const dns = ok(v4) ? (v4.DNS || {}) : {};
  const staticCfg = dns.static || {};
  const providers = ok(v4) ? (v4.providersList || []) : [];
  const v6cfg = ok(v6) ? v6 : {};
  const up = ok(upstream) ? (upstream.servers || {}) : {};
  const ddnsList = ok(ddns) ? (ddns.clients?.list || []) : [];

  /* IPv4 resolver form */
  const providerOpts = [
    ...providers.map(p => ({ value: p.alias, label: `${p.alias} (${p.servers})` })),
    { value: "custom", label: "Custom servers…" },
  ];
  const curProvider = staticCfg.provider || "custom";
  const knownAlias = providers.some(p => p.alias === curProvider);

  const v4Form = formCard({
    title: "IPv4 DNS", icon: "dns",
    subtitle: "Which servers the gateway hands to LAN devices",
    fields: [
      { name: "dnsMode", label: "Mode", type: "select", value: dns.dnsMode || "STATIC",
        options: [{ value: "STATIC", label: "Static servers" }, { value: "DHCP", label: "Get from ISP (DHCP)" }], span: 2 },
      { name: "provider", label: "Provider", type: "select", value: knownAlias ? curProvider : "custom",
        options: providerOpts, showIf: v => v.dnsMode === "STATIC" },
      { name: "servers", label: "DNS servers", type: "text", required: true, span: 2,
        value: staticCfg.servers || "", placeholder: "1.1.1.1,1.0.0.1",
        hint: "Comma-separated. Picking a provider above fills this in.",
        showIf: v => v.dnsMode === "STATIC" },
    ],
    onSubmit: async (v) => {
      const body = { dnsMode: v.dnsMode };
      if (v.dnsMode === "STATIC") {
        if (v.provider !== "custom") {
          body.provider = v.provider;
          const p = providers.find(x => x.alias === v.provider);
          if (p) body.servers = p.servers;
        } else {
          body.provider = "custom";
          body.servers = v.servers;
        }
      }
      await api.put("/api/v1/dns/ipv4", body);
      toast("DNS settings saved — devices may need to renew their address.");
      ctx.reload();
    },
  });
  // provider select auto-fills the servers field. Use delegation on the form
  // because formCard re-renders fields (and replaces elements) on every change.
  {
    v4Form.el.addEventListener("change", (e) => {
      if (e.target.name !== "provider") return;
      const p = providers.find(x => x.alias === e.target.value);
      const srv = v4Form.el.querySelector('[name="servers"]');
      if (p && srv) srv.value = p.servers;
    });
  }

  /* IPv6 DNS */
  const v6Form = formCard({
    title: "IPv6 DNS", icon: "dns",
    subtitle: "IPv6 resolvers (IPv6 is off on this gateway)",
    fields: [
      { name: "enable", label: "IPv6 DNS", type: "toggle", value: !!Number(v6cfg.enable), span: 2 },
      { name: "primary", label: "Primary server", type: "text", value: v6cfg.primary || "", placeholder: "::1", showIf: v => v.enable },
      { name: "secondary", label: "Secondary server", type: "text", value: v6cfg.secondary || "", placeholder: "::1", showIf: v => v.enable },
    ],
    onSubmit: async (v) => {
      await api.put("/api/v1/dns/ipv6", {
        enable: v.enable ? 1 : 0, primary: v.primary || "", secondary: v.secondary || "",
      });
      toast("IPv6 DNS saved.");
      ctx.reload();
    },
  });

  const upCard = card({
    title: "Upstream DNS", icon: "server",
    subtitle: "What the gateway itself uses to resolve names",
    children: kv([
      ["Advertised (secondary)", h("span", { class: "mono" }, up.secondary_primary_ipv4 || "—")],
      ["Primary IPv6", h("span", { class: "mono" }, up.primary_ipv6 || h("span", { class: "faint" }, "—"))],
      ["Secondary IPv6", h("span", { class: "mono" }, up.secondary_ipv6 || h("span", { class: "faint" }, "—"))],
    ]),
  });

  /* Dynamic DNS clients */
  const ddnsCard = card({
    title: "Dynamic DNS", icon: "link",
    subtitle: `${ddnsList.length} configured client${ddnsList.length === 1 ? "" : "s"}`,
    actions: [
      refreshBtn(() => ctx.reload()),
      h("button", { class: "btn small primary", type: "button", onclick: () => ddnsForm(null, () => ctx.reload()) }, icon("plus"), "Add"),
    ],
    children: table({
      columns: [
        { label: "Enabled", render: r => h("button", {
            class: "btn-link", type: "button",
            onclick: async () => {
              try {
                await api.put(`/api/v1/dns/dynamic_dns_clients/${r.id}`, { enable: !r.enable });
                toast("DDNS client updated.");
                ctx.reload();
              } catch (e) { toast(e.message, "bad"); }
            },
          }, pill(r.enable ? "on" : "off", r.enable ? "ok" : "muted")) },
        { label: "Provider", key: "server" },
        { label: "Hostname", render: r => h("span", { class: "mono" }, r.hostname || "—") },
        { label: "Username", render: r => r.username ? h("span", { class: "mono" }, r.username) : h("span", { class: "faint" }, "—") },
        { label: "Status", render: r => pill(r.status || "—") },
        { label: "", render: r => h("div", { class: "row", style: "justify-content:flex-end" },
            h("button", { class: "btn ghost small", type: "button", title: "Edit", onclick: () => ddnsForm(r, () => ctx.reload()) }, icon("edit")),
            h("button", { class: "btn ghost small", type: "button", title: "Delete", onclick: async () => {
              if (!(await confirmDialog({ title: "Delete DDNS client?", text: r.hostname || r.server, confirmText: "Delete", danger: true }))) return;
              try { await api.del(`/api/v1/dns/dynamic_dns_clients/${r.id}`); toast("Deleted."); ctx.reload(); }
              catch (e) { toast(e.message, "bad"); }
            } }, icon("trash"))) },
      ],
      rows: ddnsList,
    }),
  });

  view.replaceChildren(v4Form.el, h("div", { class: "grid cols-2" }, v6Form.el, upCard), ddnsCard);
}

function ddnsForm(existing, reload) {
  const fc = formCard({
    fields: [
      { name: "enable", label: "Enabled", type: "toggle", value: existing ? !!existing.enable : true, span: 2 },
      { name: "server", label: "Provider", type: "text", required: true, value: existing?.server || "DynDNS",
        hint: "e.g. DynDNS, ChangeIP…", span: 2 },
      { name: "hostname", label: "Hostname", type: "text", required: true, value: existing?.hostname || "", placeholder: "home.example.com" },
      { name: "username", label: "Username", type: "text", value: existing?.username || "" },
      { name: "password", label: "Password", type: "password", value: existing?.password || "" },
    ],
    submitText: existing ? "Save" : "Add",
    onSubmit: async (v) => {
      const body = { enable: !!v.enable, server: v.server, hostname: v.hostname, username: v.username, password: v.password };
      if (existing) await api.put(`/api/v1/dns/dynamic_dns_clients/${existing.id}`, body);
      else await api.post("/api/v1/dns/dynamic_dns_clients", body);
      toast("Dynamic DNS saved.");
      m.close();
      reload();
    },
  });
  const m = modal({ title: existing ? "Edit DDNS client" : "Add DDNS client", children: [fc.el] });
}