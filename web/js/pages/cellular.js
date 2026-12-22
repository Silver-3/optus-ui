// Cellular / LTE — backup mobile WAN status and settings.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, statCard, pill, statusPill, spinner, toast, table, note, refreshBtn,
} from "../ui.js";

export async function cellularPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [iface, optus, lock, aps, netType] = await all([
    () => api.get("/api/v2/cellular/interface/1"),
    () => api.get("/api/v1/optus/cellular"),
    () => api.get("/api/v1/optus/cellular/lock"),
    () => api.get("/api/v1/cellular/access_point"),
    () => api.get("/api/v1/cellular/network_type"),
  ]);

  const i = ok(iface) ? (iface.cellular?.interfaces || {}) : {};
  const o = ok(optus) ? (optus.cellular || {}) : {};
  const usim = i.usim || o.usim || {};
  const status = i.status || o.status || "UNKNOWN";
  const dormant = String(status).toUpperCase() === "DORMANT";
  const apList = ok(aps) ? (aps.cellular?.access_points || []) : [];

  const statusRow = h("div", { class: "grid auto" },
    statCard({ label: "Cellular status", value: String(status), sub: i.enable === "true" || i.enable === true ? "Interface enabled" : "Interface disabled", icon: "signal", tone: dormant ? "warn" : "ok" }),
    statCard({ label: "SIM", value: String(usim.status || usim.inserted || "—"), sub: usim.imsi ? `IMSI ${usim.imsi}` : undefined, icon: "key", tone: String(usim.status || "").toUpperCase() === "VALID" ? "ok" : "warn" }),
    statCard({ label: "Network", value: o.network_in_use || i.network_in_use || "—", sub: i.current_access_technology || "No access technology", icon: "radio", tone: "info" }),
    statCard({ label: "Signal (RSRP)", value: o.lte_cell?.rsrp && o.lte_cell.rsrp !== "0" ? `${o.lte_cell.rsrp} dBm` : "—", sub: "Reference signal receive power", icon: "activity", tone: "accent" }),
  );

  if (dormant) {
    statusRow.append(note(
      "The cellular interface is DORMANT — this gateway is running on its fixed (FTTH/ethernet) WAN, so the mobile modem is idle. Settings below still apply if a SIM takes over.",
      ""));
  }

  const infoCard = card({
    title: "Modem", icon: "signal",
    actions: [refreshBtn(() => ctx.reload())],
    children: kv([
      ["Interface", `#${i.id || "1"}`],
      ["Status", statusPill(status)],
      ["Enabled", pill(String(i.enable) === "true" || i.enable === true ? "yes" : "no")],
      ["IMEI", h("span", { class: "mono" }, i.imei || "—")],
      ["Module firmware", h("span", { class: "mono small" }, i.swversion || "—")],
      ["SIM status", statusPill(usim.status || usim.inserted || "—")],
      ["MSISDN", usim.msisdn || h("span", { class: "faint" }, "—")],
      ["Preferred bands", h("span", { class: "mono small" }, i.preferred_lte_bands || "—")],
      ["Carrier lock", pill(ok(lock) ? lock.lock : "—", ok(lock) && lock.lock === "ENABLED" ? "ok" : "muted")],
      ["Network type", ok(netType) && netType.cellular?.network_type ? netType.cellular.network_type : h("span", { class: "faint" }, "not registered")],
    ]),
  });

  const lockCard = card({
    title: "Carrier / band lock", icon: "ban",
    subtitle: "Restrict which mobile networks the modem may attach to",
    children: [
      kv([["Lock state", pill(ok(lock) ? lock.lock : "—")]]),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn small", type: "button", disabled: !ok(lock),
          onclick: async (e) => {
            const on = lock.lock !== "ENABLED";
            if (!(await confirmDialog({
              title: on ? "Enable carrier lock?" : "Disable carrier lock?",
              text: on ? "The modem will only attach to the provisioned carrier."
                       : "The modem may roam onto other networks.",
              confirmText: on ? "Enable" : "Disable", danger: !on,
            }))) return;
            e.currentTarget.disabled = true;
            try {
              await api.put("/api/v1/optus/cellular/lock", { lock: on ? "ENABLED" : "DISABLED" });
              toast("Carrier lock updated.");
              ctx.reload();
            } finally { e.currentTarget.disabled = false; }
          },
        }, ok(lock) && lock.lock === "ENABLED" ? "Unlock networks" : "Lock to carrier")),
    ],
  });

  const apnCard = card({
    title: "Access point names (APN)", icon: "link",
    subtitle: "How the modem connects to the mobile data network",
    children: table({
      columns: [
        { label: "APN", render: r => h("span", { class: "mono" }, r.apn || "—") },
        { label: "Username", render: r => r.username ? h("span", { class: "mono" }, r.username) : h("span", { class: "faint" }, "—") },
        { label: "Enabled", render: r => pill(String(r.enable) === "true" || r.enable === true ? "yes" : "no") },
        { label: "ID", render: r => h("span", { class: "mono small muted" }, `#${r.id}`) },
      ],
      rows: apList,
    }),
  });
  if (apList.length) {
    apnCard.querySelector(".card-body").append(note(
      "APN editing isn't exposed here — the write route is unprobed on this firmware. Use the stock UI if you need to change it.", "warn"));
  }

  view.replaceChildren(statusRow, infoCard, h("div", { class: "grid cols-2" }, lockCard, apnCard));
}