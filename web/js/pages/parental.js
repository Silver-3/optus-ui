// Parental control — master switch, schedules, URL filters.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, pill, spinner, toast, table,
  note, formCard, confirmDialog, modal, refreshBtn,
} from "../ui.js";

export async function parentalPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [pc, urls] = await all([
    () => api.get("/api/v1/parental_control"),
    () => api.get("/api/v1/parental_control/url_filters"),
  ]);

  const enabled = ok(pc) ? !!pc.enable : null;
  const schedules = ok(pc) ? (pc.schedules || []) : [];
  const urlList = ok(urls) ? (urls.url_filters?.list || []) : [];

  const masterCard = card({
    title: "Parental control", icon: "clock",
    subtitle: "Time schedules and content filters for LAN devices",
    children: [
      kv([["Status", enabled == null ? "—" : pill(enabled ? "Enabled" : "Disabled", enabled ? "ok" : "muted")]]),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn small", type: "button", disabled: enabled == null,
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              await api.put("/api/v1/parental_control/enable", { enable: !enabled });
              toast("Parental control updated.");
              ctx.reload();
            } catch (err) {
              toast(err.message + " (this route is unprobed on this firmware)", "warn", 6000);
            } finally { e.currentTarget.disabled = false; }
          },
        }, enabled ? "Disable" : "Enable")),
    ],
  });

  const schedulesCard = card({
    title: "Device schedules", icon: "calendar",
    subtitle: `${schedules.length} schedule${schedules.length === 1 ? "" : "s"}`,
    actions: [refreshBtn(() => ctx.reload())],
    children: [
      table({
        columns: [
          { label: "Device", render: r => h("span", { class: "mono" }, r.macaddress || r.device || "—") },
          { label: "Days", render: r => r.days || r.weekdays || "—" },
          { label: "Allowed", render: r => `${r.starttime || r.from || "?"} – ${r.stoptime || r.to || "?"}` },
          { label: "Status", render: r => pill(r.status || (r.enable ? "on" : "off")) },
        ],
        rows: schedules,
      }),
      note("Schedule editing isn't available in this UI — the write routes aren't enabled on this firmware. Use the stock gateway UI to create schedules.", "warn"),
    ],
  });

  const urlCard = card({
    title: "URL filters", icon: "ban",
    subtitle: `${urlList.length} entr${urlList.length === 1 ? "y" : "ies"}`,
    actions: [
      refreshBtn(() => ctx.reload()),
      h("button", { class: "btn small primary", type: "button", onclick: () => urlModal(null, () => ctx.reload()) },
        icon("plus"), "Add URL"),
    ],
    children: table({
      columns: [
        { label: "URL / keyword", render: r => h("span", { class: "mono" }, r.url || r.address || r.keyword || "—") },
        { label: "Action", render: r => pill(r.action || r.type || "block", (r.action || r.type) === "allow" ? "ok" : "bad") },
        { label: "", render: r => h("div", { class: "row", style: "justify-content:flex-end" },
            h("button", { class: "btn ghost small", type: "button", title: "Delete", onclick: async () => {
              if (!(await confirmDialog({ title: "Delete filter?", text: r.url || r.address || "", confirmText: "Delete", danger: true }))) return;
              try { await api.del(`/api/v1/parental_control/url_filters/${r.id}`); toast("Filter deleted."); ctx.reload(); }
              catch (e) { toast(e.message, "bad"); }
            } }, icon("trash"))) },
      ],
      rows: urlList,
    }),
  });

  view.replaceChildren(masterCard, schedulesCard, urlCard);
}

function urlModal(existing, reload) {
  const r = existing || {};
  const fc = formCard({
    fields: [
      { name: "url", label: "URL or keyword", type: "text", required: true, value: r.url || "", span: 2,
        placeholder: "www.example.com", hint: "Subdomains are usually matched too" },
      { name: "action", label: "Action", type: "select", value: r.action || "block",
        options: [{ value: "block", label: "Block" }, { value: "allow", label: "Always allow" }] },
      { name: "enable", label: "Enabled", type: "toggle", value: existing ? !!Number(r.enable ?? 1) : true },
    ],
    submitText: "Add filter",
    onSubmit: async (v) => {
      await api.post("/api/v1/parental_control/url_filters", {
        url: v.url, action: v.action, enable: v.enable ? 1 : 0,
      });
      toast("URL filter added.");
      m.close();
      reload();
    },
  });
  const m = modal({ title: "Add URL filter", children: [fc.el] });
}