"""Deploy the Studio Space. One deliberate step per command.

    python server/deploy.py takeover   # the billing probe's Space: private first, then renamed, vars set
    python server/deploy.py upload     # push server/ (this file excepted)
    python server/deploy.py start      # wait for RUNNING, confirm telemetry off, list the endpoints
    python server/deploy.py status

`takeover` reuses the billing probe's ZeroGPU slot (a free account has two; the other holds
haircut-spike-klein). It makes the Space private BEFORE anything else, because the probe was public
and this Space takes photos. The probe's code is replaced; its tools stay in tools/billing-probe/.
qwen, which that slot held before the probe, is restored from git: tools/studio-spike/ (see
docs/spikes/studio-generation.md, "Where qwen went").
"""

import pathlib
import socket
import sys
import time

_gai = socket.getaddrinfo  # IPv4 only: see tools/studio-spike/run.py
socket.getaddrinfo = lambda host, port, family=0, *a, **k: _gai(host, port, socket.AF_INET, *a, **k)

import httpx
from huggingface_hub import HfApi, get_token

FROM = "Delta247/haircut-billing-probe"
SPACE = "Delta247/haircut-studio"
HOST = "https://delta247-haircut-studio.hf.space"
HERE = pathlib.Path(__file__).resolve().parent

api = HfApi()


def show():
    rt = api.get_space_runtime(SPACE)
    info = api.space_info(SPACE)
    print(f"{SPACE}: stage={rt.stage} hardware={rt.hardware} private={info.private} sha={info.sha}")
    print("variables:", {k: v.value for k, v in api.get_space_variables(SPACE).items()})


def takeover():
    api.update_repo_settings(FROM, private=True, repo_type="space")
    print(f"{FROM}: private")
    api.move_repo(from_id=FROM, to_id=SPACE, repo_type="space")
    api.add_space_variable(SPACE, "GRADIO_ANALYTICS_ENABLED", "False")
    api.add_space_variable(SPACE, "GPU_DURATION", "20")
    # qwen's leftover variables mean nothing to this app; its restore path sets them again.
    for stale in ("MODEL", "GPU_SIZE"):
        if stale in api.get_space_variables(SPACE):
            api.delete_space_variable(SPACE, stale)
    show()


def upload():
    api.upload_folder(repo_id=SPACE, repo_type="space", folder_path=HERE,
                      ignore_patterns=["deploy.py", "__pycache__/*", "*.pyc"])
    show()


def start():
    t0 = time.time()
    time.sleep(15)
    while (rt := api.get_space_runtime(SPACE)).stage != "RUNNING":
        if rt.stage in ("RUNTIME_ERROR", "BUILD_ERROR", "CONFIG_ERROR"):
            raise SystemExit(f"{rt.stage}: {rt.raw.get('errorMessage')}")
        time.sleep(5)
    print(f"RUNNING after {time.time() - t0:.1f} s from this command")
    cfg = httpx.get(f"{HOST}/config", headers={"Authorization": f"Bearer {get_token()}"}, timeout=60).json()
    print(f"analytics_enabled: {cfg.get('analytics_enabled')!r}; gradio {cfg.get('version')}")
    print("endpoints:", [d.get("api_name") for d in cfg.get("dependencies", [])])
    print("components:", sorted({c.get("type") for c in cfg.get("components", [])}))


if __name__ == "__main__":
    {"takeover": takeover, "upload": upload, "start": start, "status": show}[sys.argv[1]]()
