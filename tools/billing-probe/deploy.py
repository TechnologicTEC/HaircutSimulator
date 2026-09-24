"""Deploy the billing probe Space. Measurement only. Each command is one deliberate step.

    python tools/billing-probe/deploy.py create     # step 0: create PRIVATE, then ask for ZeroGPU
    python tools/billing-probe/deploy.py free-slot  # only if create was refused: qwen -> CPU, re-paused
    python tools/billing-probe/deploy.py reuse      # rename the paused qwen Space to the probe (private)
    python tools/billing-probe/deploy.py upload     # push space/ (no image input anywhere in it)
    python tools/billing-probe/deploy.py start      # unpause, wait for RUNNING, check analytics is off
    python tools/billing-probe/deploy.py public     # flip to public, needed for R1-R4 (logged out)
    python tools/billing-probe/deploy.py private    # teardown: back to private
    python tools/billing-probe/deploy.py status

The page (page/) is deployed separately to Cloudflare Pages as a direct upload of that folder:
`npx wrangler pages deploy tools/billing-probe/page --project-name haircut-billing-probe`, or the
dashboard's drag-and-drop upload. It has no build step. SPACE in page/probe.js and connect-src in
page/index.html must match the Space's hf.space address.

qwen is never deleted from here. `free-slot` changes its hardware to CPU basic and pauses it again;
restoring ZeroGPU later is `request_space_hardware(QWEN, "zero-a10g")`, which needs a free slot.
**Refused on a free account (2026-09-24):** 402, "Without a PRO subscription, you can't downgrade
this Space to cpu-basic". Kept as the record of what was tried; see studio-generation.md section 12.
"""

import pathlib
import socket
import sys

_gai = socket.getaddrinfo  # IPv4 only: see tools/studio-spike/run.py
socket.getaddrinfo = lambda host, port, family=0, *a, **k: _gai(host, port, socket.AF_INET, *a, **k)

from huggingface_hub import HfApi
from huggingface_hub.utils import HfHubHTTPError

PROBE = "Delta247/haircut-billing-probe"
QWEN = "Delta247/haircut-spike-qwen"
ZERO = "zero-a10g"  # the ZeroGPU flavour name, as in tools/studio-spike/deploy.py

api = HfApi()


def show(space):
    rt = api.get_space_runtime(space)
    print(f"{space}: stage={rt.stage} hardware={rt.hardware} requested={rt.requested_hardware}")
    return rt


def create():
    # Private, with ZeroGPU requested in the create call itself. Creating on CPU first and asking
    # for ZeroGPU second was tried on 2026-09-24 and refused at the first step: 402, "hosting Gradio
    # and Docker Spaces on free cpu-basic requires a PRO subscription". So a refusal here is either
    # that or the slot limit, and the message says which.
    try:
        api.create_repo(PROBE, repo_type="space", space_sdk="gradio", space_hardware=ZERO,
                        private=True, exist_ok=True)
        print("create with ZeroGPU: ACCEPTED")
    except HfHubHTTPError as e:
        print(f"create with ZeroGPU: REFUSED\n{e}")
        print("probe exists:", api.repo_exists(PROBE, repo_type="space"))
        show(QWEN)
        return
    api.add_space_variable(PROBE, "GRADIO_ANALYTICS_ENABLED", "False")
    show(PROBE)
    show(QWEN)


def free_slot():
    print("before:")
    show(QWEN)
    api.request_space_hardware(QWEN, "cpu-basic")
    # Changing hardware can restart a paused Space. On CPU its 57 GB load fails at startup, which
    # is harmless, but pause it again so it holds nothing.
    api.pause_space(QWEN)
    print("after:")
    show(QWEN)


def reuse():
    # Step 0 found no free slot (studio-generation.md section 12), and qwen may not be deleted or
    # moved to CPU. So its Space is renamed and its code replaced; its history keeps the qwen app.
    # It stays private here. Telemetry off is set before any code of ours runs on it.
    print("before:", api.space_info(QWEN).sha)
    api.move_repo(from_id=QWEN, to_id=PROBE, repo_type="space")
    api.add_space_variable(PROBE, "GRADIO_ANALYTICS_ENABLED", "False")
    print("variables:", {k: v.value for k, v in api.get_space_variables(PROBE).items()})
    show(PROBE)


def start():
    # Unpause, wait for RUNNING, then read Gradio's own config to confirm telemetry is off,
    # while the Space is still private (so the token is needed to read it).
    import time
    import httpx
    from huggingface_hub import get_token

    api.restart_space(PROBE)
    t0 = time.time()
    while (rt := api.get_space_runtime(PROBE)).stage != "RUNNING":
        if rt.stage in ("RUNTIME_ERROR", "BUILD_ERROR"):
            raise SystemExit(f"{rt.stage}: {rt.raw.get('errorMessage')}")
        time.sleep(5)
    print(f"RUNNING after {time.time() - t0:.1f}s")
    host = "https://" + PROBE.lower().replace("/", "-").replace("_", "-") + ".hf.space"
    r = httpx.get(f"{host}/config", headers={"Authorization": f"Bearer {get_token()}"}, timeout=60)
    cfg = r.json()
    print(f"{host}/config -> {r.status_code}; analytics_enabled: {cfg.get('analytics_enabled')!r}; "
          f"gradio {cfg.get('version')}")


def main():
    cmd = sys.argv[1]
    if cmd == "create":
        create()
    elif cmd == "free-slot":
        free_slot()
    elif cmd == "reuse":
        reuse()
    elif cmd == "start":
        start()
    elif cmd == "upload":
        api.upload_folder(repo_id=PROBE, repo_type="space",
                          folder_path=pathlib.Path(__file__).resolve().parent / "space")
        show(PROBE)
    elif cmd == "public":
        api.update_repo_settings(PROBE, private=False, repo_type="space")
        show(PROBE)
    elif cmd == "private":
        api.update_repo_settings(PROBE, private=True, repo_type="space")
        show(PROBE)
    elif cmd == "status":
        show(PROBE)
        show(QWEN)
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
