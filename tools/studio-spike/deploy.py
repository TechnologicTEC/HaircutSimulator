"""Create or update one spike Space (private, ZeroGPU). Measurement only.

    python tools/studio-spike/deploy.py <owner/space> <qwen|klein> <gpu-duration-seconds> [large|xlarge]
"""

import pathlib
import socket
import sys

_gai = socket.getaddrinfo  # IPv4 only: see run.py
socket.getaddrinfo = lambda host, port, family=0, *a, **k: _gai(host, port, socket.AF_INET, *a, **k)

from huggingface_hub import HfApi

space, model, duration = sys.argv[1], sys.argv[2], sys.argv[3]
api = HfApi()
api.create_repo(space, repo_type="space", space_sdk="gradio", space_hardware="zero-a10g",
                private=True, exist_ok=True)
api.add_space_variable(space, "MODEL", model)
api.add_space_variable(space, "GPU_DURATION", duration)
api.add_space_variable(space, "GPU_SIZE", sys.argv[4] if len(sys.argv) > 4 else "")
# No telemetry to api.gradio.app: third-party endpoint, privacy-boundary skill.
api.add_space_variable(space, "GRADIO_ANALYTICS_ENABLED", "False")
api.upload_folder(repo_id=space, repo_type="space",
                  folder_path=pathlib.Path(__file__).resolve().parent / "space")
print(api.get_space_runtime(space))
