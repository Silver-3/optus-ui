#!/usr/bin/env python3
"""Modern web UI + API proxy for the Optus / Sagemcom F@st 5393 gateway.

Serves the single-page app in ./web and acts as an authenticated proxy for the
modem's REST API (see docs/api.md):

  * logs in with the salted double-SHA-512 challenge the stock web UI uses
  * keeps the modem's session cookies per browser session, in memory only —
    your password is used once and never stored
  * forwards every /api/v1/... and /api/v2/... request with cookies + CSRF
  * converts JSON request bodies to the form-encoded format the modem expects
    (multipart bodies are passed through unchanged, e.g. firmware uploads)

Usage:
    python3 server.py                          # http://127.0.0.1:8080
    python3 server.py --host 0.0.0.0           # reachable from the LAN
    python3 server.py --modem 192.168.0.1 --port 8080

Needs: python3 (stdlib only) + the openssl binary (sha512-crypt step).
"""
import argparse
import hashlib
import http.client
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote, urlencode, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(HERE, "web")


def load_dotenv(path=None):
    """Load KEY=VALUE pairs from the project's .env into os.environ.

    Precedence: CLI flags > real environment variables > .env > defaults.
    Comments (#) and blank lines are ignored; surrounding quotes and inline
    comments ("KEY=value  # note") are handled. A missing file is fine.
    """
    path = path or os.path.join(HERE, ".env")
    try:
        with open(path, encoding="utf-8") as fh:
            lines = fh.readlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):].lstrip()
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip()
        if not key:
            continue
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        else:
            value = re.split(r"\s+#", value, maxsplit=1)[0].rstrip()
        os.environ.setdefault(key, value)


ARGS = None        # parsed CLI args (set once in main)
SESSIONS = {}      # sid -> Session (browser session -> modem session)
FAILS = {}         # ip -> [timestamps] of failed logins
LOCK = threading.Lock()

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
    ".map": "application/json",
}

# Paths the proxy handles itself (never forwarded to the modem).
LOCAL_API = {"/api/session", "/api/login", "/api/logout"}
# Forwarding prefixes: everything else under these goes straight to the modem.
PASS_PREFIXES = ("/api/v1/", "/api/v2/", "/cgi-bin/")


# ---------------------------------------------------------------- errors
class ModemError(Exception):
    def __init__(self, msg, status=502):
        super().__init__(msg)
        self.status = status


class AuthExpired(Exception):
    pass


class AuthFailed(Exception):
    pass


class InputError(Exception):
    pass


def err_text(data):
    """Human message out of the modem's JSON error envelope."""
    try:
        j = json.loads(data)
        errs = j.get("exception", {}).get("errors") or []
        parts = [e.get("reason") or e.get("name") for e in errs if isinstance(e, dict)]
        parts = [p for p in parts if p]
        if parts:
            return "; ".join(parts)
    except Exception:
        pass
    return (data.decode("utf-8", "replace")[:200]).strip() or "empty response"


def sha512hex(s):
    return hashlib.sha512(s.encode()).hexdigest()


def json_to_form(obj):
    """Flatten a JSON object into (k, v) pairs for the urlencoded form body.

    Booleans become "true"/"false" (matching the JSON shapes the modem itself
    returns), numbers/strings are stringified, None is dropped. Nested
    structures are skipped — callers should send flat objects.
    """
    if not isinstance(obj, dict):
        raise InputError("expected a JSON object")
    pairs = []
    for k, v in obj.items():
        if v is None:
            continue
        if isinstance(v, bool):
            pairs.append((k, "true" if v else "false"))
        elif isinstance(v, (dict, list)):
            continue
        else:
            pairs.append((k, str(v)))
    return pairs


def unwrap_single(data, ctype):
    """This firmware wraps most JSON responses in a one-element array
    (e.g. ``[{"nat": ...}]``). Unwrap those into the plain object so the UI
    can read fields directly. Bare objects, multi-element arrays, empty
    arrays and non-JSON bodies are passed through unchanged."""
    if "json" not in (ctype or "").lower():
        return data
    try:
        obj = json.loads(data)
    except (ValueError, UnicodeDecodeError):
        return data
    if isinstance(obj, list) and len(obj) == 1:
        return json.dumps(obj[0]).encode()
    return data


# ---------------------------------------------------------------- modem client
class Modem:
    """One authenticated session against the gateway."""

    def __init__(self, host, user):
        self.host = host            # "192.168.0.1" (no scheme)
        self.user = user            # "optus" on this firmware
        self.cookies = {}
        self.lock = threading.Lock()

    # -- low level
    def request(self, method, path, form=None, raw=None, content_type=None):
        """One HTTP round trip. `form` -> urlencoded body, `raw` -> opaque body."""
        headers = {
            "Accept": "application/json, text/plain, */*",
            "Origin": f"http://{self.host}",
            "Referer": f"http://{self.host}/",
            "User-Agent": "modem-ui/1.0",
        }
        body = None
        if form is not None:
            body = urlencode(form, quote_via=quote).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        elif raw is not None:
            body = raw
            if content_type:
                headers["Content-Type"] = content_type
        csrf = self.cookies.get("__Host-csrf_token")
        if csrf and method in ("POST", "PUT", "DELETE", "PATCH"):
            headers["X-CSRF-Token"] = csrf
        if self.cookies:
            headers["Cookie"] = "; ".join(f"{k}={v}" for k, v in self.cookies.items())
        conn = http.client.HTTPConnection(self.host, timeout=20)
        try:
            conn.request(method, path, body, headers)
            resp = conn.getresponse()
            data = resp.read()
            ctype = resp.getheader("Content-Type") or "application/json"
            for sc in resp.msg.get_all("Set-Cookie") or []:
                k, _, v = sc.split(";")[0].partition("=")
                self.cookies[k.strip()] = v
            return resp.status, data, ctype
        finally:
            conn.close()

    def call(self, method, path, form=None, raw=None, content_type=None):
        """request() + automatic expired-session detection."""
        with self.lock:
            st, data, ctype = self.request(method, path, form, raw, content_type)
        if st in (401, 403):
            # was it really the session? probe with a plain read
            pst, _, _ = self.request("GET", "/api/v1/authenticated")
            if pst in (401, 403):
                raise AuthExpired()
        return st, data, ctype

    # -- login (same scheme as the web UI's createSession())
    def login(self, password):
        self.cookies = {"nonce": "0"}
        st, data, _ = self.request("POST", "/api/v1/login-params", {"login": self.user})
        salt = self.cookies.get("salt", "")
        nonce = self.cookies.get("nonce", "")
        if st >= 400 or not salt or not re.fullmatch(r"[./A-Za-z0-9]{1,16}", salt):
            raise ModemError(f"login-params failed: {err_text(data)}")
        p = subprocess.run(
            ["openssl", "passwd", "-6", "-salt", salt, "-stdin"],
            input=password + "\n", capture_output=True, text=True, timeout=10,
        )
        crypt = p.stdout.strip()
        if p.returncode != 0 or not crypt.startswith("$6$"):
            raise ModemError("sha512-crypt failed (is openssl installed?)")
        dn = crypt[3:]                                    # drop the leading "$6$"
        cnonce = "%019d" % secrets.randbelow(10 ** 19)
        step1 = sha512hex(f"{self.user}:{nonce}:{dn}")
        auth = sha512hex(f"{step1}:0:{cnonce}")
        st, data, _ = self.request(
            "POST", "/api/v1/login",
            {"login": self.user, "auth_key": auth, "cnonce": cnonce},
        )
        if st >= 400:
            raise AuthFailed()
        st, data, _ = self.request("GET", "/api/v1/authenticated")
        if st >= 400 or b"true" not in data:
            raise AuthFailed()


# ---------------------------------------------------------------- HTTP server
class Session:
    def __init__(self, modem):
        self.modem = modem
        self.seen = time.time()


class Handler(BaseHTTPRequestHandler):
    server_version = "modem-ui"

    def log_message(self, fmt, *a):
        sys.stderr.write("%s %s\n" % (self.address_string(), fmt % a))

    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")

    def do_PUT(self):
        self._route("PUT")

    def do_DELETE(self):
        self._route("DELETE")

    # -- response helpers
    def _security_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; connect-src 'self'; base-uri 'none'; "
            "frame-ancestors 'none'; form-action 'self'",
        )

    def _send(self, code, body, ctype, extra=()):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self._security_headers()
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _json(self, code, obj, extra=()):
        self._send(code, json.dumps(obj).encode(), "application/json", extra)

    def _body(self, limit=32 * 1024 * 1024):
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            raise InputError("request too large")
        return self.rfile.read(n) if n else b""

    def _sid(self):
        m = re.search(r"(?:^|;\s*)sid=([A-Za-z0-9_\-]+)", self.headers.get("Cookie", ""))
        return m.group(1) if m else None

    def _session(self):
        sid = self._sid()
        if not sid:
            return None
        with LOCK:
            now = time.time()
            for k in [k for k, v in SESSIONS.items() if now - v.seen > ARGS.idle * 60]:
                del SESSIONS[k]
            s = SESSIONS.get(sid)
            if s:
                s.seen = now
            return s

    # -- routing
    def _route(self, method):
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if not path.startswith("/api/"):
                if method != "GET":
                    return self._json(405, {"error": "method not allowed"})
                return self._static(path)

            if path in LOCAL_API:
                return self._local_api(method, path)

            if not path.startswith(PASS_PREFIXES):
                return self._json(404, {"error": "not found"})
            if method in ("POST", "PUT", "DELETE") and self.headers.get("X-UI") != "1":
                return self._json(403, {"error": "missing X-UI header"})

            s = self._session()
            if not s:
                return self._json(401, {"error": "Not logged in"})
            self._forward(method, self.path, s)
        except AuthExpired:
            with LOCK:
                SESSIONS.pop(self._sid(), None)
            self._json(401, {"error": "Modem session expired - please log in again"})
        except InputError as e:
            self._json(400, {"error": str(e)})
        except ModemError as e:
            code = 400 if 400 <= e.status < 500 else 502
            self._json(code, {"error": str(e)})
        except (OSError, ValueError, http.client.HTTPException) as e:
            self._json(502, {"error": f"Can't talk to the modem: {e}"})

    # -- proxy-local endpoints
    def _local_api(self, method, path):
        if method == "GET" and path == "/api/session":
            s = self._session()
            return self._json(200, {"authed": s is not None})

        if method == "POST" and path == "/api/login":
            return self._login()

        if method == "POST" and path == "/api/logout":
            s = self._session()
            if s:  # best effort: tell the modem too
                try:
                    s.modem.call("POST", "/api/v1/logout", {})
                except Exception:
                    pass
            with LOCK:
                SESSIONS.pop(self._sid(), None)
            return self._json(200, {"ok": True},
                              [("Set-Cookie", "sid=; Max-Age=0; Path=/")])

        self._json(404, {"error": "not found"})

    def _login(self):
        ip = self.client_address[0]
        raw = self._body(65536)
        try:
            d = json.loads(raw or b"{}")
        except ValueError:
            raise InputError("invalid JSON")
        pw = d.get("password")
        if not isinstance(pw, str) or not pw or len(pw) > 256:
            raise InputError("Password required")
        with LOCK:
            now = time.time()
            recent = [t for t in FAILS.get(ip, []) if now - t < 300]
            FAILS[ip] = recent
            if len(recent) >= 5:
                return self._json(429, {"error": "Too many failed logins - wait a few minutes"})
        modem = Modem(ARGS.modem, ARGS.user)
        try:
            modem.login(pw)
        except AuthFailed:
            with LOCK:
                FAILS.setdefault(ip, []).append(time.time())
            return self._json(401, {"error": "Wrong password"})
        finally:
            del pw
        sid = secrets.token_urlsafe(32)
        with LOCK:
            FAILS.pop(ip, None)
            SESSIONS[sid] = Session(modem)
        self._json(200, {"ok": True},
                   [("Set-Cookie", f"sid={sid}; HttpOnly; SameSite=Strict; Path=/")])

    # -- passthrough to the modem
    def _forward(self, method, full_path, s):
        parsed = urlparse(full_path)
        m = s.modem
        ctype_in = self.headers.get("Content-Type", "")
        raw = self._body()
        if ctype_in.startswith("application/json"):
            try:
                obj = json.loads(raw or b"{}")
            except ValueError:
                raise InputError("invalid JSON body")
            form = json_to_form(obj)
            st, data, ctype = m.call(method, parsed.path + (
                "?" + parsed.query if parsed.query else ""), form=form or {})
        else:
            # multipart (firmware upload), plain form, or empty body: pass through
            st, data, ctype = m.call(method, parsed.path + (
                "?" + parsed.query if parsed.query else ""),
                raw=raw if raw else None, content_type=ctype_in or None)
        if st == 204 or not data:
            return self._send(st, b"", ctype or "application/json")
        self._send(st, unwrap_single(data, ctype), ctype.split(";")[0] or "application/json")


    # -- static files
    def _static(self, path):
        rel = unquote(path).lstrip("/") or "index.html"
        full = os.path.normpath(os.path.join(WEB_DIR, rel))
        if full != WEB_DIR and not full.startswith(WEB_DIR + os.sep):
            return self._json(404, {"error": "not found"})
        if os.path.isdir(full):
            full = os.path.join(full, "index.html")
        if not os.path.isfile(full):
            return self._json(404, {"error": "not found"})
        ext = os.path.splitext(full)[1].lower()
        try:
            with open(full, "rb") as fh:
                data = fh.read()
        except OSError:
            return self._json(500, {"error": "read failed"})
        self._send(200, data, MIME.get(ext, "application/octet-stream"))


def main():
    global ARGS
    load_dotenv()
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default=os.environ.get("UI_HOST", "127.0.0.1"),
                    help="listen address (default 127.0.0.1)")
    ap.add_argument("--port", type=int, default=int(os.environ.get("UI_PORT", "8080")))
    ap.add_argument("--modem", default=os.environ.get("MODEM_HOST", "192.168.0.1"),
                    help="modem host[:port] (default 192.168.0.1)")
    ap.add_argument("--user", default=os.environ.get("MODEM_USER", "optus"),
                    help="modem login user (default optus)")
    ap.add_argument("--idle", type=int, default=30,
                    help="drop proxy sessions after this many idle minutes (default 30)")
    ARGS = ap.parse_args()

    srv = ThreadingHTTPServer((ARGS.host, ARGS.port), Handler)
    srv.daemon_threads = True
    print(f"modem-ui on http://{ARGS.host}:{ARGS.port}  ->  modem {ARGS.modem}",
          file=sys.stderr)
    if ARGS.host not in ("127.0.0.1", "localhost", "::1"):
        print("note: plain HTTP - only expose this on a network you trust", file=sys.stderr)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()