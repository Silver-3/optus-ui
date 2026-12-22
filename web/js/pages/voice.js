// Voice / VoIP — line status (read-only on this firmware).

import { api, ok } from "../api.js";
import { h, icon, card, kv, pill, statusPill, spinner, table, note, refreshBtn } from "../ui.js";

export async function voicePage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner("Loading voice status…"));

  const data = await api.get("/api/v1/voice").catch(() => null);
  if (!ok(data)) {
    view.replaceChildren(h("div", { class: "card" }, h("div", { class: "card-body" },
      h("p", { class: "field-error" }, data?.__error || "Can't read voice status."))));
    return;
  }

  const lines = data.lines || [];

  const card0 = card({
    title: "VoIP", icon: "phone",
    subtitle: data.enable ? "VoIP engine enabled" : "VoIP engine disabled",
    actions: [refreshBtn(() => ctx.reload())],
    children: [
      kv([["Engine", pill(data.enable ? "Enabled" : "Disabled", data.enable ? "ok" : "muted")]]),
      h("div", { style: "height:10px" }),
      table({
        columns: [
          { label: "Line", render: r => `Line ${r.id}` },
          { label: "Number", render: r => r.directoryNumber && r.directoryNumber !== "0000000000"
              ? h("span", { class: "mono" }, r.directoryNumber)
              : h("span", { class: "faint" }, "not assigned") },
          { label: "Status", render: r => statusPill(r.status) },
          { label: "Call state", render: r => pill(r.callState || "—") },
          { label: "Reason", render: r => r.statusReason && r.statusReason !== "NONE" ? r.statusReason : h("span", { class: "faint" }, "—") },
        ],
        rows: lines,
      }),
      note("Both phone lines are unprovisioned on this connection — the VoIP sub-resources (SIP, codecs, phone books) aren't enabled on this firmware, so this page is status-only.", ""),
    ],
  });

  view.replaceChildren(card0);
}