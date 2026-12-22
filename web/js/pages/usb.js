// USB storage & media server — attached devices, Samba, DLNA.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, pill, spinner, toast, table, note, formCard, refreshBtn,
} from "../ui.js";

export async function usbPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [devices, samba, dlna] = await all([
    () => api.get("/api/v1/usb/devices"),
    () => api.get("/api/v1/usb/samba"),
    () => api.get("/api/v1/usb/dlna"),
  ]);

  const devs = ok(devices) ? (devices.usb?.devices || []) : [];
  const smb = ok(samba) ? samba : {};
  const dl = ok(dlna) ? dlna : {};

  const devCard = card({
    title: "Attached devices", icon: "usb",
    actions: [refreshBtn(() => ctx.reload())],
    children: devs.length ? table({
      columns: [
        { label: "Device", render: r => h("span", { class: "mono" }, r.vendor || r.model || r.name || JSON.stringify(r)) },
        { label: "Size", render: r => r.size ? `${Math.round(Number(r.size) / 1024 / 1024 / 1024)} GB` : "—" },
        { label: "Status", render: r => pill(r.status || "—") },
      ],
      rows: devs,
    }) : h("div", { class: "empty" }, icon("usb"),
        h("div", { class: "empty-title" }, "No USB devices attached"),
        h("div", { class: "empty-text" }, "Plug a drive into the USB port and refresh — it will show up here, and the Samba/DLNA servers below will share it.")),
  });

  const sambaCard = card({
    title: "Samba / network share", icon: "server",
    subtitle: "Share the USB drive over the LAN (\\192.168.0.1)",
    children: [
      formCard({
        fields: [
          { name: "enable", label: "Samba share", type: "toggle", value: String(smb.enable) === "true", span: 2 },
          { name: "readonly", label: "Read-only", type: "toggle", value: String(smb.readonly) === "true", span: 2,
            hint: "Prevent changes to files on the drive" },
        ],
        submitText: "Save",
        onSubmit: async (v) => {
          await api.put("/api/v1/usb/samba", { enable: v.enable, readonly: v.readonly });
          toast("Samba settings saved.");
          ctx.reload();
        },
      }).el,
    ],
  });

  const dlnaCard = card({
    title: "DLNA media server", icon: "radio",
    subtitle: "Stream media to TVs, consoles and speakers",
    children: [
      formCard({
        fields: [
          { name: "enable", label: "DLNA server", type: "toggle", value: !!dl.enable, span: 2 },
          { name: "friendly_name", label: "Server name", type: "text", value: dl.friendly_name || "", span: 2 },
          { name: "server_port", label: "Port", type: "number", value: dl.server_port ?? 9000, min: 1, max: 65535 },
          { name: "aggregation", label: "Aggregate folders", type: "toggle", value: !!dl.aggregation,
            hint: "Treat the whole drive as one library" },
        ],
        submitText: "Save",
        onSubmit: async (v) => {
          await api.put("/api/v1/usb/dlna", {
            enable: v.enable, friendly_name: v.friendly_name,
            server_port: Number(v.server_port), aggregation: v.aggregation,
          });
          toast("DLNA settings saved.");
          ctx.reload();
        },
      }).el,
    ],
  });

  view.replaceChildren(devCard, h("div", { class: "grid cols-2" }, sambaCard, dlnaCard));
}