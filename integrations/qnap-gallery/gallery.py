"""Serve only photographs in the configured read-only album."""
import errno
import hashlib
import json
import os
import re
import shutil
import stat
import threading
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(os.environ.get("GLANCE_PHOTO_DIR", "/photos")).resolve(strict=True)
ORIGIN = os.environ.get("GLANCE_ORIGIN", "https://glance-psi-seven.vercel.app")
FORMATS = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
           ".gif": "image/gif", ".webp": "image/webp"}
PATH_FLAGS = os.O_DIRECTORY | os.O_NOFOLLOW
REQUESTS = threading.BoundedSemaphore(4)
try:
    REFRESH_ZONE = ZoneInfo("Europe/Warsaw")
except ZoneInfoNotFoundError:
    # Debian slim may omit tzdata; use the equivalent Warsaw POSIX TZ.
    os.environ["TZ"] = "CET-1CEST,M3.5.0/2,M10.5.0/3"
    time.tzset()
    REFRESH_ZONE = None
REFRESH_HOUR = 19
REFRESH_LOCK = threading.Lock()
SNAPSHOT = None
LAST_ATTEMPT_DAY = None


def fingerprint(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def scan_error(error):
    raise error


def photos():
    for directory, subfolders, files in os.walk(ROOT, followlinks=False, onerror=scan_error):
        subfolders[:] = sorted(name for name in subfolders if not name.startswith((".", "@", "#")))
        for name in sorted(files):
            mime = FORMATS.get(Path(name).suffix.lower())
            if not mime or name.startswith("."):
                continue
            path = Path(directory) / name
            try:
                info = path.lstat()
            except OSError:
                continue
            if stat.S_ISREG(info.st_mode):
                relative = path.relative_to(ROOT).parts
                version = fingerprint(info)
                identity = hashlib.sha256(os.fsencode(str(Path(*relative))) + repr(version).encode()).hexdigest()
                yield identity, (relative, mime, version)


def open_photo(entry):
    relative, _, version = entry
    directory = os.open(ROOT, PATH_FLAGS)
    try:
        for component in relative[:-1]:
            child = os.open(component, PATH_FLAGS, dir_fd=directory)
            os.close(directory)
            directory = child
        fd = os.open(relative[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    finally:
        os.close(directory)
    with os.fdopen(fd, "rb") as photo:
        info = os.fstat(photo.fileno())
        if not stat.S_ISREG(info.st_mode) or fingerprint(info) != version:
            raise OSError(errno.ENOENT, "Photo changed")
        return os.fdopen(os.dup(photo.fileno()), "rb")


def build_index():
    index = dict(photos())
    if not index:
        raise RuntimeError("No supported images in the configured album")
    return index


def refresh_day(now=None):
    """One logical day, beginning at 19:00 Warsaw time after phone sync."""
    now = datetime.now(REFRESH_ZONE) if now is None else now
    return (now.astimezone(REFRESH_ZONE) - timedelta(hours=REFRESH_HOUR)).date()


def build_snapshot(previous=None):
    index = build_index()
    cover = previous[1] if previous and previous[1] in index else next(iter(index))
    manifest = json.dumps(
        [{"id": identity, "width": 0, "height": 0,
          **({"cover": True} if identity == cover else {})}
         for identity in index],
        separators=(",", ":"),
    ).encode()
    return index, cover, manifest


def refresh_if_due():
    """Only invoked for manifest requests; never rescan on picture requests."""
    global SNAPSHOT, LAST_ATTEMPT_DAY
    day = refresh_day()
    if LAST_ATTEMPT_DAY == day or not REFRESH_LOCK.acquire(blocking=False):
        return
    try:
        # Recheck after acquiring the lock: concurrent clients share one scan.
        if LAST_ATTEMPT_DAY == day:
            return
        LAST_ATTEMPT_DAY = day
        try:
            updated = build_snapshot(SNAPSHOT)
        except (OSError, RuntimeError) as error:
            print(f"Gallery refresh failed: {type(error).__name__}", flush=True)
            return
        SNAPSHOT = updated
        print(f"Gallery refreshed: {len(updated[0])} supported images", flush=True)
    finally:
        REFRESH_LOCK.release()


class Gallery(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def send_headers(self, content_type, length):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        if self.headers.get("Origin") == ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Vary", "Origin")
        self.end_headers()

    def do_OPTIONS(self):
        if self.headers.get("Origin") != ORIGIN:
            self.send_error(403)
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD")
        if self.headers.get("Access-Control-Request-Private-Network") == "true":
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Vary", "Origin")
        self.end_headers()

    def do_GET(self):
        self.serve_album(send_body=True)

    def do_HEAD(self):
        self.serve_album(send_body=False)

    def serve_album(self, send_body):
        origin = self.headers.get("Origin")
        if origin and origin != ORIGIN:
            self.send_error(403)
            return
        path = urlsplit(self.path).path.removeprefix("/glance-photos")
        if path == "/healthz":
            self.send_headers("text/plain", 0)
            return
        if not REQUESTS.acquire(blocking=False):
            self.send_error(503)
            return
        try:
            if path == "/manifest.json":
                refresh_if_due()
                body = SNAPSHOT[2]
                self.send_headers("application/json", len(body))
                if send_body:
                    self.wfile.write(body)
                return

            match = re.fullmatch(r"/image/([0-9a-f]{64})", path)
            index, cover, _ = SNAPSHOT
            if path == "/cover":
                entry = index[cover]
            else:
                entry = index.get(match[1]) if match else None
            if entry is None:
                self.send_error(404)
                return
            try:
                photo = open_photo(entry)
            except OSError:
                self.send_error(404)
                return
            with photo:
                self.send_headers(entry[1], os.fstat(photo.fileno()).st_size)
                if send_body:
                    shutil.copyfileobj(photo, self.wfile, length=64 * 1024)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass
        finally:
            REQUESTS.release()

    def log_message(self, _format, *_args):
        pass


if __name__ == "__main__":
    SNAPSHOT = build_snapshot()
    LAST_ATTEMPT_DAY = refresh_day()
    print(f"Gallery ready: {len(SNAPSHOT[0])} supported images", flush=True)
    ThreadingHTTPServer((os.environ.get("GLANCE_BIND", "127.0.0.1"), 8765), Gallery).serve_forever()
