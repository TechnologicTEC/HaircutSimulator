"""The known path, as a control for the browser runs: the same endpoints through the Python client.

    python tools/billing-probe/control.py identity [--anon]
    python tools/billing-probe/control.py quota    [--anon]

--anon sends no Hugging Face token (logged out). Without it, the developer's token is sent, so the
quota check reads the account's quota (always refused: see space/app.py). There is no burn here:
GPU is spent only from the page, one press at a time.

Each call appends one JSON line to generated/log.jsonl (gitignored). The Space returns no token, no
IP and no user value, so the log holds none.
"""

import json
import os
import pathlib
import socket
import sys
import time

os.environ.setdefault("GRADIO_ANALYTICS_ENABLED", "False")
_gai = socket.getaddrinfo  # IPv4 only: see tools/studio-spike/run.py
socket.getaddrinfo = lambda host, port, family=0, *a, **k: _gai(host, port, socket.AF_INET, *a, **k)

from gradio_client import Client
from huggingface_hub import get_token

PROBE = "Delta247/haircut-billing-probe"
LOG = pathlib.Path(__file__).resolve().parent / "generated" / "log.jsonl"


def main():
    cmd = sys.argv[1]
    anon = "--anon" in sys.argv
    api = {"identity": "/identity", "quota": "/quota_check"}[cmd]
    c = Client(PROBE, token=False if anon else get_token(), verbose=False)
    t0 = time.time()
    try:
        rec = c.predict(api_name=api)
    except Exception as e:
        rec = {"outcome": "client-error", "error": str(e)[:400]}
    rec = {"t": time.strftime("%Y-%m-%dT%H:%M:%S"), "via": "python-client", "anon": anon, "kind": cmd,
           "ms": round((time.time() - t0) * 1000), **rec}
    LOG.parent.mkdir(exist_ok=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec) + "\n")
    print(json.dumps(rec))


if __name__ == "__main__":
    main()
