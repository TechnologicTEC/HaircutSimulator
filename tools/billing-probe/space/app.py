# Billing probe Space. Measurement only: not the Studio server, and it never takes an image.
#
# Answers one question for option B (docs/studio-privacy-decisions.md): when a browser on another
# site calls a public ZeroGPU Space, whose quota pays? See docs/spikes/studio-generation.md,
# section 12.
#
# No image, file or camera input exists anywhere in this app, so there is nothing to consent to or
# retain, and SPEC §8's bar for public deployment does not apply. Inputs are none; outputs are
# JSON. Nothing is written to disk and nothing is printed per request.
#
#   identity     CPU only. Which quota a request would bill: "user", "ip" or "none". Never returns,
#                logs or stores the token, the IP or the user value.
#   quota_check  Reads the seconds left without spending them. Always refused (see below).
#   burn         Holds a GPU for ~6 s with no model loaded, so the drain costs what klein costs.

import os

# Gradio phones home to https://api.gradio.app/ unless this is set, which the privacy-boundary
# skill forbids. Set before gradio is imported. deploy.py also sets it as a Space variable.
os.environ.setdefault("GRADIO_ANALYTICS_ENABLED", "False")

import base64
import json
import re
import time
from importlib.metadata import version

import gradio as gr
import spaces

# --- the quota check: why it is always refused ---------------------------------------------------
#
# Measured on the spike Space (studio-generation.md section 3): a call is admitted only when
# requested < left (298 vs 300 was granted and cost 2 s; 298 vs 298 was refused), and a request
# above the per-task maximum is refused as an "illegal duration" with no numbers (free account:
# maximum between 298 and 314 s).
#
# So a check is always refused if it requests at least the caller's whole daily allowance: left
# can never exceed the allowance, so requested >= left at every point, fresh day included. The
# allowance depends on who is billed, and this handler sees the same token the GPU call will
# carry, so it picks the request from that token rather than trusting the page:
#
#   "ip"   -> requests 120 s, the documented logged-out allowance (2 min/day). Declared 80 s,
#             because the runtime multiplies by 1.5 on `large`. If the logged-out per-task maximum
#             is below 120 s, the refusal is "illegal duration" with no numbers: still refused.
#   "user" -> requests 300 s, the documented free-account allowance. Declared 200 s. If the
#             maximum is 298 or 299 s, same as above: refused, no numbers.
#   "none" -> no GPU call at all. What a tokenless call is billed to is unknown (it might be the
#             Space owner), so the probe does not find out by spending.
#
# What would break it: a caller whose allowance is larger than assumed (a PRO account, or a
# logged-out tier more generous than documented). Then the check could be granted. If it is, it
# returns at once (one earlier granted probe cost 2 s) and says so, and the page halts.
ALLOWANCE_S = {"ip": 120, "user": 300}
DURATION_FACTOR = 1.5  # `large`, spaces 0.51.3 configs.json

# The burn: declared 10 s (15 s requested), held ~6 s, about klein's measured charge per image.
BURN_DECLARED_S = 10
BURN_HOLD_S = 6.0


def _classify(request: gr.Request) -> tuple[str, bool]:
    """Which quota a request bills, from X-IP-Token. The token and its fields never leave here."""
    token = request.headers.get("x-ip-token") if request is not None else None
    if token is None:
        return "none", False
    try:
        payload = json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))
    except Exception:
        return "ip", True  # the runtime falls back to IP-based quota on a bad token
    if payload.get("error"):
        return "ip", True
    return ("user" if payload.get("user") else "ip"), False


def _parse_refusal(message: str) -> dict:
    m = re.search(r"\((\d+)s requested vs\. ([\d.]+)s left\)", message)
    r = re.search(r"Try again in ([\d:]+)", message)
    a = re.search(r"exceeded your (Pro ZeroGPU|free ZeroGPU|ZeroGPU) quota", message)
    if "larger than the maximum allowed" in message:
        outcome = "refused-illegal-duration"
    elif "reached its GPU limit" in message:
        outcome = "refused-no-token"
    elif m or "exceeded your" in message:
        outcome = "refused-exceeded"
    else:
        outcome = "error-other"
    return {
        "outcome": outcome,
        "requested_s_in_message": int(m.group(1)) if m else None,
        "left_s": float(m.group(2)) if m else None,
        "retry_in": r.group(1) if r else None,
        # The runtime's own name for the caller's tier: "free ZeroGPU" (account), "ZeroGPU"
        # (no account), "Pro ZeroGPU". A second identity signal, independent of _classify.
        "tier_in_message": a.group(1) if a else None,
        "message": message[:400],
    }


def _origin(request: gr.Request) -> str | None:
    # Only the calling site's origin (e.g. the probe page's pages.dev address), to show the call
    # really was cross-site. Not the IP, not any cookie, not the token.
    return request.headers.get("origin") if request is not None else None


def identity(request: gr.Request):
    who, token_error = _classify(request)
    return {
        "identity": who,
        "token_error": token_error,
        "origin": _origin(request),
        "gradio": gr.__version__,
        "spaces": version("spaces"),
    }


@spaces.GPU(duration=lambda declared_s: declared_s)
def _quota_gpu(declared_s: int):
    return "granted"


def quota_check(request: gr.Request):
    who, _ = _classify(request)
    rec = {"identity": who, "origin": _origin(request)}
    if who == "none":
        return {**rec, "outcome": "not-attempted-no-token"}
    requested = ALLOWANCE_S[who]
    declared = round(requested / DURATION_FACTOR)
    rec.update(requested_s=requested, declared_s=declared)
    try:
        _quota_gpu(declared)
    except Exception as e:
        return {**rec, **_parse_refusal(str(e))}
    return {**rec, "outcome": "GRANTED",
            "note": "the check was admitted, so the caller has more than the assumed allowance. "
                    "It returned at once; halt and report."}


@spaces.GPU(duration=BURN_DECLARED_S)
def _burn_gpu():
    t = time.time()
    time.sleep(BURN_HOLD_S)
    return round(time.time() - t, 2)


def burn(request: gr.Request):
    who, _ = _classify(request)
    rec = {"identity": who, "origin": _origin(request), "declared_s": BURN_DECLARED_S,
           "requested_s": round(BURN_DECLARED_S * DURATION_FACTOR)}
    if who == "none":
        return {**rec, "outcome": "not-attempted-no-token"}
    t = time.time()
    try:
        held = _burn_gpu()
    except Exception as e:
        return {**rec, "handler_s": round(time.time() - t, 2), **_parse_refusal(str(e))}
    return {**rec, "outcome": "ran", "held_s": held, "handler_s": round(time.time() - t, 2)}


with gr.Blocks(title="billing probe") as demo:
    gr.Markdown("Measurement probe. No image input. Each button is one call.")
    out = gr.JSON()
    gr.Button("identity").click(identity, None, out, api_name="identity")
    gr.Button("quota check (always refused)").click(quota_check, None, out, api_name="quota_check")
    gr.Button("burn ~6 s of GPU").click(burn, None, out, api_name="burn")

demo.queue(default_concurrency_limit=1).launch()
