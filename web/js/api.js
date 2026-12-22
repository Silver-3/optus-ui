// API client — talks to server.py, which proxies the gateway's REST API.
// Every path here mirrors a route from docs/api.md (e.g. /api/v1/nat/rules).

export class ApiError extends Error {
  constructor(msg, status = 0) {
    super(msg);
    this.status = status;
  }
}

const unauthorizedHandlers = [];
export function onUnauthorized(fn) { unauthorizedHandlers.push(fn); }
function fireUnauthorized() { for (const fn of unauthorizedHandlers) fn(); }

// Pull a human message out of either our proxy's {error} or the modem's
// {exception:{errors:[{reason}]}} envelope.
function errMsg(data) {
  if (data == null) return null;
  if (typeof data === "string") return data.slice(0, 300) || null;
  if (data.error) {
    // our proxy sends {error:"string"}; Pi-hole sends {error:{key,message,hint}}
    return typeof data.error === "string"
      ? (data.error.slice(0, 300) || null)
      : (data.error.message || String(data.error.key || data.error));
  }
  try {
    const errs = data?.exception?.errors;
    if (Array.isArray(errs) && errs.length) {
      return errs.map(e => e?.reason || e?.name).filter(Boolean).join("; ") || null;
    }
  } catch { /* ignore */ }
  return null;
}

async function request(method, path, body) {
  const opt = { method, headers: { "X-UI": "1" }, credentials: "same-origin" };
  if (body !== undefined) {
    opt.headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(body);
  }
  let r;
  try {
    r = await fetch(path, opt);
  } catch {
    throw new ApiError("Can't reach the UI server — is it still running?", 0);
  }
  if (r.status === 204) return null;
  const ct = r.headers.get("content-type") || "";
  let data = null;
  if (ct.includes("json")) {
    try { data = await r.json(); } catch { data = null; }
  } else {
    const t = await r.text().catch(() => "");
    try { data = JSON.parse(t); } catch { data = t || null; }
  }
  if (r.status === 401) {
    fireUnauthorized();
    throw new ApiError(errMsg(data) || "Please log in again", 401);
  }
  if (!r.ok) throw new ApiError(errMsg(data) || `Request failed (HTTP ${r.status})`, r.status);
  return data;
}

export const api = {
  get: (path) => request("GET", path),
  post: (path, body = {}) => request("POST", path, body),
  put: (path, body = {}) => request("PUT", path, body),
  del: (path) => request("DELETE", path),
  // Upload a file as multipart (the proxy passes it through untouched).
  upload: (path, file, field = "file") => {
    const fd = new FormData();
    fd.append(field, file);
    return fetch(path, {
      method: "POST",
      headers: { "X-UI": "1" },
      credentials: "same-origin",
      body: fd,
    }).then(async (r) => {
      const t = await r.text();
      let data = null;
      try { data = JSON.parse(t); } catch { data = t || null; }
      if (r.status === 401) { fireUnauthorized(); throw new ApiError("Please log in again", 401); }
      if (!r.ok) throw new ApiError(errMsg(data) || `Upload failed (HTTP ${r.status})`, r.status);
      return data;
    });
  },
};

// Fetch many endpoints in parallel; failures become {error} objects so one
// missing route (this unit has several 500/404 routes) can't sink the page.
export async function all(settled) {
  const results = await Promise.allSettled(settled.map(p => p()));
  return results.map(r => (r.status === "fulfilled" ? r.value : { __error: String(r.reason?.message || r.reason) }));
}
export function ok(v) { return v && typeof v === "object" && !v.__error; }