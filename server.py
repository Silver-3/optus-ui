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
  * records the gateway's event log to logs/gateway.log — durable history
    with a separator per boot (needs ADMIN_PASSWORD; see the System log page)
  * optionally proxies a Pi-hole v6 API under /api/pihole/ (needs
    PIHOLE_HOST + PIHOLE_PASSWORD in .env; see docs/pihole.md)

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
import shutil
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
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
RECORDER = None    # LogRecorder instance (set once in main, or None)
WATCHDOG = None    # InternetWatchdog instance (set once in main, or None)
PIHOLE = None      # Pihole client instance (set once in main, or None)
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
LOCAL_API = {"/api/session", "/api/login", "/api/logout",
             "/api/logs", "/api/logs/clear"}
# Forwarding prefixes: everything else under these goes straight to the modem.
PASS_PREFIXES = ("/api/v1/", "/api/v2/", "/cgi-bin/")

# Durable gateway event log (see LogRecorder below).
LOG_DIR = os.path.join(HERE, "logs")
LOG_FILE = os.path.join(LOG_DIR, "gateway.log")
LOG_MAX = 4 * 1024 * 1024       # rotate the file once it grows past this
LOG_KEEP = 2 * 1024 * 1024      # ...while keeping at least this much history
LOG_TAIL = 512 * 1024           # how much of the file /api/logs serves
BOOT_MARK = "=" * 28            # decoration around the per-boot separator

LOG_HEADER = [
    "# optus-ui gateway log - recorded from the gateway's event buffer.",
    "# The gateway itself keeps only a small ring buffer that is cleared on",
    "# reboot; this file is the durable history. BOOT lines mark reboots.",
]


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


# ---------------------------------------------------------------- pi-hole client
class Pihole:
    """Optional Pi-hole v6 API client (enabled by PIHOLE_HOST in .env).

    Unlike the modem, Pi-hole speaks JSON natively, so request bodies and
    replies pass through untouched. One shared session is kept here:
    Pi-hole binds a session to the source IP, so a single server-side
    session serves every browser and stays well under the concurrent-session
    cap. The sid travels as an X-FTL-SID header (no cookie/CSRF dance).
    """

    def __init__(self, host, password, verify_tls=False, timeout=10):
        self.lock = threading.Lock()     # serialises calls, guards _sid
        self.timeout = timeout
        self.password = password or None
        self._sid = None
        self.error = None
        p = urlparse(host if "://" in host else "http://" + host)
        if p.scheme not in ("http", "https") or not p.hostname:
            self.error = f"invalid PIHOLE_HOST: {host!r}"
            self.base = None
            return
        netloc = p.netloc.split("@")[-1]          # strip any userinfo
        self.base = f"{p.scheme}://{netloc}"
        self._tls = p.scheme == "https"
        self._host = p.hostname
        self._port = p.port or (443 if self._tls else 80)
        self._ctx = None
        if self._tls:
            # Pi-hole's certificate is usually self-signed: verify only on request
            self._ctx = (ssl.create_default_context() if verify_tls
                         else ssl._create_unverified_context())

    # -- low level
    def _once(self, method, path, body=None):
        """One API round trip -> (status, parsed-json-or-bytes); 0 = network error."""
        conn = (http.client.HTTPSConnection(self._host, self._port, timeout=self.timeout,
                                            context=self._ctx)
                if self._tls else
                http.client.HTTPConnection(self._host, self._port, timeout=self.timeout))
        try:
            headers = {"Accept": "application/json", "User-Agent": "modem-ui/1.0"}
            if body is not None:
                headers["Content-Type"] = "application/json"
            if self._sid:
                headers["X-FTL-SID"] = self._sid
            conn.request(method, "/api" + path, body, headers)
            resp = conn.getresponse()
            raw = resp.read()
            try:
                return resp.status, json.loads(raw)
            except ValueError:
                return resp.status, raw
        except (OSError, http.client.HTTPException) as e:
            return 0, {"error": {"key": "network", "message": str(e)}}
        finally:
            conn.close()

    def _login(self):
        """Exchange the password for a session id; True on success."""
        if not self.password:
            return False
        st, data = self._once("POST", "/auth",
                              json.dumps({"password": self.password}).encode())
        sid = (data.get("session") or {}).get("sid") if isinstance(data, dict) else None
        if st == 200 and sid:
            self._sid = sid
            return True
        return False

    def request(self, method, path, body=None):
        """Authenticated API call (re-login + one retry on 401).

        `body` is a JSON-serialisable object or None. Returns (status, data):
        data is parsed JSON (dict/list) or raw bytes — or (0, {"error": ...})
        when the Pi-hole couldn't be reached at all.
        """
        payload = json.dumps(body).encode() if body is not None else None
        with self.lock:
            st, data = self._once(method, path, payload)
            if st == 401 and self._login():
                st, data = self._once(method, path, payload)
        return st, data


# ---------------------------------------------------------------- log recorder
def _dur(sec):
    """Seconds -> "1h 12m" style string, for the synthetic WAN lines."""
    sec = int(sec)
    d, rem = divmod(sec, 86400)
    h, rem = divmod(rem, 3600)
    m, s = divmod(rem, 60)
    if d:
        return f"{d}d {h}h"
    if h:
        return f"{h}h {m}m"
    if m:
        return f"{m}m {s}s"
    return f"{s}s"


def _unwrap_obj(data):
    """json.loads + unwrap the one-element arrays this firmware likes."""
    obj = json.loads(data)
    if isinstance(obj, list) and len(obj) == 1:
        obj = obj[0]
    return obj


def _log_size():
    try:
        return os.path.getsize(LOG_FILE)
    except OSError:
        return -1


def _rotate_log():
    """Keep the tail of an over-large file, cutting at a BOOT line if possible."""
    try:
        with open(LOG_FILE, encoding="utf-8", errors="replace") as fh:
            text = fh.read()
    except OSError:
        return
    cut = len(text) - LOG_KEEP
    if cut <= 0:
        return
    tail = text[cut:]
    m = re.search(r"\n" + re.escape(BOOT_MARK), tail)
    if m:
        nl = tail.find("\n", m.end())
        keep = tail[nl + 1:] if nl >= 0 else ""
    else:
        nl = tail.find("\n")
        keep = tail[nl + 1:] if nl >= 0 else ""
    if not keep:
        return
    try:
        with open(LOG_FILE + ".tmp", "w", encoding="utf-8") as fh:
            fh.write(f"# ...earlier history truncated - log exceeded {LOG_MAX // 1048576} MB...\n")
            fh.write(keep)
        os.replace(LOG_FILE + ".tmp", LOG_FILE)
    except OSError:
        pass


def append_log(lines):
    """Append lines to the durable gateway log — writing the header on first
    use and rotating once the file passes LOG_MAX.

    Shared by the LogRecorder and the InternetWatchdog so everything the UI
    records lands in one file: the System log page shows it as one stream.
    """
    if not lines:
        return
    os.makedirs(LOG_DIR, exist_ok=True)
    if _log_size() < 0:
        lines = LOG_HEADER + lines
    if _log_size() > LOG_MAX:
        _rotate_log()
    with open(LOG_FILE, "a", encoding="utf-8") as fh:
        fh.write("".join(ln + "\n" for ln in lines))


# Lines the recorder itself writes (see _record_entries / _boot_line). Used to
# rebuild dedupe state from an existing log file on startup, and to collapse
# duplicate BOOT sections left behind by the pre-fix restart behaviour.
_BOOT_LINE_RE = re.compile(r"^" + re.escape(BOOT_MARK) + r"\s+BOOT(?:\s+(\d+))?")
_ENTRY_LINE_RE = re.compile(r"^(\S+)\s+(\w+)\s+(\S+)\s+\|\s?(.*)$")


def _dedup_boot_sections(lines):
    """Collapse consecutive BOOT sections that share a boot number.

    The gateway's boot counter only ever increases, so two adjacent sections
    with the same number are the same boot recorded twice (the artefact the
    restart bug produced). Keep the last of each run. Sections with no boot
    number are passed through untouched — they can't be reliably identified.
    """
    boot_idx = [i for i, ln in enumerate(lines) if _BOOT_LINE_RE.match(ln)]
    if len(boot_idx) < 2:
        return lines
    sections = []                       # (boot_number, section_lines)
    for k, bi in enumerate(boot_idx):
        end = boot_idx[k + 1] if k + 1 < len(boot_idx) else len(lines)
        m = _BOOT_LINE_RE.match(lines[bi])
        sections.append((m.group(1) if m else None, lines[bi:end]))
    out = lines[:boot_idx[0]]           # any preamble (e.g. the header)
    i = 0
    while i < len(sections):
        num = sections[i][0]
        if num is None:
            out.extend(sections[i][1])
            i += 1
            continue
        j = i + 1
        while j < len(sections) and sections[j][0] == num:
            j += 1
        out.extend(sections[j - 1][1])  # keep the last of the run
        i = j
    return out


class LogRecorder:
    """Persist the gateway's event log to logs/gateway.log.

    Every `interval` seconds this polls three read-only endpoints —
    /api/v1/device (boot counter + uptime), /api/v1/device/log (the event
    buffer) and /api/v1/wan/status (link state) — and appends anything new
    to the file. "New" is the diff against the previous poll's buffer keys,
    so the gateway's small ring buffer never causes duplicates. Every boot
    gets a visible separator line, and WAN link transitions are recorded as
    synthetic events — those are the "internet cut out" markers.
    """

    def __init__(self, host, user, password, interval):
        self.host = host
        self.user = user
        self.password = password
        self.interval = max(10, int(interval))
        self.modem = None
        self.stop = threading.Event()
        self.status = "starting"       # surfaced by GET /api/logs
        self.last_poll = None          # epoch of the last successful poll
        # state below is only touched from the recorder thread
        self.seen = set()              # buffer keys from the previous poll
        self.last_boots = None
        self.last_uptime = None
        self.last_wan = None
        self.last_wan_change = None
        self.file_size = -1
        self._state_loaded = False     # _load_state() runs once, before poll 1

    # -- file handling ---------------------------------------------------
    def _size(self):
        return _log_size()

    def _append(self, lines):
        if not lines:
            return
        append_log(lines)
        self.file_size = self._size()

    # -- poll cycle -------------------------------------------------------
    def _load_state(self):
        """Resume recording from an existing log file instead of re-recording it.

        The dedupe/boot state lives in memory, so without this every restart of
        server.py would re-append the gateway's whole current buffer under a
        new BOOT separator (and would do so again on every restart). Read the
        tail of the file, recover the last BOOT number and the events already
        recorded after it, and carry on from there. As a one-off clean-up this
        also collapses duplicate BOOT sections the pre-fix behaviour left
        behind — but only when the whole file fit in the tail window, so a
        large file is never rewritten from a partial read.
        """
        try:
            size = os.path.getsize(LOG_FILE)
            with open(LOG_FILE, "rb") as fh:
                if size > LOG_TAIL:
                    fh.seek(size - LOG_TAIL)
                    fh.readline()          # drop a possible partial first line
                lines = fh.read().decode("utf-8", "replace").split("\n")
        except OSError:
            self.file_size = self._size()
            return

        if size <= LOG_TAIL:               # whole file read -> safe to clean up
            deduped = _dedup_boot_sections(lines)
            if deduped != lines:
                try:
                    tmp = LOG_FILE + ".tmp"
                    with open(tmp, "w", encoding="utf-8") as fh:
                        fh.write("\n".join(deduped))
                    os.replace(tmp, LOG_FILE)
                    lines = deduped
                except OSError:
                    pass

        last_boot = None                   # index of the most recent BOOT line
        for i, ln in enumerate(lines):
            if _BOOT_LINE_RE.match(ln):
                last_boot = i
        boot_num = None
        if last_boot is not None:
            m = _BOOT_LINE_RE.match(lines[last_boot])
            boot_num = int(m.group(1)) if (m and m.group(1)) else None
        seen = set()
        start = last_boot + 1 if last_boot is not None else 0
        for ln in lines[start:]:
            m = _ENTRY_LINE_RE.match(ln)
            if m:
                seen.add((m.group(1), m.group(3), m.group(4)))
        self.last_boots = boot_num
        self.seen = seen
        self.file_size = self._size()      # after any clean-up rewrite

    def poll_once(self):
        if not self._state_loaded:
            self._load_state()
            self._state_loaded = True
        if self.modem is None:
            self.modem = Modem(self.host, self.user)
            self.modem.login(self.password)

        _, data, _ = self.modem.call("GET", "/api/v1/device")
        dev = _unwrap_obj(data)
        dev = dev.get("device", dev) if isinstance(dev, dict) else {}

        _, data, _ = self.modem.call("GET", "/api/v1/device/log")
        buf = _unwrap_obj(data)
        entries = buf.get("log", []) if isinstance(buf, dict) else []
        if not isinstance(entries, list):
            entries = []

        _, data, _ = self.modem.call("GET", "/api/v1/wan/status")
        try:
            wan = _unwrap_obj(data)
            if not isinstance(wan, dict):
                wan = {}
        except ValueError:
            wan = {}

        # The file may have been cleared underneath us (POST /api/logs/clear):
        # start over — re-record the current buffer under a fresh BOOT line.
        size = self._size()
        fresh = size < 0 or (self.file_size >= 0 and size < self.file_size)
        if fresh:
            self.seen = set()   # append_log writes the header on first use
        self._check_boot(dev, force=fresh)
        self._record_entries(entries)
        self._check_wan(wan)
        self.last_poll = time.time()
        self.status = "ok"

    def _check_boot(self, dev, force=False):
        boots = dev.get("numberofboots")
        up = dev.get("uptime")
        up = up if isinstance(up, (int, float)) else None
        rebooted = (self.last_boots is not None and
                    (boots != self.last_boots or
                     (up is not None and self.last_uptime is not None
                      and up < self.last_uptime - 120)))
        if force or self.last_boots is None or rebooted:
            # Approximate the boot instant: the gateway's own clock minus uptime.
            # NB: this firmware's "now" field carries a Z suffix but is actually
            # the gateway's LOCAL wall time (the stock UI labels it "local
            # time"), so parse it as naive-local, not UTC.
            epoch = time.time()
            now_s = dev.get("now")
            if isinstance(now_s, str):
                try:
                    epoch = datetime.strptime(now_s, "%Y-%m-%dT%H:%M:%SZ").timestamp()
                except ValueError:
                    pass
            when = datetime.fromtimestamp(epoch - (up or 0))
            self._append([self._boot_line(boots, when)])
            if rebooted:
                self.seen = set()   # the gateway cleared its buffer on reboot
        self.last_boots = boots
        self.last_uptime = up

    @staticmethod
    def _boot_line(boots, when):
        label = f"BOOT {boots}" if boots is not None else "BOOT"
        if when:
            label += f" · {when:%Y-%m-%d %H:%M:%S}"
        return f"{BOOT_MARK} {label} {BOOT_MARK}"

    def _record_entries(self, entries):
        current, lines = set(), []
        for e in entries:
            if not isinstance(e, dict):
                continue
            date = str(e.get("date", "?"))
            mod = str(e.get("module", "?"))
            param = str(e.get("param", ""))
            key = (date, mod, param)
            current.add(key)
            if key in self.seen:
                continue
            level = str(e.get("log") or "info")
            lines.append(f"{date}  {level:<7}  {mod:<6}| {param}")
        self.seen = current
        self._append(lines)

    def _check_wan(self, wan):
        status = str(wan.get("status", "?"))
        try:
            lc = int(wan.get("lastchange"))
        except (TypeError, ValueError):
            lc = None
        if self.last_wan is None:
            self.last_wan, self.last_wan_change = status, lc
            return
        if status == self.last_wan:
            self.last_wan_change = lc
            return
        # Link transition — the marker for "the internet cut out".
        if status.lower() == "down":
            level = "err"
            msg = (f"Link went DOWN (was Up for ~{_dur(self.last_wan_change)})"
                   if isinstance(self.last_wan_change, int) else "Link went DOWN")
        else:
            level = "info"
            msg = (f"Link came back UP (was down ~{_dur(self.last_wan_change)})"
                   if isinstance(self.last_wan_change, int) else "Link came back UP")
        now = datetime.now().astimezone().strftime("%Y-%m-%dT%H:%M:%S%z")
        self._append([f"{now}  {level:<7}  WAN   | {msg}"])
        self.last_wan, self.last_wan_change = status, lc

    def run(self):
        while not self.stop.is_set():
            try:
                self.poll_once()
            except AuthFailed:
                self.status = "stopped: modem rejected ADMIN_PASSWORD"
                print("log recorder: modem rejected the password — recording stopped",
                      file=sys.stderr)
                return
            except AuthExpired:
                self.modem = None       # log in again on the next cycle
                self.status = "session expired — re-logging in"
            except (ModemError, OSError, ValueError, http.client.HTTPException) as e:
                self.status = f"error: {e}"
            self.stop.wait(self.interval)


# ---------------------------------------------------------------- watchdog
class InternetWatchdog:
    """Reboot the gateway when the internet stays down — the old
    /usr/local/bin/internet_watchdog.sh, moved into the UI.

    Pings the targets every `interval` seconds; if none answers for
    `threshold` seconds continuously — while the modem itself is still
    reachable, so a modem reboot or a lost local link doesn't count — it
    logs in and POSTs /api/v1/device/reboot, then waits out `cooldown`
    before doing it again. Every step is appended to logs/gateway.log as
    WATCH events, so the System log page shows the outage, the reboot and
    the recovery in one stream with the gateway's own events (a fresh BOOT
    separator follows once the modem comes back). With WATCH_WEBHOOK set,
    a Discord-style notice is posted once the internet returns after a
    triggered reboot — same wording as the old script's.
    """

    def __init__(self, host, user, password, targets, interval, threshold, cooldown,
                 webhook=None):
        self.host = host                  # "192.168.0.1" or host:port
        self.user = user
        self.password = password
        self.targets = targets or ["1.1.1.1", "8.8.8.8"]
        self.interval = max(2, int(interval))
        self.threshold = max(10, int(threshold))
        self.cooldown = max(0, int(cooldown))
        self.stop = threading.Event()
        self.status = "starting"          # surfaced by GET /api/logs
        self.down_since = None            # epoch the internet went down, or None
        self.last_reboot = None
        self.webhook = webhook or None    # optional Discord webhook for recovery notices
        self.pending_notice = False       # owe a recovery notice after a triggered reboot
        self.outage_start = None          # when the noticed outage began

    # -- probes -----------------------------------------------------------
    @staticmethod
    def _ping(host):
        try:
            return subprocess.run(
                ["ping", "-c1", "-W2", host], capture_output=True, timeout=8,
            ).returncode == 0
        except (OSError, subprocess.TimeoutExpired):
            return False

    def _gw_up(self):
        return self._ping(self.host.split(":")[0])

    # -- logging -----------------------------------------------------------
    @staticmethod
    def _record(level, msg):
        now = datetime.now().astimezone().strftime("%Y-%m-%dT%H:%M:%S%z")
        append_log([f"{now}  {level:<7}  WATCH | {msg}"])

    # -- notifications ------------------------------------------------------
    def _notify(self, msg):
        """Best-effort webhook notice (Discord-style payload, like the old
        container watchdog). This runs the instant the ping comes back, when
        the link may still be settling, so a single failed attempt says
        little — retry briefly, and keep the server's own error text (a 403
        plus Discord's message beats a bare "HTTP Error 403"). Failures are
        logged, never raised."""
        if not self.webhook:
            return
        req = urllib.request.Request(
            self.webhook,
            data=json.dumps({"username": "Optus", "content": msg}).encode(),
            # discord.com sits behind Cloudflare, which 403s the bare
            # Python-urllib signature (error 1010) — identify plainly instead.
            headers={"Content-Type": "application/json",
                     "User-Agent": "optus-ui (gateway watchdog)"},
            method="POST")
        why = "unknown error"
        for attempt in range(1, 4):
            try:
                with urllib.request.urlopen(req, timeout=15) as resp:
                    resp.read()
                self._record("info", "Recovery notice sent to the webhook")
                return
            except urllib.error.HTTPError as e:
                detail = ""
                try:
                    body = e.read(300).decode("utf-8", "replace").strip()
                    if body:
                        detail = f" — {body}"
                except Exception:
                    pass
                why = f"HTTP {e.code}{detail}"
            except Exception as e:
                why = str(e) or type(e).__name__
            if attempt < 3:
                self._record("warning", f"Webhook attempt {attempt}/3 failed ({why}) — retrying")
                self.stop.wait(5)          # interruptible: honours shutdown
        self._record("err", f"Webhook failed after 3 attempts: {why}")

    # -- cycle -------------------------------------------------------------
    def run(self):
        while not self.stop.is_set():
            try:
                self._check()
            except Exception as e:       # a dead watchdog is worse than a noisy one
                self.status = f"error: {e}"
            self.stop.wait(self.interval)

    def _check(self):
        now = time.time()
        if any(self._ping(t) for t in self.targets):
            if self.down_since is not None:
                self._record("info", f"Internet restored after {_dur(now - self.down_since)}")
                self.down_since = None
            if self.pending_notice:
                # We rebooted it earlier — send the recovery notice once,
                # measured from when that outage started.
                self.pending_notice = False
                self._notify(f"Internet detected down, restarted modem. "
                             f"Back online after {_dur(now - (self.outage_start or now))}.")
            self.status = "ok"
            return
        if not self._gw_up():
            # The modem itself isn't answering (rebooting, or our own link is
            # down): don't count this as internet downtime.
            if self.down_since is not None:
                self._record("info", "Modem unreachable — pausing downtime checks")
                self.down_since = None
            self.status = "paused: modem unreachable"
            return
        if self.down_since is None:
            self.down_since = now
            self.status = "watching: internet down"
            self._record("warning",
                         f"Internet down ({', '.join(self.targets)} not answering), watching…")
            return
        down_for = now - self.down_since
        if down_for < self.threshold:
            self.status = f"watching: down {int(down_for)}s"
            return
        if self.last_reboot is not None and now - self.last_reboot < self.cooldown:
            self.status = f"down {int(down_for)}s — in reboot cooldown"
            return
        self._reboot()

    def _reboot(self):
        # Set the cooldown clock up front: the gateway rate-limits logins, so
        # retrying the reboot every interval during a long outage could lock
        # us out exactly when we need it — failed attempts cool down too.
        self.last_reboot = time.time()
        self._record("err", f"Internet down for {_dur(time.time() - self.down_since)} "
                            f"— rebooting the modem")
        try:
            modem = Modem(self.host, self.user)
            modem.login(self.password)
            st, _, _ = modem.call("POST", "/api/v1/device/reboot", {})
        except (AuthFailed, ModemError, OSError, ValueError, http.client.HTTPException) as e:
            self.status = f"reboot failed: {e}"
            self._record("err", f"Reboot failed: {e}")
            return
        if st < 400:
            self.status = "reboot requested"
            self.pending_notice = True      # notify on recovery, like the old script
            self.outage_start = self.down_since
            self._record("info", "Modem reboot requested — it will be offline for a minute or two")
        else:
            self.status = f"reboot rejected (HTTP {st})"
            self._record("err", f"Reboot rejected by the modem (HTTP {st})")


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

            if path.startswith("/api/pihole/"):
                return self._pihole_api(method, path)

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

        if method == "GET" and path == "/api/logs":
            if not self._session():
                return self._json(401, {"error": "Not logged in"})
            return self._logs()

        if method == "POST" and path == "/api/logs/clear":
            if not self._session():
                return self._json(401, {"error": "Not logged in"})
            try:
                with open(LOG_FILE, "w", encoding="utf-8"):
                    pass  # truncate; the recorder re-initialises on its next poll
            except OSError:
                pass  # nothing recorded yet
            return self._json(200, {"ok": True})

        self._json(404, {"error": "not found"})

    def _logs(self):
        """The recorded gateway log (tail of logs/gateway.log) + recorder state."""
        text, truncated, size = "", False, 0
        try:
            size = os.path.getsize(LOG_FILE)
            with open(LOG_FILE, "rb") as fh:
                if size > LOG_TAIL:
                    fh.seek(size - LOG_TAIL)
                    fh.readline()          # drop the partial first line
                    truncated = True
                text = fh.read().decode("utf-8", "replace")
        except OSError:
            size, text = 0, ""
        rec = RECORDER
        wd = WATCHDOG
        return self._json(200, {
            "recording": rec is not None,
            "status": rec.status if rec else "off",
            "interval": rec.interval if rec else 0,
            "last_poll": rec.last_poll if rec else None,
            "watchdog": None if wd is None else {
                "interval": wd.interval, "threshold": wd.threshold,
                "cooldown": wd.cooldown, "targets": wd.targets,
                "status": wd.status,
            },
            "path": os.path.relpath(LOG_FILE, HERE),
            "size": size,
            "truncated": truncated,
            "text": text,
        })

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

    # -- pi-hole passthrough + status
    def _pihole_api(self, method, path):
        if path == "/api/pihole/status" and PIHOLE is None:
            return self._json(200, {"configured": False})
        if PIHOLE is None:
            return self._json(503, {"error": "Pi-hole integration not configured",
                                    "configured": False})
        if not self._session():
            return self._json(401, {"error": "Not logged in"})
        if method == "GET" and path == "/api/pihole/status":
            return self._pihole_status()
        if method not in ("GET", "POST", "PUT", "PATCH", "DELETE"):
            return self._json(405, {"error": "method not allowed"})
        if method != "GET" and self.headers.get("X-UI") != "1":
            return self._json(403, {"error": "missing X-UI header"})
        parsed = urlparse(self.path)
        sub = parsed.path[len("/api/pihole"):] or "/"
        if parsed.query:
            sub += "?" + parsed.query
        raw = self._body()
        body = None
        if raw:
            try:
                body = json.loads(raw)
            except ValueError:
                raise InputError("invalid JSON body")
        st, data = PIHOLE.request(method, sub, body)
        if st == 0:
            msg = (data.get("error") or {}).get("message", "unreachable") \
                if isinstance(data, dict) else str(data)
            return self._json(502, {"error": f"Can't talk to Pi-hole: {msg}"})
        if isinstance(data, (dict, list)):
            return self._json(st, data)
        return self._send(st, data or b"", "application/json")

    def _pihole_status(self):
        """Reachability + version + blocking state — gates the UI's Pi-hole cards."""
        st, ver = PIHOLE.request("GET", "/info/version")
        out = {"configured": True, "host": PIHOLE.base, "reachable": st != 0,
               "version": None, "blocking": None, "error": None}
        if st == 0:
            out["error"] = "Pi-hole unreachable"
        elif st in (401, 403):
            out["error"] = "Pi-hole rejected the login - check PIHOLE_PASSWORD"
        elif st == 200 and isinstance(ver, dict):
            core = ((ver.get("version") or {}).get("core") or {})
            out["version"] = ((core.get("local") or {}).get("version")
                              or (core.get("remote") or {}).get("version"))
        bst, bdata = PIHOLE.request("GET", "/dns/blocking")
        if bst == 200 and isinstance(bdata, dict):
            out["blocking"] = bdata.get("blocking")
        return self._json(200, out)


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
    global ARGS, RECORDER, WATCHDOG, PIHOLE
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
    ap.add_argument("--pihole", default=os.environ.get("PIHOLE_HOST"),
                    help="Pi-hole host[:port] or URL (unset = Pi-hole integration off)")
    ap.add_argument("--pihole-password", default=os.environ.get("PIHOLE_PASSWORD"),
                    help="Pi-hole API password (an app password is recommended)")
    ap.add_argument("--pihole-verify-tls", action="store_true",
                    default=os.environ.get("PIHOLE_TLS_VERIFY", "").strip().lower()
                    in ("1", "true", "yes", "on"),
                    help="verify Pi-hole's TLS certificate (https only)")
    ap.add_argument("--idle", type=int, default=30,
                    help="drop proxy sessions after this many idle minutes (default 30)")
    ap.add_argument("--log-poll", type=int,
                    default=int(os.environ.get("LOG_POLL", "60")),
                    help="record the gateway log to logs/gateway.log every N "
                         "seconds (0 disables; needs ADMIN_PASSWORD)")
    ap.add_argument("--watchdog", action="store_true",
                    default=os.environ.get("WATCHDOG", "").strip().lower() in ("1", "true", "yes", "on"),
                    help="reboot the gateway when the internet stays down (needs "
                         "ADMIN_PASSWORD; events are recorded in the gateway log)")
    ap.add_argument("--watch-targets", default=os.environ.get("WATCH_TARGETS", "1.1.1.1 8.8.8.8"),
                    help="space-separated IPs to ping — any answer means the internet is up")
    ap.add_argument("--watch-interval", type=int,
                    default=int(os.environ.get("WATCH_INTERVAL", "5")),
                    help="seconds between internet checks (default 5)")
    ap.add_argument("--watch-down", type=int,
                    default=int(os.environ.get("WATCH_DOWN", "60")),
                    help="seconds of continuous downtime before rebooting (default 60)")
    ap.add_argument("--watch-cooldown", type=int,
                    default=int(os.environ.get("WATCH_COOLDOWN", "600")),
                    help="minimum seconds between reboots (default 600)")
    ARGS = ap.parse_args()

    if ARGS.log_poll > 0:
        pw = os.environ.get("ADMIN_PASSWORD") or os.environ.get("MODEM_PASSWORD")
        if pw and pw != "change-me":
            RECORDER = LogRecorder(ARGS.modem, ARGS.user, pw, ARGS.log_poll)
            threading.Thread(target=RECORDER.run, name="log-recorder",
                             daemon=True).start()
        else:
            print("log recording disabled: set ADMIN_PASSWORD in .env (or the "
                  "environment) to record gateway history", file=sys.stderr)

    if ARGS.watchdog:
        pw = os.environ.get("ADMIN_PASSWORD") or os.environ.get("MODEM_PASSWORD")
        if not pw or pw == "change-me":
            print("watchdog disabled: set ADMIN_PASSWORD in .env (or the environment) "
                  "so it can log in and reboot the gateway", file=sys.stderr)
        elif not shutil.which("ping"):
            print("watchdog disabled: the ping binary is not available", file=sys.stderr)
        else:
            WATCHDOG = InternetWatchdog(
                ARGS.modem, ARGS.user, pw, ARGS.watch_targets.split(),
                ARGS.watch_interval, ARGS.watch_down, ARGS.watch_cooldown,
                # env only — never a CLI arg, so the URL can't leak via ps
                webhook=os.environ.get("WATCH_WEBHOOK"))
            threading.Thread(target=WATCHDOG.run, name="internet-watchdog",
                             daemon=True).start()

    if ARGS.pihole:
        PIHOLE = Pihole(ARGS.pihole, ARGS.pihole_password, ARGS.pihole_verify_tls)
        if PIHOLE.error:
            print(f"pi-hole integration disabled: {PIHOLE.error}", file=sys.stderr)
            PIHOLE = None
        else:
            print(f"pi-hole integration -> {PIHOLE.base}", file=sys.stderr)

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