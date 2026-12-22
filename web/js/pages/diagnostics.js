// Diagnostics — ping / traceroute / nslookup run from the gateway itself.
//
// Contract verified live against the firmware (and found in the stock UI's
// JS bundle): each tool is a two-step PUT. The *_config route takes the run
// parameters (host, tool-specific fields, interface), then the state route
// is PUT with {requested: true} to start the run. Both reject GET and POST
// with 405 — they are write-only. Afterwards we poll the state route until
// diagnosticsState leaves the in-flight values.

import { api } from "../api.js";
import { h, icon, card, spinner, toast, formCard } from "../ui.js";

// diagnosticsState values that mean "not finished yet". Everything else
// (COMPLETE, ERROR_*, CANCELED, …) is terminal.
const PENDING_STATES = new Set(["", "NONE", "REQUESTED", "INIT", "RUNNING"]);

// The gateway validates this as an uppercase enum ("WAN"/"LAN"); the stock
// UI always sends WAN.
const INTERFACE = "WAN";

const TOOLS = [
  {
    key: "ping", label: "Ping", icon: "pulse",
    desc: "Check reachability and round-trip time from the gateway.",
    field: { name: "host", label: "Host", type: "text", value: "google.com", required: true, placeholder: "Hostname or IP" },
    extra: { name: "numberOfRepetitions", label: "Count", type: "number", value: 4, min: 1, max: 20 },
    summary: (r) => r ? [
      ["State", r.diagnosticsState],
      ["Success / failure", `${r.successCount ?? 0} / ${r.failureCount ?? 0}`],
      ["Response (min/avg/max)", `${r.minimumResponseTime ?? "?"} / ${r.averageResponseTime ?? "?"} / ${r.maximumResponseTime ?? "?"} ms`],
    ] : null,
  },
  {
    key: "nslookup", label: "DNS lookup", icon: "search",
    desc: "Resolve a hostname using the gateway's DNS settings.",
    field: { name: "host", label: "Hostname", type: "text", value: "google.com", required: true },
    extra: null,
    summary: null,
  },
  {
    key: "traceroute", label: "Traceroute", icon: "route",
    desc: "Show the path packets take to a destination.",
    field: { name: "host", label: "Destination", type: "text", value: "google.com", required: true },
    extra: { name: "maxHopCount", label: "Max hops", type: "number", value: 10, min: 1, max: 30 },
    summary: null,
  },
];

function resultView(tool, res) {
  const wrap = h("div", {});
  const sum = tool.summary ? tool.summary(res) : null;
  if (sum) {
    wrap.append(h("dl", { class: "kv" }, sum.flatMap(([k, v]) => [
      h("dt", {}, k), h("dd", {}, v == null ? "—" : String(v)),
    ])));
  }
  const list = res?.results_list || res?.routeHops || null;
  if (Array.isArray(list) && list.length) {
    wrap.append(h("pre", { class: "diag-out" }, list.map(JSON.stringify).join("\n")));
  } else {
    wrap.append(h("pre", { class: "diag-out" }, JSON.stringify(res, null, 2)));
  }
  return wrap;
}

export async function diagnosticsPage(ctx) {
  const { view } = ctx;

  const panels = TOOLS.map((t) => {
    const outBox = h("div", { class: "diag-results" },
      h("p", { class: "muted small", style: "margin:0 20px 18px" }, "Run the tool to see output here."));

    const run = async (v) => {
      outBox.replaceChildren(h("div", { style: "padding:0 20px 18px" }, spinner("Running…")));
      try {
        // 1. set the run configuration (write-only route — PUT, not POST)
        const body = { [t.field.name]: v[t.field.name], interface: INTERFACE };
        if (t.extra) body[t.extra.name] = Number(v[t.extra.name]) || t.extra.value;
        await api.put(`/api/v1/internet_utilities/${t.key}_config`, body);

        // 2. kick off the run
        await api.put(`/api/v1/internet_utilities/${t.key}`, { requested: true });

        // 3. poll the state endpoint until it reaches a terminal state
        //    (a traceroute with many hops can take a while — allow ~60s)
        let last = null;
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 1500));
          try { last = await api.get(`/api/v1/internet_utilities/${t.key}`); } catch { /* retry */ }
          const st = String(last?.diagnosticsState || "").toUpperCase();
          if (!PENDING_STATES.has(st)) break;
        }
        if (!last) throw new Error("No response from the gateway while polling.");
        outBox.replaceChildren(resultView(t, last));
        const st = String(last.diagnosticsState || "").toUpperCase();
        if (PENDING_STATES.has(st)) {
          toast(`${t.label} is still running on the gateway — results not final yet.`, "bad", 5000);
        } else if (st.startsWith("ERROR") || st.startsWith("CANCELED")) {
          toast(`${t.label}: ${st.toLowerCase().split("_").join(" ")}.`, "bad", 5000);
        } else {
          toast(`${t.label} finished.`, "ok");
        }
      } catch (err) {
        outBox.replaceChildren(h("pre", { class: "diag-out" }, `Error: ${err.message}`));
        toast(`${t.label} failed: ${err.message}`, "bad", 5000);
      }
    };

    // build the form, then wrap it + output in one card
    const fields = [t.field, ...(t.extra ? [t.extra] : [])];
    const fc = formCard({ fields, submitText: "Run", onSubmit: run });
    return card({
      title: t.label, icon: t.icon, subtitle: t.desc,
      children: [fc.el, outBox],
    });
  });

  view.replaceChildren(...panels);
}
