"""Drive the spike Space and record every call. Measurement only.

    python tools/studio-spike/run.py first  <owner/space>             # restart, then 3 front generations with probes
    python tools/studio-spike/run.py plan   <owner/space> <plan-name> # run a plan from PLANS
    python tools/studio-spike/run.py cold   <owner/space> <plan-name> # restart, then the plan (first call cold)
    python tools/studio-spike/run.py probe  <owner/space> [--anon]    # remaining quota, spends nothing
    python tools/studio-spike/run.py drain  <owner/space> --anon      # unauthenticated: generate until refused
    python tools/studio-spike/run.py studio <owner/space> <input> <style> <seeds>
        # the STUDIO Space (server/), the one the app uses: seeds as "0-5" or "0,3"

Each call appends one JSON line to generated/log.jsonl and saves the image under generated/<space>/.
generated/ is gitignored. No automatic retries: a failure is recorded as a failure.
"""

import json
import os
import pathlib
import re
import socket
import sys
import time

# No telemetry from the local client either (gradio_client shares gradio's analytics switch).
os.environ.setdefault("GRADIO_ANALYTICS_ENABLED", "False")

# This machine's IPv6 route to huggingface.co times out (8s) while IPv4 connects in 0.07s, and
# Python tries IPv6 first. Resolve IPv4 only, before any HTTP client is imported.
_gai = socket.getaddrinfo
socket.getaddrinfo = lambda host, port, family=0, *a, **k: _gai(host, port, socket.AF_INET, *a, **k)

from gradio_client import Client, handle_file
from huggingface_hub import HfApi, get_token

HERE = pathlib.Path(__file__).resolve().parent
CAPS = HERE / "captures"
GEN = HERE / "generated"
LOG = GEN / "log.jsonl"
PROBE_S = 199

KEEP = (" Change only the hair. Keep his face, facial features, expression, skin, ears, clothes,"
        " background, framing and lighting exactly the same.")
STYLES = {
    "buzz": "Give him a very short buzz cut, number 2 clippers all over." + KEEP,
    # Buzz wording B (reporter's pick, 2026-09-26): the original put a point and height on top that
    # the input does not have. Physical description, no style name, no negations; "follows the
    # shape of his head" dropped by the reporter, as it could tell the model to keep that shape.
    # Textured quiff, wording Q1 (reporter's pick, 2026-09-26): named cut plus the parts that define
    # it, no negations, no measurements (the cm wording gave curtains its widest spread).
    "quiff": ("Give him a textured quiff: short tapered sides, and the hair on top left longer and"
              " swept up and back at the front, with a matte, messy texture." + KEEP),
    # Textured quiff, wording W1 (reporter's pick, 2026-09-26), after Q1 built height straight up
    # with a smooth even front: "up" dropped, lift limited, the front described as uneven clumps,
    # "short" for slightly less length on top.
    "quiff-w1": ("Give him a short textured quiff: tapered sides, and the hair on top brushed back off"
                 " his forehead with just a little lift at the front, messy and piecey, with uneven"
                 " strands falling forward in loose clumps." + KEEP),
    # Textured quiff Q1s (reporter, 2026-09-27): Q1 with one change, "left longer" removed, to make
    # the top shorter. Everything else in Q1 kept, "swept up and back" included. Not a measurement:
    # the smaller change first (the cm wording widened the spread across seeds on curtains).
    "quiff-q1s": ("Give him a textured quiff: short tapered sides, and the hair on top swept up and"
                  " back at the front, with a matte, messy texture." + KEEP),
    "buzz-b": ("Clip his hair to about 6 millimetres all over, so it lies flat against his scalp,"
               " the same length on the top, the sides and the back." + KEEP),
    "cropfade": "Give him a short textured French crop with a skin fade on the sides." + KEEP,
    "curtains": "Give him medium-length curtain hair parted in the middle, falling to his ears." + KEEP,
    # Three rewordings of "curtains" aimed at controlling length (the original came out
    # shoulder-length on both models). Each states the length a different way.
    # The original curtains wording with only the target moved shorter: "his ears" -> "his earlobes".
    # The developer's earlobe sits at 0.48-0.56 on the length scale (0 = eye level, 1.0 = chin).
    "curtains-earlobe": "Give him medium-length curtain hair parted in the middle, falling to his earlobes." + KEEP,
    "curtains-landmarks": ("Give him curtain hair parted in the middle. The fringe ends at his cheekbones,"
                           " the sides end halfway down his ears, and no hair reaches his jaw." + KEEP),
    "curtains-short-back": ("Give him a short curtains haircut: middle parting, fringe to his eyebrows,"
                            " short back and sides with the ears showing." + KEEP),
    "curtains-cm": ("Give him curtain hair parted in the middle, about 10 centimetres long on top and"
                    " 3 centimetres on the sides." + KEEP),
    # Suggestions for the reporter to look at (2026-10-18): styles Claude picked from his front photo
    # (light brown, straight, medium-short with a side-swept fringe; oval face), across lengths.
    # Exploratory, one seed each on one photo: not judged as v1 styles, not level A.
    "sug-side-part": ("Give him a classic short side part: hair combed neatly to one side with a clear"
                      " parting, tapered short at the sides." + KEEP),
    "sug-slick-back": ("Give him a slicked-back haircut: the hair on top combed straight back off his"
                       " forehead with a light shine, short neat sides." + KEEP),
    "sug-messy-medium": ("Give him messy medium-length hair: tousled, textured and loose, covering the"
                         " tops of his ears." + KEEP),
    "sug-ivy-league": ("Give him an Ivy League haircut: a longer crew cut with the top swept lightly to"
                       " the side and short tapered sides." + KEEP),
    "sug-caesar": ("Give him a Caesar cut: short all over, with a short straight fringe brushed forward"
                   " onto his forehead." + KEEP),
    "sug-flow": ("Give him mid-length flow hair: swept back from his forehead, tucked behind his ears"
                 " and reaching his collar." + KEEP),
    "sug-shoulder-layers": ("Give him shoulder-length layered hair, straight with soft layers, parted"
                            " slightly to the side." + KEEP),
    "sug-mullet": ("Give him a modern textured mullet: short textured top and sides, longer at the back"
                   " reaching his neck." + KEEP),
    "sug-undercut": ("Give him an undercut: very short sides, and a long top swept over to one side."
                     + KEEP),
    "sug-curly-fringe": ("Give him a curly fringe: loose permed curls on top falling onto his forehead,"
                         " with a low taper at the sides." + KEEP),
    "sug-pompadour": ("Give him a pompadour: the hair on top brushed up and back into a rounded volume"
                      " at the front, short tapered sides." + KEEP),
    "sug-man-bun": ("Give him long hair pulled back and tied in a bun at the back of his head." + KEEP),
    # The model's own pick (reporter, 2026-10-18): no style named, so klein chooses; each seed is a
    # separate choice. No negations ("not curtains"), which this project's wordings avoid.
    "sug-open": ("Give him a completely new, stylish haircut that suits his face, a style very"
                 " different from his current hair." + KEEP),
}

PLANS = {
    # First cut, before any larger run: 3 generations on the front still, one per style.
    "first": [("front", s, 0) for s in ("buzz", "cropfade", "curtains")],
    # Seeds 2-5 for the two surviving rewordings, so each has the same six seeds as the original.
    # (curtains-short-back was dropped by the developer after judging seeds 0 and 1.)
    "wording-more": [("front", s, seed) for s in ("curtains-landmarks", "curtains-cm")
                     for seed in (2, 3, 4, 5)],
    # The earlobe-target wording on the same six seeds as the other curtains rows.
    "earlobe": [("front", "curtains-earlobe", seed) for seed in range(6)],
    # One generation, for timing a cold start.
    "one": [("front", "buzz", 0)],
    # Same prompt, five more seeds: is the 0.70 identity of curtains seed 0 a one-off?
    "seeds": [("front", "curtains", seed) for seed in (1, 2, 3, 4, 5)],
    # Prompt wording for length: three wordings x two seeds.
    "wording": [("front", s, seed) for s in ("curtains-landmarks", "curtains-short-back", "curtains-cm")
                for seed in (0, 1)],
    # Q2: time and success on the front still, 3 styles x 3 seeds.
    "front": [("front", s, seed) for s in STYLES for seed in (0, 1, 2)],
    # Q4: failure modes available from existing footage (simulated lighting is labelled so).
    "failure": [(i, "buzz", 0) for i in ("profile-left", "profile-right", "sim-lowlight", "sim-warmcast", "shorthair-front-480p")],
    # No plan uploads anyone but the developer. Other people's faces (including the camera
    # fixtures, recorded for local Mirror testing) are never sent to a GPU: their consent covers
    # local use, not transmission. Hats are out of scope; glasses are untested by decision.
    # Q5: same session, same lighting, three angles, same style and seed.
    # Q5, style by style: same seed for all three angles, the developer's frames only.
    "angles": [(i, s, 0) for s in ("buzz", "cropfade", "curtains")
               for i in ("front-motionclip", "left34", "right34")],
}


def log(rec):
    GEN.mkdir(exist_ok=True)
    rec["t"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    with LOG.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec) + "\n")
    print(json.dumps(rec))


def client(space, anon):
    # anon: no token is sent, so ZeroGPU bills the unauthenticated per-IP quota.
    # This machine's uplink is ~0.5 Mbit/s: a 930 KB PNG takes 15-27 s, and httpx's default
    # timeout failed 3 uploads ("The write operation timed out", charged 0 s). Allow 120 s.
    return Client(space, token=False if anon else get_token(), verbose=False,
                  httpx_kwargs={"timeout": 120})


def quota_text(err):
    m = re.search(r"\(([\d.]+)s requested vs\. ([\d.]+)s left\)", err)
    r = re.search(r"Try again in ([\d:]+)", err)
    return {"left_s": float(m.group(2)) if m else None, "retry_in": r.group(1) if r else None}


def generate(c, space, inp, style, seed, steps=0, size=1024):
    rec = {"kind": "generate", "space": space, "input": inp, "style": style, "seed": seed}
    src = CAPS / f"{inp}.png"
    rec["upload_bytes"] = src.stat().st_size
    t0 = time.time()
    try:
        # submit + status polling instead of predict, to time each client-visible phase.
        job = c.submit(handle_file(str(src)), STYLES[style], seed, steps, size, api_name="/generate")
        seen = {}
        while not job.done():
            code = job.status().code.name
            seen.setdefault(code, round(time.time() - t0, 2))
            time.sleep(0.05)
        t_done = time.time()
        img_path, stats = job.result()
        rec["phases_first_seen_s"] = seen
        rec["result_fetch_s"] = round(time.time() - t_done, 2)
        rec["download_bytes"] = pathlib.Path(img_path).stat().st_size
        rec.update(ok=True, e2e_s=round(time.time() - t0, 2), **stats)
        out = GEN / space.split("/")[1] / f"{inp}__{style}__s{seed}.png"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(pathlib.Path(img_path).read_bytes())
        rec["out"] = str(out.relative_to(HERE))
    except Exception as e:
        rec.update(ok=False, e2e_s=round(time.time() - t0, 2), error=str(e)[:500], **quota_text(str(e)))
    log(rec)
    return rec


def probe(c, space, anon, seconds=None):
    # Must request more than is left but no more than the per-task maximum (300s on a free
    # account): 199 on `large` (x1.5 = 298), 149 on `xlarge` (x2 = 298).
    seconds = seconds or PROBE_S
    t0 = time.time()
    try:
        c.predict(seconds, api_name="/probe_quota")
        rec = {"left_s": "probe was granted a GPU: declared duration no longer exceeds quota"}
    except Exception as e:
        rec = {"error": str(e)[:500], **quota_text(str(e))}
    log({"kind": "probe", "space": space, "anon": anon, "declared_s": seconds,
         "e2e_s": round(time.time() - t0, 2), **rec})
    return rec.get("left_s") if isinstance(rec.get("left_s"), float) else None


def wait_running(space, t0, kind):
    api = HfApi()
    stage = None
    while stage != "RUNNING":
        time.sleep(5)
        stage = api.get_space_runtime(space).stage
        if stage in ("RUNTIME_ERROR", "BUILD_ERROR"):
            log({"kind": kind, "space": space, "ok": False, "stage": stage})
            raise SystemExit(stage)
    s = round(time.time() - t0, 1)
    log({"kind": kind, "space": space, "ok": True, "to_running_s": s})
    return s


def cold(space, plan):
    # Restart, then run a plan; its first generation is the cold one.
    t0 = time.time()
    HfApi().restart_space(space)
    time.sleep(10)
    wait_running(space, t0, "restart")
    c = client(space, anon=False)
    probe(c, space, False)
    for i, (inp, style, seed) in enumerate(PLANS[plan]):
        rec = generate(c, space, inp, style, seed)
        if i == 0:
            log({"kind": "cold", "space": space, "restart_to_first_image_s": round(time.time() - t0, 1),
                 "first_call_e2e_s": rec["e2e_s"]})
        probe(c, space, False)


def first(space):
    # Cold start is a restart: the container boots and loads weights, as after the 48h sleep.
    # The first generation after it is the cold one; the next two are warm.
    t0 = time.time()
    HfApi().restart_space(space)
    time.sleep(10)
    wait_running(space, t0, "restart")
    c = client(space, anon=False)
    probe(c, space, False)
    for i, (inp, style, seed) in enumerate(PLANS["first"]):
        rec = generate(c, space, inp, style, seed)
        if i == 0:
            log({"kind": "cold", "space": space, "restart_to_first_image_s": round(time.time() - t0, 1),
                 "first_call_e2e_s": rec["e2e_s"]})
        probe(c, space, False)


def studio_reading(c, space):
    """The Studio Space's quota_check: refused, and free, once the day has started."""
    t0 = time.time()
    r = c.predict(api_name="/quota_check")
    log({"kind": "studio-quota", "space": space, "e2e_s": round(time.time() - t0, 2), **r})
    return r.get("left_s") if r.get("outcome") == "refused-exceeded" else None


def studio(space, inp, style, seeds):
    """Seeds of one style on one input, through the Studio Space (server/app.py), which is what the
    app calls: generate(image, prompt, seed), same prompt text as the app (STYLES here = the app's).

    Identity must be "user" or nothing is sent. The quota is read before the first call and after
    every call, so each charge is read, not assumed. Stops on the first failure (no retry), and
    before any call that would start with less than 40 s left (30 s admission + the worst 10 s).
    """
    c = client(space, anon=False)
    who = c.predict(api_name="/identity")
    log({"kind": "studio-identity", "space": space, **who})
    if who.get("identity") != "user":
        log({"kind": "halt", "space": space, "why": f"identity {who}, not user; nothing sent"})
        return
    left = studio_reading(c, space)
    if left is None:
        # A grant is the day's first GPU call (spike doc section 3): it started the day, cost 1-2 s
        # and stated no seconds. The next reading is refused and states them.
        left = studio_reading(c, space)
    for seed in seeds:
        if left is not None and left < 40:
            log({"kind": "halt", "space": space, "why": "under 40 s left", "left_s": left, "seed": seed})
            break
        rec = {"kind": "generate", "space": space, "input": inp, "style": style, "seed": seed,
               "upload_bytes": (CAPS / f"{inp}.png").stat().st_size, "left_before_s": left}
        t0 = time.time()
        try:
            img_path = c.predict(handle_file(str(CAPS / f"{inp}.png")), STYLES[style], seed,
                                 api_name="/generate")
            out = GEN / space.split("/")[1] / f"{inp}__{style}__s{seed}.png"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(pathlib.Path(img_path).read_bytes())
            rec.update(ok=True, e2e_s=round(time.time() - t0, 2), out=str(out.relative_to(HERE)))
        except Exception as e:
            rec.update(ok=False, e2e_s=round(time.time() - t0, 2), error=str(e)[:500], **quota_text(str(e)))
        after = studio_reading(c, space)
        if left is not None and after is not None:
            rec["charged_s"] = round(left - after, 2)
        rec["left_after_s"] = after
        log(rec)
        left = after
        if not rec["ok"]:
            log({"kind": "halt", "space": space, "why": "a call failed", "seed": seed})
            break


def main():
    global PROBE_S
    cmd, space = sys.argv[1], sys.argv[2]
    PROBE_S = int(next((a.split("=")[1] for a in sys.argv if a.startswith("--probe=")), PROBE_S))
    anon = "--anon" in sys.argv
    if cmd == "first":
        first(space)
    elif cmd == "cold":
        cold(space, sys.argv[3])
    elif cmd == "wait":
        wait_running(space, time.time(), "build")
    elif cmd == "probe":
        probe(client(space, anon), space, anon)
    elif cmd == "plan":
        c = client(space, anon)
        for inp, style, seed in PLANS[sys.argv[3]]:
            if (CAPS / f"{inp}.png").exists():
                generate(c, space, inp, style, seed)
            probe(c, space, anon)
    elif cmd == "angles":
        # One style (3 angles) at a time. A style row is only started if its three calls fit:
        # 3 x the worst charge seen (10 s) + the 30 s the pre-check reserves. Any failure stops
        # the run: no automatic retry, and no half-filled row without asking.
        c = client(space, anon=False)
        for i, (inp, style, seed) in enumerate(PLANS["angles"]):
            if i % 3 == 0:
                left = probe(c, space, False)
                if left is not None and left < 60:
                    log({"kind": "halt", "space": space, "why": "quota below 60s before a style row",
                         "left_s": left, "style": style})
                    break
            if not generate(c, space, inp, style, seed)["ok"]:
                log({"kind": "halt", "space": space, "why": "a call failed", "style": style, "input": inp})
                break
        probe(c, space, False)
    elif cmd == "studio":
        spec = sys.argv[5]
        seeds = (list(range(int(spec.split("-")[0]), int(spec.split("-")[1]) + 1)) if "-" in spec
                 else [int(x) for x in spec.split(",")])
        studio(space, sys.argv[3], sys.argv[4], seeds)
    elif cmd == "drain":
        assert anon, "drain is for the unauthenticated quota only"
        c = client(space, True)
        probe(c, space, True)
        for i in range(30):
            rec = generate(c, space, "front", "buzz", 100 + i)
            probe(c, space, True)
            if not rec["ok"]:
                break


if __name__ == "__main__":
    main()
