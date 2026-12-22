"""Read-only recursive photo gallery. Bind only to a private HTTPS proxy."""
import hashlib
import io
import json
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image, ImageOps

ROOT = Path(os.environ.get("GLANCE_PHOTO_DIR", "/photos")).resolve(strict=True)
ORIGIN = os.environ.get("GLANCE_ORIGIN", "https://glance-psi-seven.vercel.app")
EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
LOCK = threading.Lock()
INDEX = {}
INDEXED_AT = float("-inf")


def get_index():
    global INDEX, INDEXED_AT
    with LOCK:
        if time.monotonic() - INDEXED_AT < 300:
            return INDEX
        updated = {}
        for folder, subfolders, files in os.walk(ROOT):
            subfolders[:] = [
                name for name in subfolders
                if not name.startswith((".", "@", "#")) and not (Path(folder) / name).is_symlink()
            ]
            for name in files:
                path = Path(folder) / name
                if name.startswith(".") or path.suffix.lower() not in EXTENSIONS or path.is_symlink():
                    continue
                try:
                    with Image.open(path) as image:
                        width, height = image.size
                        if image.getexif().get(274) in (5, 6, 7, 8):
                            width, height = height, width
                except (OSError, ValueError, Image.DecompressionBombError):
                    continue
                identity = hashlib.sha256(os.fsencode(path.relative_to(ROOT))).hexdigest()
                updated[identity] = (path, width, height)
        INDEX = updated
        INDEXED_AT = time.monotonic()
        return INDEX


class Gallery(BaseHTTPRequestHandler):
    def send_data(self, content_type, body):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "private, max-age=60")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path).path.removeprefix("/glance-photos")
        if path == "/manifest.json":
            photos = [
                {"id": identity, "width": width, "height": height}
                for identity, (_, width, height) in sorted(get_index().items())
            ]
            self.send_data("application/json", json.dumps(photos).encode())
            return

        match = re.fullmatch(r"/image/([0-9a-f]{64})", path)
        entry = get_index().get(match[1]) if match else None
        if entry:
            photo = entry[0]
            try:
                if photo.is_symlink() or not photo.resolve(strict=True).is_relative_to(ROOT):
                    self.send_error(404)
                    return
                with Image.open(photo) as image:
                    display = ImageOps.exif_transpose(image)
                    display.thumbnail((1920, 1440))
                    body = io.BytesIO()
                    display.convert("RGB").save(body, "JPEG", quality=86)
                self.send_data("image/jpeg", body.getvalue())
                return
            except (OSError, ValueError, Image.DecompressionBombError):
                pass
        self.send_error(404)

    def log_message(self, _format, *_args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer((os.environ.get("GLANCE_BIND", "127.0.0.1"), 8765), Gallery).serve_forever()
