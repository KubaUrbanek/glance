"""One-time OAuth bootstrap on a trusted admin machine. No token files or stdout."""
import base64
import hashlib
import json
import secrets
import subprocess
import sys
import time
import webbrowser
from getpass import getpass
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

REDIRECT = "http://127.0.0.1:8765/callback"
TASKS = "https://www.googleapis.com/auth/tasks"
EMAIL = "https://www.googleapis.com/auth/userinfo.email"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def exchange(code, verifier, client_id, secret, owner):
    http = build_opener(NoRedirect())
    data = urlencode(dict(grant_type="authorization_code", code=code,
                          client_id=client_id, client_secret=secret,
                          redirect_uri=REDIRECT, code_verifier=verifier)).encode()
    with http.open("https://oauth2.googleapis.com/token", data, timeout=15) as response:
        token = json.load(response)
    scopes = set(token["scope"].split())
    if not {TASKS, EMAIL} <= scopes or scopes - {TASKS, EMAIL, "openid"}:
        raise ValueError()
    request = Request("https://openidconnect.googleapis.com/v1/userinfo",
                      headers={"Authorization": "Bearer " + token["access_token"]})
    with http.open(request, timeout=15) as response:
        profile = json.load(response)
    if profile.get("email_verified") is not True or profile["email"].casefold() != owner.casefold():
        raise ValueError()
    if not token.get("refresh_token"):
        raise ValueError()
    return dict(ClientID=client_id, ClientSecret=secret, RefreshToken=token["refresh_token"])


def authorize(client_id):
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = secrets.token_urlsafe(32)
    result = []

    class Callback(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            url = urlsplit(self.path)
            query = parse_qs(url.query)
            if (self.headers.get("Host") != "127.0.0.1:8765" or url.path != "/callback"
                    or query.get("state") != [state]):
                self.send_error(400)
                return
            result.append(query.get("code", [""])[0])
            self.send_response(200)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"Return to the Glance setup terminal. You can close this tab.")

    with HTTPServer(("127.0.0.1", 8765), Callback) as server:
        server.timeout = 1
        params = urlencode(dict(client_id=client_id, redirect_uri=REDIRECT, response_type="code",
                                state=state, code_challenge=challenge, code_challenge_method="S256",
                                scope="openid " + EMAIL + " " + TASKS, access_type="offline",
                                prompt="select_account consent"))
        if not webbrowser.open("https://accounts.google.com/o/oauth2/v2/auth?" + params):
            raise RuntimeError()
        deadline = time.monotonic() + 300
        while not result and time.monotonic() < deadline:
            server.handle_request()
    if not result or not result[0]:
        raise ValueError()
    return result[0], verifier


def main():
    if not sys.stdin.isatty():
        raise ValueError()
    project = json.loads(Path(".vercel/project.json").read_text())
    if project.get("projectName") != "glance":
        raise ValueError()
    print("Vercel Production", project["orgId"], project["projectId"])
    if input("Confirm the linked Glance project by entering its project ID: ").strip() != project["projectId"]:
        return
    owner = getpass("Expected Google account email: ").strip()
    client_id = getpass("Dedicated web client ID: ").strip()
    secret = getpass("Dedicated web client secret: ").strip()
    if not owner or not secret or not client_id.endswith(".apps.googleusercontent.com"):
        raise ValueError()
    code, verifier = authorize(client_id)
    bundle = exchange(code, verifier, client_id, secret, owner)
    subprocess.run(["vercel", "env", "add", "GLANCE_TASKS_OAUTH", "production", "--sensitive"],
                   input=json.dumps(bundle).encode(), stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, check=True, timeout=60)
    print("Saved in Vercel Production. Redeploy the current production revision.")


if __name__ == "__main__":
    try:
        main()
    except subprocess.SubprocessError:
        sys.exit("Check the Vercel variable name and deployment permissions before retrying.")
    except Exception:
        sys.exit("Setup stopped. Check project, consent, account and client settings.")
