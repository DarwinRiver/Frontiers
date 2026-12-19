"""Render the pictures the Frontiers pages show.

    tools/render/.venv/bin/python tools/render/frontiers.py            # everything
    tools/render/.venv/bin/python tools/render/frontiers.py drones     # or bodies, headers
    tools/render/.venv/bin/python tools/render/frontiers.py --draft    # quick, low quality, to check a layout

Writes WebP files to src/ui/img/, which the build copies to the site.
Built on the Ex Machinis render toolkit (exm_render, MIT licence): see README.md.
"""

from __future__ import annotations

import argparse
import sys
import tempfile
from dataclasses import replace
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bpy  # noqa: E402

import render  # noqa: E402
from exm_render import asteroid, drone_presets, materials, planet, scene, scenes  # noqa: E402
from exm_render.drone import DroneParams, Mount as M  # noqa: E402
from exm_render.planet import PlanetParams  # noqa: E402
from exm_render.scenes import El, HeaderScene  # noqa: E402

OUT = HERE.parents[1] / "src" / "ui" / "img"

# Frontiers' drone kinds that Ex Machinis has no layout for.
EXTRA = {
    # Makes parts: a press and a reactor amidships.
    "manufacturer": DroneParams(
        name="Manufacturer", seed=21, bays=4, engines=1, engine_size=1.0, bow="dock",
        mounts=[
            M("tank", 0, "top"), M("tank", 0, "bottom"),
            M("module", 1, "top", span=2), M("module", 1, "bottom", span=2, foil=True),
            M("radiator", 1, "port", span=2), M("sensor", 3, "starboard"), M("dish", 3, "top"),
        ],
    ),
    # Builds modules and hulls: a long frame with a grapple to hold the work.
    "assembler": DroneParams(
        name="Assembler", seed=22, bays=5, engines=2, engine_size=0.9, bow="grapple",
        mounts=[
            M("tank", 0, "top"), M("tank", 0, "bottom"),
            M("module", 1, "port", span=2), M("module", 1, "starboard", span=2, foil=True),
            M("cargo", 3, "top", span=2), M("radiator", 3, "bottom", span=2), M("dish", 4, "port"),
        ],
    ),
    # A small prospector: one sensor-laden bay and a drill.
    "prospector": DroneParams(
        name="Prospector", seed=23, bays=3, engines=1, engine_size=0.85, bow="drill",
        mounts=[
            M("tank", 0, "top", foil=True), M("tank", 0, "bottom", foil=True),
            M("sensor", 1, "port"), M("sensor", 1, "starboard"), M("dish", 2, "top"), M("solar", 2, "bottom"),
        ],
    ),
    # A station: no engine worth the name, big radiators and solar wings, a dock at each end of its work.
    "station": DroneParams(
        name="Station", seed=24, bays=6, engines=1, engine_size=0.5, bow="dock", core_tanks=[0, 1],
        mounts=[
            M("solar", 0, "port", span=2), M("solar", 0, "starboard", span=2),
            M("module", 2, "top", span=2), M("module", 2, "bottom", span=2, foil=True),
            M("radiator", 2, "port", span=2), M("radiator", 2, "starboard", span=2),
            M("cargo", 4, "top", span=2), M("cargo", 4, "bottom", span=2), M("dish", 5, "port"), M("sensor", 5, "starboard"),
        ],
    ),
}

# File name -> layout (an Ex Machinis preset name or one of EXTRA)
DRONES = {
    "explorer": "surveyor", "miner": "miner", "refiner": "refinery", "manufacturer": "manufacturer",
    "assembler": "assembler", "transporter": "hauler", "prospector": "prospector", "station": "station",
    "drone": "mosquito",
}


def _p(**kw):
    return PlanetParams(**kw)


# Body kind (as in src/engine/world.ts, spaces as dashes) -> one element for each variant
BODIES: dict[str, list[El]] = {
    "metallic-asteroid": [El("asteroid", (0, 0), 10, 0.8, "m-type", seed=s) for s in (3, 8, 13)],
    "carbonaceous-asteroid": [El("asteroid", (0, 0), 10, 0.8, "c-type", seed=s) for s in (4, 9, 14)],
    "comet": [El("asteroid", (0, 0), 10, 0.8, "encke", seed=s) for s in (5, 10, 15)],
    "rocky-moon": [El("moon", (0, 0), 10, 0.82, w, seed=s) for s, w in ((6, "basaltic"), (11, "stony"), (16, "ceres"))],
    "icy-moon": [El("planet", (0, 0), 10, 0.82, _p(name=f"icy {s}", kind="ice", seed=s)) for s in (7, 12, 17)],
    "rocky-planet": [
        El("planet", (0, 0), 10, 0.8, _p(name="red", kind="rocky", seed=6, atmosphere=(0.9, 0.6, 0.45), atmosphere_strength=1.0)),
        El("planet", (0, 0), 10, 0.8, _p(name="lava", kind="lava", seed=4)),
        El("planet", (0, 0), 10, 0.8, _p(name="dry", kind="rocky", seed=18)),
    ],
    "gas-giant": [
        El("planet", (0, 0), 10, 0.5, _p(name="ringed", kind="gas", seed=8, rings=(1.25, 2.1), tilt=24, oblate=0.93)),
        El("planet", (0, 0), 10, 0.8, _p(name="banded", kind="gas", seed=5, oblate=0.94)),
        El("planet", (0, 0), 10, 0.8, _p(name="ice giant", kind="gas", seed=19, palette=[
            (0.35, 0.6, 0.75), (0.45, 0.7, 0.82), (0.3, 0.55, 0.72), (0.5, 0.75, 0.85), (0.4, 0.62, 0.78)], oblate=0.95)),
    ],
}

# Wide headers: the page title sits on the left, so subjects go on the right.
HEADERS = [
    HeaderScene("colony", "The run screen", [
        El("planet", (0.76, -0.05), 400, 0.72, _p(name="Ringed giant", kind="gas", seed=8, rings=(1.25, 2.3), tilt=24, oblate=0.93)),
        El("drone", (0.38, 0.3), 45, 0.4, "miner", seed=14, rotation=(15, 0, -20)),
        El("drone", (0.52, -0.35), 70, 0.3, "hauler", seed=13, rotation=(12, 0, 195), firing=True),
        El("field", (0.45, 0.0), 90, 0.16, seed=7, count=12, spread=(0.25, 0.8)),
    ], sun=(70, 20)),
    HeaderScene("workshop", "The workshop", [
        El("moon", (0.8, -2.2), 250, 2.4, "basaltic", seed=51),
        El("drone", (0.5, 0.35), 45, 0.5, "refinery", seed=15, rotation=(18, 0, 210)),
        El("drone", (0.72, 0.55), 70, 0.3, "surveyor", seed=16, rotation=(10, 0, 160)),
    ], sun=(85, 25)),
    # The deck: a convoy of companies, one drone each, arriving at a new system
    HeaderScene("deck", "The deck", [
        El("planet", (0.92, 0.1), 300, 0.9, _p(name="Blue world", kind="ice", seed=21, tilt=12)),
        El("drone", (0.42, 0.42), 40, 0.42, "surveyor", seed=31, rotation=(12, 0, 200), firing=True),
        El("drone", (0.54, 0.0), 50, 0.42, "miner", seed=32, rotation=(14, 0, 195), firing=True),
        El("drone", (0.63, -0.45), 60, 0.4, "refinery", seed=33, rotation=(10, 0, 190), firing=True),
        El("drone", (0.73, 0.45), 75, 0.36, "hauler", seed=34, rotation=(12, 0, 205), firing=True),
    ], sun=(75, 20)),
]


# The other pages' headers are Ex Machinis's own scenes, renamed for the page each heads
HEADERS += [replace(scenes.SCENES[exm], name=page) for page, exm in
            (("economy", "default"), ("market", "market"), ("drones", "spacecraft"),
             ("diagnostics", "locations"), ("learn", "learn"), ("about", "about"))]


def save(sc, out: Path, quality: int) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        png = Path(tmp) / "frame.png"
        sc.render.filepath = str(png)
        bpy.ops.render.render(write_still=True)
        render.fade_left(png, out, quality)
    print(f"wrote {out.relative_to(HERE.parents[1])}")


def shot_args(kind: str, a, out: Path, extra: list[str] = ()) -> "argparse.Namespace":
    # Rendered at twice the size, as the subject is cropped out of the frame afterwards
    return render.parse([kind, "x", "--background", "transparent", "--width", str(2 * a.size), "--height", str(2 * a.size),
                         "--samples", str(a.samples), "--fill", "0.9", "--out", str(out), *extra])


def webp(png: Path, out: Path, size: int, quality: int) -> None:
    """Crop to the subject, square it up with a little margin, and save it at size x size."""
    from PIL import Image

    im = Image.open(png).convert("RGBA")
    left, top, right, bottom = im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox() or (0, 0, *im.size)
    side = int(max(right - left, bottom - top) * 1.06)
    square = Image.new("RGBA", (side, side))
    square.paste(im.crop((left, top, right, bottom)), ((side - (right - left)) // 2, (side - (bottom - top)) // 2))
    out.parent.mkdir(parents=True, exist_ok=True)
    square.resize((size, size), Image.LANCZOS).save(out, "WEBP", quality=quality, alpha_quality=90)
    png.unlink()
    print(f"wrote {out.relative_to(HERE.parents[1])}")


def drones(a) -> None:
    drone_presets.PRESETS.update(EXTRA)
    for name, preset in DRONES.items():
        out = OUT / "drones" / f"{name}.webp"
        args = shot_args("drone", a, out.with_suffix(".png"), ["--exposure", "0.7"])
        render.render_drone(preset, args)
        webp(args.out, out, a.size, a.quality)


def bodies(a) -> None:
    for kind, els in BODIES.items():
        for i, el in enumerate(els):
            out = OUT / "bodies" / f"{kind}-{i}.webp"
            args = shot_args("asteroid", a, out.with_suffix(".png"))
            if el.kind == "asteroid":
                args.seed = el.seed
                render.render_asteroid(el.what, args)
            else:
                sc = scene.reset()
                if el.kind == "moon":
                    params, surf = planet.moon(f"moon {el.seed}", el.seed, el.what)
                    obj = asteroid.build(params)
                    obj.data.materials.append(materials.make(params.name, materials.SURFACES[surf], el.seed))
                    albedo, radius = sum(materials.SURFACES[surf].albedo) / 3, 1.0
                else:
                    args.phase = 50.0
                    root = planet.build(el.what, scenes._sun_dir(args.phase, args.sun_elevation))
                    albedo = {"ice": 0.75, "gas": 0.45}.get(el.what.kind, 0.3)
                    radius = el.what.rings[1] if el.what.rings else 1.04
                render.shoot(sc, args, el.kind, el.seed, albedo, radius)
            webp(args.out, out, a.size, a.quality)


def headers(a) -> None:
    for hs in HEADERS:
        if a.only and hs.name not in a.only:
            continue
        scenes.WIDTH, scenes.HEIGHT = 2400, 480
        sc = scenes.build(hs)
        sc.cycles.samples = a.samples
        sc.render.resolution_percentage = 50 if a.draft else 100
        sc.render.image_settings.file_format, sc.render.image_settings.color_mode = "PNG", "RGB"
        save(sc, OUT / "headers" / f"{hs.name}.webp", a.quality)


def main(argv: list[str]) -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("what", nargs="*", choices=("drones", "bodies", "headers", []), default=[])
    p.add_argument("--draft", action="store_true", help="few samples, to check a layout")
    p.add_argument("--size", type=int, default=256, help="drone and body pictures, pixels square")
    p.add_argument("--only", nargs="*", default=[], help="headers: just these pages")
    p.add_argument("--quality", type=int, default=80, help="WebP quality, 0-100")
    a = p.parse_args(argv)
    for what in a.what or ["drones", "bodies", "headers"]:
        a.samples = 12 if a.draft else (64 if what == "headers" else 48)
        {"drones": drones, "bodies": bodies, "headers": headers}[what](a)


if __name__ == "__main__":
    main(sys.argv[1:])
