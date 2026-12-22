// App shell: hash router, sidebar, login flow, theme, global bits.

import { api, onUnauthorized, all, ok } from "./api.js";
import { h, icon, ICONS, toast, spinner, pill, confirmDialog, fmt } from "./ui.js";

import { dashboard } from "./pages/dashboard.js";
import { wanPage } from "./pages/wan.js";
import { wifiPage } from "./pages/wifi.js";
import { cellularPage } from "./pages/cellular.js";
import { lanPage } from "./pages/lan.js";
import { dnsPage } from "./pages/dns.js";
import { natPage } from "./pages/nat.js";
import { firewallPage } from "./pages/firewall.js";
import { parentalPage } from "./pages/parental.js";
import { hostsPage } from "./pages/hosts.js";
import { usbPage } from "./pages/usb.js";
import { voicePage } from "./pages/voice.js";
import { diagnosticsPage } from "./pages/diagnostics.js";
import { logsPage } from "./pages/logs.js";
import { meshPage } from "./pages/mesh.js";
import { maintenancePage } from "./pages/maintenance.js";

const PAGES = {
  dashboard:  { title: "Dashboard",        sub: "Overview and live status",        icon: "home",    group: "Overview", fn: dashboard },
  wan:        { title: "WAN / Internet",   sub: "Internet connection details",     icon: "globe",   group: "Overview", fn: wanPage },
  wifi:       { title: "Wi-Fi",            sub: "Radios, SSIDs and clients",       icon: "wifi",    group: "Wireless", fn: wifiPage },
  mesh:       { title: "Mesh",             sub: "Mesh network and extenders",      icon: "mesh",    group: "Wireless", fn: meshPage },
  cellular:   { title: "Cellular",         sub: "Mobile network interface",        icon: "signal",  group: "Wireless", fn: cellularPage },
  lan:        { title: "LAN / DHCP",       sub: "Local network and addresses",     icon: "lan",     group: "Network",  fn: lanPage },
  dns:        { title: "DNS",              sub: "Resolvers and hostnames",         icon: "dns",     group: "Network",  fn: dnsPage },
  hosts:      { title: "Hosts",            sub: "Static name → address mappings",  icon: "devices", group: "Network",  fn: hostsPage },
  nat:        { title: "NAT / Forwarding", sub: "Port forwards, DMZ, UPnP",        icon: "nat",     group: "Network",  fn: natPage },
  firewall:   { title: "Firewall",         sub: "Filters, DoS, ALG",               icon: "shield",  group: "Security", fn: firewallPage },
  parental:   { title: "Parental control", sub: "Profiles and schedules",          icon: "clock",   group: "Security", fn: parentalPage },
  usb:        { title: "USB storage",      sub: "Attached drives and shares",      icon: "usb",     group: "Advanced", fn: usbPage },
  voice:      { title: "Voice / Phone",    sub: "VoIP lines and phones",           icon: "phone",   group: "Advanced", fn: voicePage },
  diagnostics:{ title: "Diagnostics",      sub: "Ping, traceroute, stats, logs",   icon: "pulse",   group: "Advanced", fn: diagnosticsPage },
  logs:       { title: "System log",       sub: "Recorded gateway event history",  icon: "log",     group: "Advanced", fn: logsPage },
  maintenance:{ title: "Maintenance",      sub: "Reboot, backup, firmware, password", icon: "wrench", group: "Advanced", fn: maintenancePage },
};

const ORDER = ["dashboard", "wan", "wifi", "mesh", "cellular", "lan", "dns", "hosts",
               "nat", "firewall", "parental", "usb", "voice", "diagnostics", "logs", "maintenance"];

const $ = (id) => document.getElementById(id);
const view = $("view");

let authed = false;
let rebootWatch = null;
let pollTimer = null;
let renderSeq = 0;

/* ------------------------------------------------------------ theme */
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("ui-theme", t);
  const btn = $("btn-theme");
  btn.innerHTML = t === "dark" ? ICONS.sun : ICONS.moon;
}
applyTheme(localStorage.getItem("ui-theme") ||
  (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
$("btn-theme").addEventListener("click", () =>
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

/* ------------------------------------------------------------ login screen */
function showLogin(message = "") {
  authed = false;
  $("app").hidden = true;
  const ls = $("login-screen");
  ls.hidden = false;
  $("login-error").textContent = message;
  const pw = $("login-pw");
  pw.value = "";
  setTimeout(() => pw.focus(), 50);
}

// password show/hide on the login form
document.querySelector("[data-pwtoggle]").innerHTML = ICONS.eye;
document.querySelector("[data-pwtoggle]").addEventListener("click", function () {
  const inp = $("login-pw");
  const show = inp.type === "password";
  inp.type = show ? "text" : "password";
  this.innerHTML = show ? ICONS.eyeOff : ICONS.eye;
});

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("login-btn");
  btn.disabled = true;
  btn.textContent = "Logging in…";
  $("login-error").textContent = "";
  try {
    await api.post("/api/login", { password: $("login-pw").value });
    $("login-pw").value = "";
    await enterApp();
  } catch (err) {
    $("login-error").textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "Log in";
  }
});

$("btn-logout").addEventListener("click", async () => {
  try { await api.post("/api/logout"); } catch { /* ignore */ }
  stopPolling();
  showLogin();
});

$("btn-menu").addEventListener("click", () => {
  document.body.classList.toggle("sidebar-open");
  $("overlay").hidden = !document.body.classList.contains("sidebar-open");
});
$("overlay").addEventListener("click", () => {
  document.body.classList.remove("sidebar-open");
  $("overlay").hidden = true;
});

onUnauthorized(() => {
  if (authed) {
    stopPolling();
    showLogin("Your session expired — please log in again.");
  }
});

/* ------------------------------------------------------------ sidebar */
function buildNav() {
  const nav = $("nav");
  nav.replaceChildren();
  let group = null, groupEl = null;
  for (const key of ORDER) {
    const p = PAGES[key];
    if (p.group !== group) {
      group = p.group;
      groupEl = h("div", { class: "nav-group" },
        h("div", { class: "nav-group-label" }, group));
      nav.append(groupEl);
    }
    groupEl.append(h("button", {
      class: "nav-item", dataset: { page: key }, type: "button",
      onclick: () => { location.hash = `#/${key}`; },
    }, icon(p.icon), p.title));
  }
}

function markActive(key) {
  for (const el of document.querySelectorAll(".nav-item"))
    el.classList.toggle("active", el.dataset.page === key);
  document.body.classList.remove("sidebar-open");
  $("overlay").hidden = true;
}

/* ------------------------------------------------------------ sidebar status (polls /api/v1/device) */
let deviceCache = null;
async function refreshSideStatus() {
  try {
    const [dev] = await all([() => api.get("/api/v1/device")]);
    if (!ok(dev)) return;
    const d = dev.device || {};
    deviceCache = d;
    $("gw-model").textContent = d.modelname || "Gateway";
    $("gw-sub").textContent = `${d.hardware_version || ""} · ${d.running?.version || ""}`;
    const st = $("side-status");
    const up = Number(d.status) === 1;
    st.className = `side-status ${up ? "ok" : "bad"}`;
    st.replaceChildren(h("span", { class: "dot" }),
      h("span", {}, up ? "Online" : "Offline",
        d.uptime ? h("span", { class: "faint" }, ` · ${fmt.uptime(d.uptime)}`) : null));
    $("side-ip").textContent = d.wan_mac_address || "";
  } catch { /* banner handles it */ }
}

function startPolling() {
  stopPolling();
  refreshSideStatus();
  pollTimer = setInterval(refreshSideStatus, 30000);
}
function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

/* ------------------------------------------------------------ router */
function currentKey() {
  const k = (location.hash.replace(/^#\/?/, "").split("?")[0] || "dashboard").split("/")[0];
  return PAGES[k] ? k : "dashboard";
}

async function route() {
  if (!authed) return;
  const key = currentKey();
  const page = PAGES[key];
  const seq = ++renderSeq;

  markActive(key);
  $("page-title").textContent = page.title;
  $("page-sub").textContent = page.sub;
  $("topbar-actions").replaceChildren();
  // Each navigation gets its own container. If the user leaves before the
  // page finishes loading, that page's late writes land in this container —
  // which is already detached — instead of clobbering the newer page.
  const box = h("div", { class: "page-box" });
  box.replaceChildren(spinner("Loading…"));
  view.replaceChildren(box);
  window.scrollTo(0, 0);

  try {
    const built = await page.fn({
      view: box,
      actions: $("topbar-actions"),
      device: deviceCache,
      reload: () => route(),
    });
    if (seq !== renderSeq) return; // a newer navigation won
    // A page can return its own view element instead of writing to ctx.view.
    if (built instanceof HTMLElement) {
      box.replaceChildren(built);
    }
  } catch (err) {
    if (seq !== renderSeq) return;
    box.replaceChildren(h("div", { class: "card" }, h("div", { class: "card-body" },
      h("p", { class: "field-error" }, err.message || String(err)))));
  }
}

window.addEventListener("hashchange", route);

/* ------------------------------------------------------------ reboot handling */
// After a reboot the gateway drops every session; poll until it's back.
export function watchReboot(onDone) {
  if (rebootWatch) return;
  const banner = $("reboot-banner");
  const text = $("reboot-banner-text");
  const again = $("reboot-banner-login");
  again.hidden = true;
  banner.hidden = false;
  let ticks = 0;
  const started = Date.now();
  rebootWatch = setInterval(async () => {
    ticks++;
    const elapsed = Math.round((Date.now() - started) / 1000);
    text.textContent = `Gateway is rebooting… (${elapsed}s)`;
    if (elapsed > 240) {
      finish(true);
      return;
    }
    try {
      const r = await fetch("/api/session", { credentials: "same-origin" });
      const j = await r.json().catch(() => ({}));
      if (j.authed) { finish(false); return; }
      // proxy forgot our session; try to get back in — password is not stored,
      // so just ask the user to log in again after a while.
      if (elapsed > 30) again.hidden = false;
    } catch { /* modem may be down mid-reboot */ }
  }, 3000);

  function finish(timeout) {
    clearInterval(rebootWatch);
    rebootWatch = null;
    banner.hidden = true;
    if (timeout) {
      toast("Gateway hasn't answered yet — it may still be rebooting.", "warn", 6000);
    }
    onDone();
  }
}
$("reboot-banner-login").addEventListener("click", () => {
  stopPolling();
  showLogin("The gateway rebooted. Please log in again.");
});

/* ------------------------------------------------------------ boot */
async function enterApp() {
  authed = true;
  $("login-screen").hidden = true;
  $("app").hidden = false;
  buildNav();
  startPolling();
  if (!location.hash || location.hash === "#")
    history.replaceState(null, "", "#/dashboard");
  await route();
}

async function boot() {
  try {
    const r = await fetch("/api/session", { credentials: "same-origin" });
    const j = await r.json().catch(() => ({}));
    if (j.authed) await enterApp();
    else showLogin();
  } catch {
    showLogin("Can't reach the UI server.");
  }
}

boot();