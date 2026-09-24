"""The known path, as a control for the browser runs, and R3: the same endpoints through the Python client.

    python tools/billing-probe/control.py identity [--anon]
    python tools/billing-probe/control.py quota    [--anon]
    python tools/billing-probe/control.py r3                  # logged in only; spends account quota

--anon sends no Hugging Face token (logged out). Without it, the developer's token is sent, so the
quota check reads the account's quota (refused by construction: see space/app.py).

R3 is the only command here that burns GPU, and only on the developer's account, never logged out.
It calibrates what one burn is charged, on the account tier, where a free reading exists before and
after every burn (a quota check requesting 300 s is always refused for a free account). See
docs/spikes/studio-generation.md section 12, "R3".

Each call appends one JSON line to generated/log.jsonl (gitignored). The Space returns no token, no
IP and no user value, so the log holds none.
"""

import json
import math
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

ORDINARY_DECLARED = 10   # 15 s requested: the drain's ordinary burn
ILLEGAL_DECLARED = 400   # 600 s requested: above every per-task maximum seen (298-314 s)
ORDINARY_BURNS = 3
R3_MIN_LEFT_S = 60       # R3 is not started with less account quota than this


def log(rec):
    rec = {"t": time.strftime("%Y-%m-%dT%H:%M:%S"), "via": "python-client", **rec}
    LOG.parent.mkdir(exist_ok=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec) + "\n")
    print(json.dumps(rec))
    return rec


def call(c, api, *args, **tags):
    t0 = time.time()
    try:
        rec = c.predict(*args, api_name=api)
    except Exception as e:
        rec = {"outcome": "client-error", "error": str(e)[:400]}
    return log({**tags, "api": api, "args": list(args), "ms": round((time.time() - t0) * 1000), **rec})


class Stop(Exception):
    pass


def r3():
    """Calibrate the per-burn charge on the account tier. Stops at the first unexpected outcome."""
    c = Client(PROBE, token=get_token(), verbose=False)
    tags = {"run": "R3", "anon": False}
    steps = {}

    def read(label):
        r = call(c, "/quota_check", step=label, **tags)
        if r.get("identity") != "user" or r.get("outcome") != "refused-exceeded" or r.get("left_s") is None:
            raise Stop(f"reading '{label}' was not a refused account check: {r.get('outcome')}")
        return r["left_s"]

    def burn(label, declared, expect):
        r = call(c, "/burn", declared, step=label, **tags)
        if r.get("identity") != "user" or r.get("outcome") != expect:
            raise Stop(f"burn '{label}' (declared {declared}) gave {r.get('outcome')}, expected {expect}")
        return r

    try:
        left = read("start")
        steps["start_left_s"] = left
        if left < R3_MIN_LEFT_S:
            raise Stop(f"only {left} s of account quota left; R3 needs at least {R3_MIN_LEFT_S}")

        # 1. Is an illegal-duration refusal free? (The drain's ladder relies on it.)
        burn("illegal", ILLEGAL_DECLARED, "refused-illegal-duration")
        after = read("after illegal")
        steps["illegal_cost_s"] = left - after
        left = after

        # 2. Is a burn declared at or above what is left a free reading of it? (The drain reads
        #    quota this way.) Requested = 1.5 x declared, rounded, must be >= left.
        declared = min(ILLEGAL_DECLARED, max(ORDINARY_DECLARED, math.ceil(left / 1.5)))
        r = burn("reading burn", declared, "refused-exceeded")
        steps["reading_burn"] = {"declared_s": declared, "left_s_stated": r.get("left_s"), "left_s_read": left}
        after = read("after reading burn")
        steps["reading_burn_cost_s"] = left - after
        left = after

        # 3. Ordinary burns, each bracketed by free readings: the per-burn charge.
        steps["ordinary_costs_s"] = []
        for i in range(ORDINARY_BURNS):
            r = burn(f"ordinary {i + 1}", ORDINARY_DECLARED, "ran")
            after = read(f"after ordinary {i + 1}")
            steps["ordinary_costs_s"].append({"cost_s": left - after, "held_s": r.get("held_s")})
            left = after

        # 4. One burn declared high but admitted: does the declared duration change the charge?
        #    (The drain's reading burns are admitted like this until the quota falls below them.)
        declared = min(100, math.floor((left - 1) / 1.5))
        if declared >= 40:
            r = burn("high admitted", declared, "ran")
            after = read("after high admitted")
            steps["high_admitted"] = {"declared_s": declared, "cost_s": left - after, "held_s": r.get("held_s")}
            left = after
        else:
            steps["high_admitted"] = f"skipped: {left} s left leaves no room for a high declared burn"
        steps["outcome"] = "complete"
    except Stop as e:
        steps["outcome"] = f"STOPPED: {e}"
        # A failed call can still be billed. One more reading is a refused check and cannot spend,
        # so it measures what the failure cost; nothing else is sent.
        try:
            steps["left_after_stop_s"] = read("after stop")
        except Stop as e2:
            steps["left_after_stop_s"] = f"unread: {e2}"
    steps["end_left_s"] = left
    log({"kind": "r3-summary", **tags, **steps})


def main():
    cmd = sys.argv[1]
    if cmd == "r3":
        assert "--anon" not in sys.argv, "R3 runs on the account tier only"
        r3()
        return
    anon = "--anon" in sys.argv
    api = {"identity": "/identity", "quota": "/quota_check"}[cmd]
    c = Client(PROBE, token=False if anon else get_token(), verbose=False)
    call(c, api, anon=anon, kind=cmd)


if __name__ == "__main__":
    main()
