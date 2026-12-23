// UI component library — small hyperscript + cards, tables, forms, modals.

/* ------------------------------------------------------------ hyperscript */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k === "text") el.textContent = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list" && typeof v !== "object") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(9).filter(c => c != null && c !== false));
  return el;
}

/* ------------------------------------------------------------ icons */
const S = (paths, extra = "") =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${paths}</svg>`;

export const ICONS = {
  home: S('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/>'),
  globe: S('<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z"/>'),
  wifi: S('<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><path d="M12 20h.01"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/>'),
  signal: S('<path d="M2 20h.01"/><path d="M7 20v-4"/><path d="M12 20v-8"/><path d="M17 20V8"/><path d="M22 4v16"/>'),
  lan: S('<rect x="3" y="11" width="18" height="8" rx="2"/><path d="M7 15h.01M11 15h.01"/><path d="M12 7v4"/><path d="M7 7h10"/>'),
  dns: S('<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>'),
  nat: S('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/><path d="m13 8 4 4-4 4"/>'),
  shield: S('<path d="M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10z"/>'),
  lock: S('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  devices: S('<rect x="2" y="4" width="13" height="9" rx="1.5"/><path d="M6 17h5"/><rect x="17" y="9" width="5" height="11" rx="1.5"/>'),
  usb: S('<circle cx="12" cy="21" r="1.6"/><path d="M12 19.4V9"/><path d="m9 12 3-3 3 3"/><rect x="10.4" y="3" width="3.2" height="3.2" rx=".6"/><path d="M12 6V4"/>'),
  phone: S('<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>'),
  mesh: S('<circle cx="5" cy="6" r="2.2"/><circle cx="19" cy="6" r="2.2"/><circle cx="12" cy="18" r="2.2"/><path d="M7 7.2 10.6 16M17 7.2 13.4 16M7.2 6h9.6"/>'),
  pulse: S('<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>'),
  log: S('<rect x="4.5" y="3" width="15" height="18" rx="2"/><path d="M8.5 7.5h7M8.5 11.5h7M8.5 15.5h4"/>'),
  wrench: S('<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'),
  sun: S('<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>'),
  moon: S('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'),
  menu: S('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  x: S('<path d="M18 6 6 18M6 6l12 12"/>'),
  refresh: S('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>'),
  power: S('<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>'),
  trash: S('<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6M14 11v6"/>'),
  edit: S('<path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>'),
  plus: S('<path d="M12 5v14M5 12h14"/>'),
  check: S('<path d="M20 6 9 17l-5-5"/>'),
  alert: S('<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>'),
  info: S('<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>'),
  eye: S('<path d="M1 12s4-7.5 11-7.5S23 12 23 12s-4 7.5-11 7.5S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: S('<path d="M17.94 17.94A10.97 10.97 0 0 1 12 19.5c-7 0-11-7.5-11-7.5a20.5 20.5 0 0 1 5.06-6.06M9.9 4.24A9.8 9.8 0 0 1 12 4.5c7 0 11 7.5 11 7.5a20.6 20.6 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="M1 1l22 22"/>'),
  upload: S('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 8 5-5 5 5"/><path d="M12 3v12"/>'),
  download: S('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>'),
  clock: S('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>'),
  cpu: S('<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>'),
  key: S('<circle cx="8" cy="15" r="4.5"/><path d="m11.5 11.5 8-8"/><path d="m17 5 2.5 2.5M14.5 7.5 17 10"/>'),
  user: S('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>'),
  calendar: S('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>'),
  filter: S('<path d="M4 5h16l-6.5 8v5.5L10 21v-8L4 5z"/>'),
  ban: S('<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6 18.4 18.4"/>'),
  link: S('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  search: S('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>'),
  activity: S('<path d="M18 20V10M12 20V4M6 20v-6"/>'),
  route: S('<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h8a4 4 0 0 0 0-8H8a4 4 0 0 1 0-8h8"/>'),
  chevronDown: S('<path d="m6 9 6 6 6-6"/>'),
  external: S('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/>'),
  server: S('<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>'),
  radio: S('<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49M7.76 16.24a6 6 0 0 1 0-8.49"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 19.07a10 10 0 0 1 0-14.14"/>'),
};

export function icon(name, cls = "") {
  return h("span", { class: `icon ${cls}`, html: ICONS[name] || ICONS.info, aria: "hidden" });
}

/* ------------------------------------------------------------ formatting */
export const fmt = {
  bytes(n) {
    n = Number(n);
    if (!isFinite(n) || n <= 0) return "0 B";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
  },
  uptime(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600),
          m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (d) return `${d}d ${h}h ${m}m`;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m ${s}s`;
    return `${s}s`;
  },
  num(n) { return Number(n || 0).toLocaleString(); },
  ago(iso) {
    if (!iso) return "—";
    const t = Date.parse(iso);
    if (isNaN(t)) return String(iso);
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 90) return "just now";
    if (s < 5400) return `${Math.round(s / 60)}m ago`;
    if (s < 172800) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  },
  rate(mbps) {
    const n = Number(mbps);
    if (!isFinite(n) || n <= 0) return "0 Mbps";
    return n >= 1000 ? `${(n / 1000).toFixed(1)} Gbps` : `${Math.round(n)} Mbps`;
  },
};

// Map a modem status string to a pill tone.
export function toneFor(s) {
  const v = String(s ?? "").toLowerCase();
  if (["up", "active", "enabled", "online", "connected", "true", "ok", "synchronized", "s", "green", "registered", "home", "valid", "inserted", "1"].includes(v)) return "ok";
  if (["down", "disabled", "offline", "disconnected", "false", "error", "failed", "off", "red", "0", "blocked", "denied"].includes(v)) return "bad";
  if (["dormant", "idle", "standby", "pending", "warning", "unknown", "init", "none", ""].includes(v)) return "warn";
  return "muted";
}
export function pill(text, tone) {
  tone = tone || toneFor(text);
  return h("span", { class: `pill ${tone}` },
    tone === "ok" || tone === "bad" ? h("span", { class: "dot" }) : null,
    String(text ?? "—"));
}
export function statusPill(s) { return pill(String(s ?? "—").toUpperCase()); }

/* Device name for a host-list row, in priority order:
     1. a Pi-hole local DNS record for the IP (names?.byIp) — the names users
        deliberately assign to IPs, so they win over anything automatic
     2. the gateway's own friendlyHostname / hostname
     3. a Pi-hole client name for the MAC (names?.byMac) — fallback when the
        gateway never learned one (e.g. Pi-hole's DHCP serves the device)
   `names` is the optional { byIp, byMac } lookup from pihole.js deviceMaps().
   This firmware fills `hostname` with the MAC itself when there is no
   friendly name, so any name equal to the MAC is skipped to avoid showing
   it twice. */
export function deviceName(r, names = null) {
  const macLc = String(r?.macaddress || "").trim().toLowerCase();
  const clean = s => String(s ?? "").trim();
  return [
      names?.byIp?.get(clean(r?.ipaddress).toLowerCase()),
      r?.friendlyHostname,
      r?.hostname,
      names?.byMac?.get(macLc),
    ]
    .map(clean)
    .find(s => s && s.toLowerCase() !== macLc) || "";
}

/* Device name cell for host lists: friendly hostname as the main line, MAC
   underneath (see deviceName for where the name comes from). */
export function deviceCell(r, names = null) {
  const mac = String(r?.macaddress || "");
  return h("div", {},
    h("div", { class: "cell-main" }, deviceName(r, names) || "Unknown device"),
    mac ? h("div", { class: "cell-sub mono" }, mac) : null);
}

/* ------------------------------------------------------------ cards */
export function card({ title, subtitle, icon: ic, actions, children, bodyClass = "", flush = false }) {
  const head = (title || actions)
    ? h("div", { class: "card-head" },
        ic ? icon(ic) : null,
        h("div", {},
          h("h2", {}, title || ""),
          subtitle ? h("div", { class: "sub" }, subtitle) : null),
        actions ? h("div", { class: "actions" }, actions) : null)
    : null;
  const body = h("div", { class: `card-body ${bodyClass} ${flush ? "flush" : ""}` }, children);
  return h("section", { class: "card" }, head, (title || actions) ? body : children);
}

export function statCard({ label, value, sub, icon: ic = "info", tone = "" }) {
  return h("div", { class: "stat" },
    h("div", { class: `stat-icon ${tone}` }, icon(ic)),
    h("div", { class: "stat-main" },
      h("div", { class: "stat-label" }, label),
      h("div", { class: "stat-value" }, value),
      sub ? h("div", { class: "stat-sub" }, sub) : null));
}

export function kv(pairs) {
  return h("dl", { class: "kv" },
    pairs.filter(p => p).flatMap(([k, v]) => [
      h("dt", {}, k),
      h("dd", {}, v == null || v === "" ? h("span", { class: "faint" }, "—") : v),
    ]));
}

/* ------------------------------------------------------------ table */
export function table({ columns, rows, rowClass, emptyWhenNoRows = true }) {
  if (!rows.length) {
    return emptyWhenNoRows
      ? empty({ title: "Nothing here", text: "No entries to show." })
      : h("div");
  }
  const thead = h("thead", {}, h("tr", {},
    columns.map(c => h("th", { class: c.align === "right" ? "num" : "", style: c.width ? `width:${c.width}` : null }, c.label))));
  const tbody = h("tbody", {},
    rows.map((r, i) => h("tr", { class: rowClass ? rowClass(r, i) : "" },
      columns.map(c => h("td", { class: c.align === "right" ? "num" : (c.cls || "") },
        typeof c.render === "function" ? c.render(r, i) : (r[c.key] ?? "—"))))));
  return h("div", { class: "table-wrap" }, h("table", { class: "table" }, thead, tbody));
}

export function empty({ icon: ic = "search", title = "Nothing here", text, action }) {
  return h("div", { class: "empty" },
    icon(ic),
    h("div", { class: "empty-title" }, title),
    text ? h("div", { class: "empty-text" }, text) : null,
    action || null);
}

export function spinner(text) {
  return h("div", { class: "loading" }, h("span", { class: "spinner" }), text ? h("span", {}, text) : null);
}

export function note(text, tone = "") {
  return h("div", { class: `note ${tone}` }, icon(tone === "bad" ? "alert" : tone === "warn" ? "alert" : "info"), h("span", {}, text));
}

/* ------------------------------------------------------------ toast */
export function toast(msg, tone = "ok", ms = 3200) {
  const root = document.getElementById("toasts");
  const t = h("div", { class: `toast ${tone}` },
    icon(tone === "bad" ? "alert" : tone === "warn" ? "alert" : "check"),
    h("span", {}, msg));
  root.append(t);
  setTimeout(() => { t.style.opacity = "0"; t.style.transition = "opacity .25s"; setTimeout(() => t.remove(), 260); }, ms);
}

/* ------------------------------------------------------------ modal */
export function modal({ title, children, actions = [], wide = false, onClose }) {
  const root = document.getElementById("modal-root");
  const back = h("div", { class: "modal-backdrop" });
  const close = () => { back.remove(); document.removeEventListener("keydown", onKey); onClose?.(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const box = h("div", { class: `modal ${wide ? "wide" : ""}`, role: "dialog", "aria-modal": "true" },
    h("div", { class: "modal-head" },
      h("h3", {}, title),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Close", html: ICONS.x, onclick: close })),
    h("div", { class: "modal-body" }, children),
    actions.length ? h("div", { class: "modal-foot" }, actions) : null);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  back.append(box);
  root.append(back);
  document.addEventListener("keydown", onKey);
  const first = box.querySelector("input, select, textarea, button");
  if (first) setTimeout(() => first.focus(), 30);
  return { el: box, close };
}

// Confirm dialog. If requireText is given, the user must type it to proceed.
export function confirmDialog({ title, text, confirmText = "Confirm", danger = false, requireText = null, body }) {
  return new Promise((resolve) => {
    let input = null;
    // NB: resolve *before* m.close() — the modal's onClose hook settles the
    // promise with false for dismissed dialogs, so closing first would make
    // this resolve(true) a no-op and every confirmation would silently act
    // as "Cancel" (the port-forward-delete-does-nothing bug).
    const okBtn = h("button", {
      class: `btn ${danger ? "danger" : "primary"}`, type: "button",
      disabled: !!requireText,
      onclick: () => { resolve(true); m.close(); },
    }, confirmText);
    const cancelBtn = h("button", { class: "btn", type: "button", onclick: () => { m.close(); resolve(false); } }, "Cancel");
    const children = [
      ...(text ? [h("p", { class: "muted" }, text)] : []),
      ...(body || []),
    ];
    if (requireText) {
      input = h("input", {
        type: "text", placeholder: requireText, autocomplete: "off",
        oninput: () => { okBtn.disabled = input.value.trim() !== requireText; },
      });
      children.push(h("label", { class: "field" },
        h("span", { class: "field-label" }, `Type “${requireText}” to confirm`), input));
    }
    const m = modal({ title, children, actions: [cancelBtn, okBtn], onClose: () => resolve(false) });
  });
}

/* ------------------------------------------------------------ switch */
export function switchEl(checked, onchange, disabled = false) {
  const input = h("input", { type: "checkbox", checked: !!checked, disabled, onchange: (e) => onchange(e.target.checked, e.target) });
  return h("label", { class: "switch" }, input, h("span", { class: "track" }));
}

/* ------------------------------------------------------------ form builder */
// fields: [{name, label, type, value, options, placeholder, hint, required,
//           min, max, step, span: 2, showIf: (values)=>bool, readonly}]
// types: text password number select toggle textarea static ip ports time
export function formCard({ title, icon: ic, subtitle, fields, submitText = "Save", onSubmit, extraChildren = [], onCancel }) {
  const els = new Map();   // name -> input element
  const grid = h("div", { class: "form-grid" });
  const errorBox = h("p", { class: "field-error", hidden: true });
  const submitBtn = h("button", { class: "btn primary", type: "submit" }, submitText);

  function values() {
    const out = {};
    for (const f of fields) {
      const el = els.get(f.name);
      if (!el) continue;
      if (f.type === "toggle") out[f.name] = el.checked;
      else if (f.type === "number") out[f.name] = el.value === "" ? "" : Number(el.value);
      else out[f.name] = el.value;
      // hide fields whose condition is false (and don't leak their values)
      if (f.showIf && !f.showIf(out)) delete out[f.name];
    }
    return out;
  }
  const fieldByName = (n) => fields.find(f => f.name === n);

  // current value for a field: prefer the live value (so re-renders don't wipe
  // what the user typed), fall back to the field's initial definition value.
  const cur = (f, vals) => (vals && f.name in vals) ? vals[f.name] : f.value;

  function makeField(f, vals) {
    if (f.type === "static") {
      return h("div", { class: `field ${f.span === 2 ? "span2" : ""}` },
        h("span", { class: "field-label" }, f.label),
        h("div", {}, f.value == null ? h("span", { class: "faint" }, "—") : f.value));
    }
    let control;
    const common = {
      name: f.name, id: `f-${f.name}`,
      placeholder: f.placeholder || "",
      disabled: !!f.readonly,
    };
    switch (f.type) {
      case "password": {
        const input = h("input", { ...common, type: "password", value: cur(f, vals) ?? "", required: f.required, autocomplete: "off" });
        const toggle = h("button", {
          class: "pw-toggle", type: "button", "aria-label": "Show password", html: ICONS.eye,
          onclick: () => {
            const show = input.type === "password";
            input.type = show ? "text" : "password";
            toggle.innerHTML = show ? ICONS.eyeOff : ICONS.eye;
          },
        });
        control = h("span", { class: "pw-wrap" }, input, toggle);
        els.set(f.name, input);
        break;
      }
      case "number":
        control = h("input", { ...common, type: "number", value: cur(f, vals) ?? "", min: f.min, max: f.max, step: f.step ?? 1, required: f.required });
        els.set(f.name, control);
        break;
      case "select": {
        const cv = cur(f, vals);
        const opts = (f.options || []).map(o => {
          const val = typeof o === "object" ? o.value : o;
          const lab = typeof o === "object" ? o.label : o;
          return h("option", { value: val, selected: String(val) === String(cv ?? "") }, lab);
        });
        control = h("select", common, ...opts);
        els.set(f.name, control);
        break;
      }
      case "toggle": {
        const input = h("input", { type: "checkbox", checked: !!cur(f, vals), name: f.name, id: `f-${f.name}` });
        input.addEventListener("change", render);
        control = h("span", {}, h("label", { class: "switch" }, input, h("span", { class: "track" })));
        els.set(f.name, input);
        break;
      }
      case "textarea":
        control = h("textarea", { ...common, rows: f.rows || 3 }, cur(f, vals) ?? "");
        els.set(f.name, control);
        break;
      default: { // text / ip / ports / time
        control = h("input", {
          ...common, type: "text", value: cur(f, vals) ?? "", required: f.required,
          inputmode: f.type === "ip" || f.type === "ports" ? "numeric" : null,
          pattern: f.pattern || null, maxlength: f.maxlength || null,
        });
        els.set(f.name, control);
      }
    }
    const inner = f.type === "toggle"
      ? h("div", { class: "switch-field", style: "border:0;padding:0" },
          h("div", {},
            h("div", { class: "switch-label" }, f.label),
            f.hint ? h("div", { class: "switch-hint" }, f.hint) : null),
          control)
      : h("label", { class: "field" },
          h("span", { class: "field-label" }, f.label + (f.required ? " *" : "")),
          control,
          f.hint ? h("span", { class: "field-hint" }, f.hint) : null);
    // re-render on change so showIf conditions react to selects/inputs too
    if (f.type !== "toggle" && control.addEventListener) {
      control.addEventListener("change", render);
    }
    return h("div", { class: `field-slot ${f.span === 2 ? "span2" : ""}` }, inner);
  }

  function render() {
    const vals = values();
    grid.replaceChildren();
    for (const f of fields) {
      if (f.showIf && !f.showIf(vals)) continue;
      grid.append(makeField(f, vals));
    }
  }

  function validate(v) {
    for (const f of fields) {
      if (f.showIf && !f.showIf(v)) continue;
      const val = v[f.name];
      if (f.required && (val === "" || val == null)) return `${f.label} is required`;
      if (f.type === "number" && val !== "" && f.min != null && val < f.min) return `${f.label} must be ≥ ${f.min}`;
      if (f.type === "number" && val !== "" && f.max != null && val > f.max) return `${f.label} must be ≤ ${f.max}`;
      if (f.type === "ip" && val && !/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(val.trim()))
        return `${f.label} must be a valid IPv4 address`;
      if (f.type === "ports" && val) {
        const m = String(val).trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
        if (!m) return `${f.label} must be a port or a range like 47998-48000`;
        const a = Number(m[1]), b = m[2] ? Number(m[2]) : 0;
        if (a < 1 || a > 65535) return `${f.label}: port out of range (1-65535)`;
        if (m[2] && (b < a || b > 65535)) return `${f.label}: bad port range`;
      }
    }
    return null;
  }

  render();

  const form = h("form", {
    class: "card-form",
    onsubmit: async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      const v = values();
      const err = validate(v);
      if (err) { errorBox.textContent = err; errorBox.hidden = false; return; }
      submitBtn.disabled = true;
      try {
        await onSubmit(v);
      } catch (e2) {
        errorBox.textContent = e2.message || String(e2);
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    },
  }, grid, errorBox,
     h("div", { class: "form-actions" },
       submitBtn,
       onCancel ? h("button", { class: "btn", type: "button", onclick: onCancel }, "Cancel") : null,
       ...extraChildren));

  return { el: form, values, render };
}

/* ------------------------------------------------------------ misc helpers */
export function refreshBtn(onclick) {
  return h("button", { class: "btn small", type: "button", onclick, title: "Refresh" }, icon("refresh"), "Refresh");
}

export function actionBtn(label, onclick, { cls = "", ic = null, title } = {}) {
  return h("button", { class: `btn small ${cls}`, type: "button", onclick, title: title || label },
    ic ? icon(ic) : null, label);
}

export function meter(fraction, tone) {
  const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
  return h("div", { class: `meter ${tone || ""}` }, h("span", { style: `width:${pct}%` }));
}

// Signal strength (dBm, negative) -> 0..1 fraction + tone.
export function rssiFraction(rssi) {
  const r = Number(rssi);
  if (!isFinite(r) || r >= 0) return 0;
  return Math.max(0, Math.min(1, (r + 100) / 55)); // -100..-45 dBm
}
export function rssiTone(f) { return f > 0.6 ? "ok" : f > 0.3 ? "warn" : "bad"; }