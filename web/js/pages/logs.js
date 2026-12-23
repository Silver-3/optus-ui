// System log — durable gateway event history.
//
// The gateway keeps only a small ring buffer of events that is cleared on
// every reboot, so server.py polls it in the background and appends anything
// new to logs/gateway.log (a BOOT separator line marks each reboot, and WAN
// link transitions are recorded as synthetic events). This page renders that
// file. When recording is off it falls back to the gateway's current buffer
// so the page is still useful.

import { api } from "../api.js";
import {
  h, card, pill, spinner, toast, confirmDialog, note, fmt,
  refreshBtn, actionBtn, empty,
} from "../ui.js";

// Lines written by server.py's LogRecorder:
//   ============================ BOOT 132 · 2026-12-22 11:53:11 ============================
//   2026-12-22T15:54:03+1100  warning  WIFI  | <message>
const BOOT_RE = /^=+\s*BOOT\s*(\d*)\s*·\s*([^=]+?)\s*=+$/;
const ENTRY_RE = /^(\S+)\s+(\w+)\s+(\S+)\s+\|\s?(.*)$/;

// Timestamps arrive two ways: gateway event lines carry their real UTC offset
// ("2026-12-23T12:43:11+1100"), while lines server.py writes synthetically use
// the server's own zone (often UTC, "+0000"), and BOOT separators carry the
// gateway's wall clock with no offset ("2026-12-22 11:53:11"). Show everything
// as "12:43 PM 23/12/26" in the viewer's time: offset-carrying stamps are
// converted (so a UTC WATCH line and the gateway's local lines line up), and
// offset-less BOOT stamps are read as wall-clock components as-is.
function fmtLogWhen(s) {
  const str = String(s ?? "");
  const om = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)(Z|[+-]\d{2}):?(\d{2})\b/.exec(str);
  if (om) {
    const d = new Date(`${om[1].replace(" ", "T")}${om[2] === "Z" ? "Z" : `${om[2]}:${om[3]}`}`);
    if (!isNaN(d.getTime())) {
      const hh = d.getHours();
      const mm = String(d.getMinutes()).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      const mo = String(d.getMonth() + 1).padStart(2, "0");
      return `${hh % 12 || 12}:${mm} ${hh < 12 ? "AM" : "PM"} ${dd}/${mo}/${String(d.getFullYear()).slice(2)}`;
    }
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(str);
  if (!m) return str || "—";
  const [, y, mo, d, hh, mm] = m;
  const h24 = Number(hh);
  return `${h24 % 12 || 12}:${mm} ${h24 < 12 ? "AM" : "PM"} ${d}/${mo}/${y.slice(2)}`;
}

function parseLog(text) {
  const boots = [];
  const stray = [];
  let cur = null;
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const bm = line.match(BOOT_RE);
    if (bm) {
      cur = { n: bm[1] ? Number(bm[1]) : null, when: bm[2].trim(), entries: [] };
      boots.push(cur);
      continue;
    }
    const em = line.match(ENTRY_RE);
    const entry = em
      ? { date: em[1], level: em[2], module: em[3], msg: em[4] }
      : { date: "", level: "", module: "", msg: line };
    (cur ? cur.entries : stray).push(entry);
  }
  return { boots, stray };
}

function levelCell(level) {
  const color = ["err", "error"].includes(level) ? "var(--bad)"
    : ["warning", "warn"].includes(level) ? "var(--warn)"
    : "var(--muted)";
  return h("span", { class: "mono", style: `color:${color};font-weight:600` }, level || "—");
}

function entryTable(entries) {
  if (!entries.length) {
    return empty({ title: "No matching events", text: "Nothing recorded for the current filter." });
  }
  return h("div", { class: "table-wrap" }, h("table", { class: "table" },
    h("thead", {}, h("tr", {},
      h("th", {}, "Time"), h("th", {}, "Level"), h("th", {}, "Module"), h("th", {}, "Event"))),
    h("tbody", {}, entries.map((e) => h("tr", {},
      h("td", { class: "mono nowrap", title: e.date || null }, fmtLogWhen(e.date)),
      h("td", {}, levelCell(e.level)),
      h("td", { class: "mono" }, e.module || "—"),
      h("td", {}, e.msg || "—"))))));
}

export async function logsPage(ctx) {
  const { view } = ctx;
  const state = { level: "all", q: "" };
  let rec = null;     // GET /api/logs payload
  let parsed = null;  // { boots, stray } parsed from rec.text
  let live = null;    // fallback: the gateway's current buffer

  async function fetchLive() {
    try {
      const r = await api.get("/api/v1/device/log");
      const list = (r && r.log) || [];
      return list.map((e) => ({
        date: String(e.date || ""), level: String(e.log || "info"),
        module: String(e.module || "?"), msg: String(e.param || ""),
      }));
    } catch {
      return null;
    }
  }

  function passes(e) {
    if (state.level === "warn" &&
        !["err", "error", "warning", "warn"].includes(e.level)) return false;
    if (state.q) {
      const hay = `${e.date} ${fmtLogWhen(e.date)} ${e.module} ${e.msg}`.toLowerCase();
      if (!hay.includes(state.q.toLowerCase())) return false;
    }
    return true;
  }

  function bootCard(b) {
    const shown = b.entries.filter(passes).reverse();   // newest first
    return card({
      title: b.n != null ? `Boot ${b.n}` : "Boot",
      subtitle: `Started ${fmtLogWhen(b.when)} · showing ${shown.length} of ${b.entries.length} events`,
      children: entryTable(shown),
    });
  }

  function emptyCard(title, text) {
    return card({
      title: "Events", icon: "log",
      children: empty({ icon: "log", title, text }),
    });
  }

  const contentBox = h("div", { class: "col" });

  function renderContent() {
    contentBox.replaceChildren();
    if (rec.truncated) {
      contentBox.append(note("The log file is larger than the page limit — showing only the most recent part of it.", "warn"));
    }
    if (!rec.recording && live) {
      contentBox.append(note("Recording is off — set ADMIN_PASSWORD in .env and restart server.py to keep history. Showing the gateway's current buffer, which is cleared on every reboot.", "warn"));
    }
    if (parsed) {
      // events that landed before the first BOOT separator (e.g. right after a clear)
      if (parsed.stray.length) {
        contentBox.append(card({
          title: "Earlier events", icon: "log",
          children: entryTable(parsed.stray.filter(passes).reverse()),
        }));
      }
      for (const b of parsed.boots.slice().reverse()) contentBox.append(bootCard(b));   // newest boot first
      if (!parsed.boots.length && !parsed.stray.length) {
        contentBox.append(emptyCard(
          rec.recording ? "Nothing recorded yet" : "No log available",
          rec.recording
            ? `The recorder polls the gateway every ${rec.interval}s — events will appear here after the first poll.`
            : "Set ADMIN_PASSWORD in .env (or the environment) and restart server.py to start recording the gateway's event log."));
      }
    } else if (live) {
      const shown = live.filter(passes).reverse();
      contentBox.append(card({
        title: "Current gateway buffer", icon: "log",
        subtitle: `Showing ${shown.length} of ${live.length} events · cleared on every reboot`,
        children: entryTable(shown),
      }));
    } else {
      contentBox.append(emptyCard("No log available",
        "The recorded log could not be read and the gateway's buffer is unavailable."));
    }
  }

  async function clearLog() {
    const yes = await confirmDialog({
      title: "Clear the recorded log?",
      text: "This empties logs/gateway.log on the server. Events the gateway has already dropped from its own buffer cannot be recovered.",
      confirmText: "Clear log",
      danger: true,
    });
    if (!yes) return;
    try {
      await api.post("/api/logs/clear");
      toast("Recorded log cleared", "ok");
      load();
    } catch (e) {
      toast(e.message || String(e), "bad");
    }
  }

  async function load() {
    view.replaceChildren(spinner("Loading the recorded log…"));
    try {
      rec = await api.get("/api/logs");
    } catch (e) {
      view.replaceChildren(card({
        title: "System log", icon: "log",
        children: h("p", { class: "field-error" }, e.message || String(e)),
      }));
      return;
    }

    parsed = rec.text.trim() ? parseLog(rec.text) : null;
    const hasRecorded = parsed && (parsed.boots.length || parsed.stray.length);
    live = !rec.recording && !hasRecorded ? await fetchLive() : null;

    // -- meta card + controls (built once per load; filters only re-render content)
    const levelSel = h("select", {
      "aria-label": "Level filter", style: "width:auto",
      onchange: (e) => { state.level = e.target.value; renderContent(); },
    },
      h("option", { value: "all", selected: state.level === "all" }, "All levels"),
      h("option", { value: "warn", selected: state.level === "warn" }, "Warnings & errors"));

    const searchInp = h("input", {
      type: "text", placeholder: "Filter by text or module…", value: state.q,
      "aria-label": "Text filter", style: "width:220px",
      oninput: (e) => { state.q = e.target.value; renderContent(); },
    });

    const recPill = rec.recording
      ? pill(`Recording · every ${rec.interval}s`, "ok")
      : pill("Recording off", "warn");
    const wdPill = rec.watchdog
      ? pill(`Watchdog on · reboots after ${rec.watchdog.threshold}s down`, "ok")
      : null;
    const lastPoll = rec.last_poll
      ? fmt.ago(new Date(rec.last_poll * 1000).toISOString())
      : "never";

    const meta = card({
      title: "Recorded history", icon: "log",
      subtitle: `${rec.path} · ${fmt.bytes(rec.size)} · last poll ${lastPoll}`,
      actions: [levelSel, searchInp, refreshBtn(load),
                actionBtn("Clear", clearLog, { cls: "danger", ic: "trash" })],
      children: h("div", { class: "col" },
        h("div", { class: "row wrap" }, recPill, wdPill,
          h("span", { class: "muted small" },
            rec.recording
              ? `Recorder status: ${rec.status}`
              : "server.py was started without a modem password (or with --log-poll 0).")),
        rec.watchdog
          ? h("span", { class: "muted small" },
              `Watchdog: ${rec.watchdog.status} · pings ${rec.watchdog.targets.join(", ")} every ${rec.watchdog.interval}s`)
          : null),
    });

    renderContent();
    view.replaceChildren(meta, contentBox);
  }

  await load();
}
