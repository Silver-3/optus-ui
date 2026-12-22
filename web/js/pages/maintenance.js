// Maintenance — firmware info, time/NTP, reboot, factory reset, backup/restore, LED.
//
// Route notes (from docs/api.md):
//   reboot          POST /api/v1/device/reboot            [✓ confirmed working]
//   factory reset   POST /api/v1/device/factory           [js, destructive]
//   backup          POST /api/v1/BackupManagement/backup, then GET …/backupFileURL (⚠ 500 here)
//   restore         POST /api/v1/BackupManagement/restore (multipart, destructive)
//   firmware        POST /cgi-bin/upload_firmware.cgi     (multipart — left to the stock UI)
//   NTP             GET/POST /api/v1/ntp
//   LED brightness  PUT  /api/v1/optus/led/config         (GET→405)

import { api } from "../api.js";
import {
  h, icon, card, kv, pill, spinner, toast, note, formCard, confirmDialog,
} from "../ui.js";
import { watchReboot } from "../app.js";

export async function maintenancePage(ctx) {
  const { view } = ctx;
  view.replaceChildren(spinner("Checking the gateway…"));

  const [dev, delays, timeout, ntp, led] = await Promise.all([
    api.get("/api/v1/device").catch(() => null),
    api.get("/api/v1/device/delays").catch(() => null),
    api.get("/api/v1/session-timeout").catch(() => null),
    api.get("/api/v1/ntp").catch(() => null),
    api.get("/api/v1/optus/led").catch(() => null),
  ]);

  const d = dev?.device || {};
  const rebootDelay = delays?.reboot_delay ?? 60;
  const resetDelay = delays?.reset_delay ?? 90;
  const sessTimeout = timeout?.timeout ?? 600;
  const ntpInfo = ntp?.ntp || {};
  const ledInfo = led?.led || {};

  /* ---- firmware (informational; upload left to the stock UI) ---- */
  const fwCard = card({
    title: "Firmware", icon: "upload",
    subtitle: `Running ${d.running?.version || d.main?.version || "?"}`,
    children: [
      kv([
        ["Model", d.modelname || "—"],
        ["Hardware", d.hardware_version || "—"],
        ["Firmware", h("span", { class: "mono" }, d.running?.version || "—")],
        ["Boots", String(d.numberofboots ?? "—")],
        ["Uptime", String(d.uptime ?? "—")],
        ["Temperature", d.temperature?.current != null ? `${d.temperature.current}°C` : "—"],
      ]),
      note("Firmware updates aren't offered here. Use the stock gateway page (Maintenance → Firmware) — a wrong image can brick the modem, and the upload is a raw multipart POST to the firmware's CGI endpoint.", "warn"),
    ],
  });

  /* ---- time / NTP ---- */
  const timeCard = card({
    title: "Time & date", icon: "clock",
    subtitle: ntpInfo.now ? `Gateway clock: ${ntpInfo.now}` : undefined,
    children: [
      h("div", { class: "card-body", style: "padding:0 0 4px" }, kv([
        ["NTP status", pill(ntpInfo.status || "—")],
        ["Time zone", ntpInfo.time_zone ? `${ntpInfo.time_zone}${ntpInfo.time_zone_name ? ` (${ntpInfo.time_zone_name})` : ""}` : "—"],
      ])),
      formCard({
        fields: [
          { name: "enable", label: "NTP sync", type: "toggle", value: String(ntpInfo.enable) === "true" || ntpInfo.enable === true, span: 2 },
          { name: "server1", label: "Primary NTP server", type: "text", value: ntpInfo.server1 || "", span: 2 },
          { name: "server2", label: "Secondary NTP server", type: "text", value: ntpInfo.server2 || "", span: 2 },
        ],
        submitText: "Save time settings",
        onSubmit: async (v) => {
          await api.post("/api/v1/ntp", {
            enable: String(!!v.enable), server1: v.server1, server2: v.server2,
          });
          toast("Time settings saved.");
          ctx.reload();
        },
      }).el,
      note("The time zone is shown above but isn't editable here — its write format isn't documented on this firmware. Change it from the stock UI if needed.", ""),
    ],
  });

  /* ---- reboot ---- */
  const rebootCard = card({
    title: "Reboot", icon: "power",
    subtitle: `The gateway takes about ${rebootDelay}s to come back`,
    children: [
      kv([["Reboot delay", `${rebootDelay}s`], ["Session idle timeout", `${sessTimeout}s`]]),
      note("Rebooting drops every connection — including this UI. The page will watch for the gateway to come back and ask you to log in again.", ""),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn danger", type: "button",
          onclick: async (e) => {
            if (!(await confirmDialog({
              title: "Reboot the gateway?",
              text: "All devices will lose connectivity for about a minute. Make sure no important transfers are running.",
              confirmText: "Reboot now", danger: true,
            }))) return;
            e.currentTarget.disabled = true;
            try {
              await api.post("/api/v1/device/reboot", {});
              toast("Rebooting…", "ok", 5000);
              watchReboot(() => ctx.reload());
            } catch (err) {
              toast(err.message, "bad");
              e.currentTarget.disabled = false;
            }
          },
        }, icon("power"), "Reboot gateway…")),
    ],
  });

  /* ---- factory reset ---- */
  const resetCard = card({
    title: "Factory reset", icon: "trash",
    subtitle: `Wipe all settings back to defaults (≈${resetDelay}s)`,
    children: [
      note("This erases Wi-Fi names/passwords, port forwards, firewall rules and every other setting. You'll need the printed default credentials to log in afterwards.", "bad"),
      h("div", { class: "form-actions" },
        h("button", {
          class: "btn danger", type: "button",
          onclick: async (e) => {
            if (!(await confirmDialog({
              title: "FACTORY RESET",
              text: "Every setting on this gateway will be erased. This cannot be undone.",
              requireText: "FACTORY RESET", confirmText: "Erase everything", danger: true,
            }))) return;
            e.currentTarget.disabled = true;
            try {
              await api.post("/api/v1/device/factory", {});
              toast("Factory reset started — the gateway is wiping itself…", "bad", 8000);
              watchReboot(() => ctx.reload());
            } catch (err) {
              toast(err.message, "bad");
              e.currentTarget.disabled = false;
            }
          },
        }, icon("trash"), "Factory reset…")),
    ],
  });

  /* ---- backup & restore ---- */
  const backupCard = card({
    title: "Backup & restore", icon: "download",
    subtitle: "Save or reload the gateway configuration",
    children: [
      h("div", { class: "row", style: "gap:10px;flex-wrap:wrap" },
        h("button", {
          class: "btn", type: "button",
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              await api.post("/api/v1/BackupManagement/backup", {});
              const u = await api.get("/api/v1/BackupManagement/backupFileURL");
              const url = u?.backupFileURL || u?.url || (typeof u === "string" ? u : null);
              if (!url) throw new Error("The gateway didn't return a backup file URL (this route returns 500 on some units).");
              const res = await fetch(url, { headers: { "X-UI": "1" } });
              if (!res.ok) throw new Error(`HTTP ${res.status} fetching the backup`);
              const blob = await res.blob();
              const a = h("a", { href: URL.createObjectURL(blob), download: `gateway-backup-${Date.now()}.bin` });
              document.body.append(a); a.click(); a.remove();
              toast("Backup downloaded.", "ok");
            } catch (err) {
              toast(`Backup: ${err.message}`, "warn", 6000);
            } finally { e.currentTarget.disabled = false; }
          },
        }, icon("download"), "Download backup"),
        h("label", { class: "btn" },
          icon("upload"), "Restore from file…",
          h("input", {
            type: "file", accept: ".bin,.cfg,.conf,.rom", style: "display:none",
            onchange: async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (!(await confirmDialog({
                title: "Restore configuration?",
                text: `Uploading "${file.name}" will overwrite the current configuration and the gateway will reboot.`,
                confirmText: "Upload & reboot", danger: true,
              }))) { e.target.value = ""; return; }
              try {
                await api.upload("/api/v1/BackupManagement/restore", file);
                toast("Configuration restored — the gateway is rebooting.", "ok", 6000);
                watchReboot(() => ctx.reload());
              } catch (err) { toast(`Restore failed: ${err.message}`, "bad"); }
              e.target.value = "";
            },
          })),
      ),
      note("These routes were never probed on this unit (restore is destructive). If they misbehave, use the stock gateway page.", ""),
    ],
  });

  /* ---- LED brightness ---- */
  const levels = String(ledInfo.brightness_possible || "")
    .split(",").map(s => s.trim()).filter(s => s && s !== "POWER_ONLY");
  const ledCard = card({
    title: "LED brightness", icon: "sun",
    subtitle: ledInfo.brightness != null ? `Currently ${ledInfo.brightness}%` : "Dim or brighten the status lights",
    children: levels.length ? formCard({
      fields: [
        { name: "brightness", label: "Brightness", type: "select", span: 2,
          value: String(ledInfo.brightness ?? levels[levels.length - 1]),
          options: levels.map(l => ({ value: l, label: `${l}%` })),
          hint: "Only the levels this gateway reports as possible are listed" },
      ],
      submitText: "Apply",
      onSubmit: async (v) => {
        await api.put("/api/v1/optus/led/config", { brightness: Number(v.brightness) });
        toast("LED brightness updated.");
        ctx.reload();
      },
    }).el : h("p", { class: "muted small", style: "margin:0" }, "This gateway doesn't report any adjustable LED levels."),
  });

  view.replaceChildren(
    h("div", { class: "grid cols-2" }, fwCard, timeCard),
    h("div", { class: "grid cols-2" }, rebootCard, resetCard),
    h("div", { class: "grid cols-2" }, backupCard, ledCard),
  );
}