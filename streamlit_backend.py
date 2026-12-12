"""Run the shared Ledgerline API on the Streamlit server's loopback interface."""

import atexit
import os
from pathlib import Path
from queue import Empty, Queue
import re
import subprocess
from threading import Lock, Thread

import requests
from nodejs_wheel import node, npm


ROOT = Path(__file__).resolve().parent
SETTINGS = (
    "LEDGER_DATABASE_URL",
    "LEDGER_OWNER_EMAIL",
    "LEDGER_OWNER_PASSWORD",
    "LEDGER_OWNER_NAME",
    "LEDGER_WORKSPACE_NAME",
    "NVIDIA_API_KEY",
)


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class LedgerApi:
    def __init__(self, config):
        resolved = node(["-p", "process.execPath"], return_completed_process=True,
                        capture_output=True, text=True, timeout=15, check=True)
        executable = resolved.stdout.strip()
        if not all((ROOT / "node_modules" / name / "package.json").is_file()
                   for name in ("pg", "proper-lockfile", "@electric-sql/pglite")):
            result = npm(["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"],
                         return_completed_process=True, cwd=ROOT, capture_output=True, timeout=180)
            if result.returncode:
                raise RuntimeError("Node dependencies could not be installed. Check npm registry access and reboot the Streamlit app.")

        env = {key: value for key, value in os.environ.items()
               if key not in (*SETTINGS, "NODE_ENV", "NODE_OPTIONS")}
        env.update(config)
        if not config.get("LEDGER_DATABASE_URL"):
            env.pop("NVIDIA_API_KEY", None)
        env.update(LEDGER_HOST="127.0.0.1", LEDGER_PORT="0")
        self.process = subprocess.Popen(
            [executable, str(ROOT / "server" / "main.ts"), "--api-only"],
            cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace",
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        ready = Queue(maxsize=1)

        def find_port():
            for line in self.process.stdout:
                match = re.match(r"Ledgerline listening on http://127\.0\.0\.1:(\d+)", line)
                if match:
                    ready.put(match[1])
                    break
            else:
                ready.put(None)

        Thread(target=find_port, daemon=True).start()
        try:
            port = ready.get(timeout=30)
            if not port:
                raise RuntimeError("The database API could not start. Check the PostgreSQL connection and the initial owner settings.")
        except Empty as error:
            self.close()
            raise RuntimeError("The database API did not start in time.") from error
        except RuntimeError:
            self.close()
            raise
        self.url = f"http://127.0.0.1:{port}/api"
        try:
            self.config = self.json("/config")
        except ApiError:
            self.close()
            raise
        atexit.register(self.close)
        self.preview_cookie = None
        self.preview_lock = Lock()

    def close(self):
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.process.stdout.close()

    def request(self, path, method="GET", body=None, cookie=None, stream=False):
        try:
            result = requests.request(
                method, self.url + path, json=body,
                headers={"Cookie": cookie} if cookie else None,
                timeout=(4, 80 if stream else 15), stream=stream,
            )
        except requests.RequestException as error:
            raise ApiError(503, "The workspace API is temporarily unavailable.") from error
        if not result.ok:
            try:
                error_message = result.json().get("error", "The request failed.")
            except ValueError:
                error_message = "The workspace API returned an invalid response."
            result.close()
            raise ApiError(result.status_code, error_message)
        return result

    def json(self, path, method="GET", body=None, cookie=None):
        with self.request(path, method, body, cookie) as response:
            return response.json() if response.status_code != 204 else None

    def login(self, path, body):
        with self.request(path, "POST", body) as response:
            token = response.cookies.get("ledger_session")
            if not token:
                raise ApiError(503, "The workspace did not issue a session.")
            return f"ledger_session={token}"

    def preview(self):
        with self.preview_lock:
            if self.preview_cookie:
                try:
                    return self.json("/workbook", cookie=self.preview_cookie)
                except ApiError as error:
                    if error.status != 401:
                        raise
            self.preview_cookie = self.login("/demo", {})
            return self.json("/workbook", cookie=self.preview_cookie)
