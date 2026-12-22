// Wi-Fi — radios, SSIDs, guest networks, band steering, WPS, clients.

import { api, all, ok } from "../api.js";
import {
  h, icon, card, kv, statCard, pill, statusPill, fmt, spinner, toast, table,
  note, formCard, confirmDialog, refreshBtn, deviceCell,
} from "../ui.js";

/* Build one radio+SSID card from a /api/v2/wireless/<band> payload. */
function radioCard({ band, data, guest = false, onSaved }) {
  const w = data?.wireless || {};
  const radio = w.radio || {};
  const ssid = w.ssid || {};
  const sec = ssid.security || {};
  const channels = String(radio.possible_channels || radio.channel || "")
    .split(",").map(s => s.trim()).filter(Boolean);
  const protocols = String(sec.modes_supported || "WPA2-Personal,WPA3-Personal")
    .split(",").map(s => s.trim()).filter(Boolean);
  const isGuest = guest;

  const fields = [
    { name: "enable", label: "Enable this network", type: "toggle", value: !!ssid.enable, span: 2 },
    { name: "id", label: "Network name (SSID)", type: "text", value: ssid.id || "", required: true, maxlength: 32 },
    { name: "hidden", label: "Hide SSID", type: "toggle", value: !!ssid.hidden, hint: "Hidden networks don't show up in scans" },
    { name: "radio_enable", label: "Radio power", type: "toggle", value: radio.enable !== false && radio.enable !== 0, hint: "Turn the whole band off" },
    { name: "auto_channel_enable", label: "Auto channel", type: "toggle", value: radio.auto_channel_enable !== false, span: 2 },
    { name: "channel", label: "Channel", type: "select", value: String(radio.channel ?? ""),
      options: channels.length ? channels : ["1", "6", "11"],
      showIf: v => !v.auto_channel_enable },
    { name: "protocol", label: "Security", type: "select", value: sec.protocol || "",
      options: protocols.length ? protocols : ["WPA2-Personal"], span: 2 },
    { name: "passphrase", label: "Wi-Fi password", type: "password", value: sec.passphrase || "",
      span: 2, showIf: v => v.protocol && v.protocol !== "None",
      hint: "At least 8 characters for WPA2/WPA3" },
    { name: "wmm_enable", label: "WMM (QoS)", type: "toggle", value: ssid.wmm_enable !== false, span: 2 },
    { name: "client_isolation", label: "Client isolation", type: "toggle", value: !!ssid.client_isolation,
      hint: "Stops devices on this network from talking to each other", span: 2 },
    { name: "max_client", label: "Max clients", type: "number", value: ssid.max_client ?? 64, min: 1, max: 256 },
    { name: "htbw", label: "Channel width", type: "select", value: String(ssid.htbw ?? "AUTO"),
      options: String(radio.htbw_supported || "20MHz,40MHz,AUTO").split(","), },
  ];
  if (isGuest) {
    fields.splice(fields.findIndex(f => f.name === "radio_enable") + 1, 0,
      { name: "_guestnote", label: "", type: "static", span: 2,
        value: h("span", { class: "muted small" }, `BSSID ${ssid.bssid || "—"}`) });
  }

  const body = {};
  return card({
    title: guest ? `Guest Wi-Fi ${band}` : `Wi-Fi ${band} GHz`,
    icon: "wifi",
    subtitle: ssid.id ? `${ssid.id} · ${ssid.bssid || ""}` : undefined,
    actions: [pill(ssid.ssid_status || ssid.ap_status || "?")],
    children: [
      ...(guest ? [note("Guest traffic is isolated from your main network and the LAN.", "")] : []),
      formCard({
        fields,
        submitText: "Save Wi-Fi settings",
        onSubmit: async (v) => {
          if (v.passphrase && v.passphrase.length < 8 && v.protocol !== "None")
            throw new Error("The Wi-Fi password must be at least 8 characters");
          Object.assign(body, {
            enable: !!v.enable,
            id: v.id,
            hidden: !!v.hidden,
            protocol: v.protocol,
            wmm_enable: !!v.wmm_enable,
            client_isolation: !!v.client_isolation,
            max_client: Number(v.max_client) || 64,
            htbw: v.htbw,
          });
          if (v.passphrase) body.passphrase = v.passphrase;
          if (!guest) {
            body.radio_enable = !!v.radio_enable;
            body.auto_channel_enable = !!v.auto_channel_enable;
            if (!v.auto_channel_enable) body.channel = String(v.channel);
          }
          await api.put(`/api/v2/wireless/${guest ? "guest" + band.replace(".", "") : band}`, body);
          toast("Wi-Fi settings saved — devices may reconnect briefly.");
          onSaved();
        },
      }).el,
    ],
  });
}

export async function wifiPage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner());

  const [r24, r5, g24, g5, steer, ssidStatus, assoc24, assoc5, stats24, stats5, wps, defaults] = await all([
    () => api.get("/api/v2/wireless/24"),
    () => api.get("/api/v2/wireless/5"),
    () => api.get("/api/v2/wireless/guest24"),
    () => api.get("/api/v2/wireless/guest5"),
    () => api.get("/api/v1/wireless/bandsteering"),
    () => api.get("/api/v1/wireless/ssid_status"),
    () => api.get("/api/v2/wireless/assoclist/24"),
    () => api.get("/api/v2/wireless/assoclist/5"),
    () => api.get("/api/v2/wireless/stats/24"),
    () => api.get("/api/v2/wireless/stats/5"),
    () => api.get("/api/v1/wireless/wps"),
    () => api.get("/api/v1/ssid_default"),
  ]);

  const reload = () => ctx.reload();

  /* band steering + status */
  const steerOn = ok(steer) && String(steer.BandSteeringEnable) === "true";
  const steeringCard = card({
    title: "Band steering", icon: "radio",
    subtitle: "Move devices between 2.4 and 5 GHz automatically",
    children: [
      kv([["Status", pill(steerOn ? "Enabled" : "Disabled", steerOn ? "ok" : "muted")]]),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn small", type: "button", disabled: !ok(steer),
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              await api.put("/api/v1/wireless/bandsteering", { BandSteeringEnable: steerOn ? "false" : "true" });
              toast("Band steering updated.");
              reload();
            } finally { e.currentTarget.disabled = false; }
          },
        }, steerOn ? "Turn off" : "Turn on")),
    ],
  });

  const statusCard = card({
    title: "Network status", icon: "pulse",
    children: kv([
      ["2.4 GHz", ok(ssidStatus) ? statusPill(ssidStatus["2_4g"]) : "—"],
      ["5 GHz", ok(ssidStatus) ? statusPill(ssidStatus["5g"]) : "—"],
      ["2.4 GHz guest", ok(ssidStatus) ? statusPill(ssidStatus["2_4g_guest"]) : "—"],
      ["5 GHz guest", ok(ssidStatus) ? statusPill(ssidStatus["5g_guest"]) : "—"],
      ["Mesh backhaul", ok(ssidStatus) ? statusPill(ssidStatus["5g_bh"]) : "—"],
      ...(ok(defaults) ? [["Factory-default SSIDs",
        h("span", { class: "mono small" }, `${defaults.wifi2_ssid || "?"} / ${defaults.wifi3_ssid || "?"}`)]] : []),
    ]),
  });

  /* connected clients */
  const clients = [
    ...(ok(assoc24) ? (assoc24.hosts?.list || []).map(x => ({ ...x, band: "2.4 GHz" })) : []),
    ...(ok(assoc5) ? (assoc5.hosts?.list || []).map(x => ({ ...x, band: "5 GHz" })) : []),
  ];
  const clientsCard = card({
    title: "Connected Wi-Fi clients", icon: "devices",
    subtitle: `${clients.length} device${clients.length === 1 ? "" : "s"} associated`,
    actions: [refreshBtn(reload)],
    children: table({
      columns: [
        { label: "Device", render: r => deviceCell(r) },
        { label: "IP", render: r => h("span", { class: "mono" }, r.ipaddress || "—") },
        { label: "Band", render: r => pill(r.band) },
        { label: "Signal", render: r => {
            const rssi = Number(r.wireless?.rssi0 ?? r.rssi ?? 0);
            if (!rssi) return "—";
            return h("span", { class: "mono" }, `${rssi} dBm`);
          } },
        { label: "Rate", render: r => {
            const k = Number(r.wireless?.rate ?? r.rate ?? 0);
            return k ? `${(k / 1000).toFixed(1)} Mbps` : "—";
          } },
      ],
      rows: clients,
      emptyWhenNoRows: false,
    }),
  });
  if (!clients.length) {
    const body = clientsCard.querySelector(".card-body");
    if (body) body.replaceChildren(
      h("div", { class: "empty" }, icon("wifi"),
        h("div", { class: "empty-title" }, "No clients associated right now"),
        h("div", { class: "empty-text" }, "The association list is empty — devices may be on the guest network or the list hasn't refreshed.")));
  }

  /* radio stats */
  const statLine = (label, s) => {
    const st = ok(s) ? s.wireless?.ssid?.stats : null;
    if (!st) return null;
    return kv([
      [label, `↓ ${fmt.bytes(st.rx?.bytes)} · ↑ ${fmt.bytes(st.tx?.bytes)}`],
    ]);
  };
  const statsCard = card({
    title: "Radio traffic", icon: "activity", subtitle: "Since last boot",
    children: h("div", {}, statLine("2.4 GHz", stats24), statLine("5 GHz", stats5)),
  });

  /* WPS */
  const wpsInfo = ok(wps) ? (wps.wps || {}) : {};
  const wpsCard = card({
    title: "WPS", icon: "key",
    subtitle: "Wi-Fi Protected Setup",
    children: [
      kv([
        ["2.4 GHz", pill(Number(wpsInfo.enable_24) ? "Enabled" : "Disabled")],
        ["5 GHz", pill(Number(wpsInfo.enable_5) ? "Enabled" : "Disabled")],
        ["Methods", `${wpsInfo.methods_enabled_24 || "—"} / ${wpsInfo.methods_enabled_5 || "—"}`],
        ["Session", pill(wpsInfo.sessions_status || "INIT")],
      ]),
      note("PIN-based WPS enrolment is intentionally not offered here — it's a known weak point. Use the push-button on the gateway itself if you need WPS.", "warn"),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn small", type: "button",
          onclick: async (e) => {
            if (!(await confirmDialog({
              title: "Start WPS push-button?",
              text: "The gateway will accept any device pressing WPS within the timeout window.",
              confirmText: "Start",
            }))) return;
            e.currentTarget.disabled = true;
            try {
              await api.post("/api/v1/wireless/wps/pushbutton", {});
              toast("WPS session started — press the WPS button on your device now.", "ok", 6000);
            } catch (err) {
              toast(err.message, "bad", 6000);
            } finally { e.currentTarget.disabled = false; }
          },
        }, "Start push-button session")),
    ],
  });

  view.replaceChildren(
    h("div", { class: "grid cols-2" }, steeringCard, statusCard),
    radioCard({ band: "5", data: r5, onSaved: reload }),
    radioCard({ band: "2.4", data: r24, onSaved: reload }),
    h("div", { class: "grid cols-2" },
      radioCard({ band: "5", data: g5, guest: true, onSaved: reload }),
      radioCard({ band: "2.4", data: g24, guest: true, onSaved: reload })),
    clientsCard,
    h("div", { class: "grid cols-2" }, statsCard, wpsCard),
  );
}