"""Extract clean Ace sprite frames from the 9 source sheets.

    python scripts/extract_sprites.py

Every source sheet (except standing.jpg) is a horizontal lineup of N poses on
black. Slicing the sheet on a fixed pixel grid cuts into neighbouring poses, so
instead we:

  1. inpaint the small watermark sparkle that sits in the same spot on every sheet,
  2. find the connected components of non-black artwork (clothes are dark, so a
     low brightness threshold is used),
  3. assign every component to the nearest slot centre and erase components that
     belong to the other poses,
  4. crop every frame into a shared, slot-centred box so the pose stays centred
     and the vertical motion (jump / flip arcs) is preserved,
  5. write compact RGBA WebP frames plus web/assets/frames.js.

The web app draws the frames with mix-blend-mode: screen over a near-black stage,
so the black backdrop of the artwork disappears. Requires Pillow, numpy, scipy
and opencv-python (cv2).
"""
from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "assets" / "frames"
OUT.mkdir(parents=True, exist_ok=True)

# frames: number of poses on the sheet. neutral: pose used to measure standing height (refH).
SHEETS = {
    "wave":      dict(file="waving.jpg",    frames=8, neutral=0),
    "highfive":  dict(file="high five.jpg", frames=7, neutral=0),
    "shoot":     dict(file="shooting.jpg",  frames=7, neutral=0),
    "walk":      dict(file="walking.jpg",   frames=8, neutral=0),
    "jump":      dict(file="jump.jpg",      frames=8, neutral=7),
    "angry":     dict(file="angry.jpg",     frames=8, neutral=0),
    "frontflip": dict(file="frontflip.jpg", frames=8, neutral=0),
    "backflip":  dict(file="backflip.jpg",  frames=8, neutral=7),
}

INK_THRESHOLD = 10     # 0-255; anything brighter counts as artwork (clothes are ~25-60)
MIN_COMPONENT_AREA = 5000
MARGIN = 6             # padding around the shared crop box
# Where the four-point watermark sparkle lives on the 1344x756 sheets.
WM_BOX = (1192, 604, 1256, 668)  # x0, y0, x1, y1


def remove_watermark(sheets: dict[str, np.ndarray]) -> None:
    """Inpaint the recurring bottom-right sparkle on every sheet (in place)."""
    x0, y0, x1, y1 = WM_BOX
    ref = sheets["waving.jpg"]
    lum = ref[y0:y1, x0:x1].max(axis=2)
    mask = np.zeros(ref.shape[:2], dtype=np.uint8)
    shape = (lum > 8).astype(np.uint8) * 255
    shape = cv2.dilate(shape, np.ones((9, 9), np.uint8), iterations=1)
    mask[y0:y1, x0:x1] = shape
    for name, rgb in list(sheets.items()):
        sheets[name] = cv2.inpaint(rgb, mask, 5, cv2.INPAINT_TELEA)


def ink_mask(rgb: np.ndarray) -> np.ndarray:
    """Binary mask of non-black artwork with JPEG speckle removed."""
    ink = rgb.astype(np.int16).max(2) > INK_THRESHOLD
    ink = ndimage.binary_opening(ink, structure=np.ones((2, 2), dtype=bool))
    return ink


def label_sheet(rgb: np.ndarray):
    """Label artwork and return (labels, component id per slot)."""
    labels, n = ndimage.label(ink_mask(rgb), structure=np.ones((3, 3), dtype=bool))
    if n == 0:
        raise SystemExit("no artwork found")
    areas = ndimage.sum(np.ones_like(labels), labels, index=np.arange(1, n + 1))
    candidates = [(int(areas[i - 1]), i) for i in range(1, n + 1) if areas[i - 1] >= MIN_COMPONENT_AREA]
    return labels, n, candidates


def extract_standing() -> dict:
    rgb = np.asarray(Image.open(ROOT / "standing.jpg").convert("RGB"))
    labels, n, candidates = label_sheet(rgb)
    if not candidates:
        raise SystemExit("standing.jpg: no character found")
    _, main_id = max(candidates)
    sl = ndimage.find_objects(labels)[main_id - 1]
    H, W = rgb.shape[:2]
    y0, y1 = max(0, sl[0].start - 4), min(H, sl[0].stop + 4)
    x0, x1 = max(0, sl[1].start - 4), min(W, sl[1].stop + 4)
    crop = rgb[y0:y1, x0:x1]
    idle = np.dstack([crop, np.full(crop.shape[:2], 255, dtype=np.uint8)])
    Image.fromarray(idle, "RGBA").save(OUT / "idle.webp", "WEBP", quality=92, method=6)
    return dict(frames=["idle.webp"], w=int(x1 - x0), h=int(y1 - y0), refH=int(sl[0].stop - sl[0].start))


def extract_sheet(name: str, cfg: dict, rgb: np.ndarray) -> dict:
    count = cfg["frames"]
    H, W = rgb.shape[:2]
    labels, n, candidates = label_sheet(rgb)
    if len(candidates) < count:
        raise SystemExit(f"{name}: expected {count} characters, found only {len(candidates)} large components")
    top = sorted(sorted(candidates, reverse=True)[:count])
    if top[0][0] < top[-1][0] * 0.35:
        raise SystemExit(f"{name}: component areas look suspicious: {[a for a, _ in top]}")
    objects = ndimage.find_objects(labels)
    boxes = sorted((objects[cid - 1] for _, cid in top), key=lambda sl: (sl[1].start + sl[1].stop) / 2.0)
    if len(boxes) != count:
        raise SystemExit(f"{name}: expected {count} big poses, got {len(boxes)}")

    # Assign each connected component (big pose or small detached detail) to the
    # nearest slot centre, so neighbouring poses can be punched out cleanly.
    centres = [(i + 0.5) * W / count for i in range(count)]
    slot_masks = []
    for i, cx in enumerate(centres):
        lo, hi = (centres[i - 1] + cx) / 2.0, (cx + centres[i + 1]) / 2.0 if i + 1 < count else 1e9
        if i == 0:
            lo = -1e9
        keep = np.zeros((H, W), dtype=bool)
        for cid, sl in enumerate(objects, start=1):
            ccx = (sl[1].start + sl[1].stop - 1) / 2.0
            if lo <= ccx < hi:
                keep |= labels == cid
        slot_masks.append(keep)

    xs0 = [b[1].start for b in boxes]
    xs1 = [b[1].stop - 1 for b in boxes]
    ys0 = [b[0].start for b in boxes]
    ys1 = [b[0].stop - 1 for b in boxes]
    if min(xs1[i] - xs0[i] for i in range(count)) < 60:
        raise SystemExit(f"{name}: a detected pose is suspiciously small")

    # Shared slot-centred horizontal box + shared vertical box.
    half = max(max(abs(xs0[i] - centres[i]), abs(xs1[i] - centres[i])) for i in range(count))
    half = int(np.ceil(half)) + MARGIN
    uy0 = max(0, min(ys0) - MARGIN)
    uy1 = min(H, max(ys1) + 1 + MARGIN)
    uw, uh = half * 2, uy1 - uy0

    d = OUT / name
    d.mkdir(parents=True, exist_ok=True)
    for old in d.glob("*.webp"):
        old.unlink()

    files = []
    for i in range(count):
        cx = centres[i]
        left = int(round(cx)) - half
        right = left + uw
        canvas = np.zeros((uh, uw, 4), dtype=np.uint8)
        sx0, sx1 = max(0, left), min(W, right)
        sy0, sy1 = uy0, uy1
        if sx1 > sx0:
            dx0 = sx0 - left
            patch = rgb[sy0:sy1, sx0:sx1].copy()
            others = np.zeros((H, W), dtype=bool)
            for j in range(count):
                if j != i:
                    others |= slot_masks[j]
            others = ndimage.binary_dilation(others, structure=np.ones((3, 3), dtype=bool), iterations=2)
            alpha = np.where(others[sy0:sy1, sx0:sx1], 0, 255).astype(np.uint8)
            patch[alpha == 0] = 0
            canvas[0:sy1 - sy0, dx0:dx0 + (sx1 - sx0)] = np.dstack([patch, alpha])
        fn = f"f{i}.webp"
        Image.fromarray(canvas, "RGBA").save(d / fn, "WEBP", quality=90, method=6)
        files.append(f"{name}/{fn}")

    ref_h = int(ys1[cfg["neutral"]] - ys0[cfg["neutral"]] + 1)
    print(f"{name:9s} frames={count} crop={uw}x{uh} refH={ref_h}")
    return dict(frames=files, w=uw, h=uh, refH=ref_h)


def main():
    sheets = {}
    for cfg in SHEETS.values():
        if cfg["file"] not in sheets:
            sheets[cfg["file"]] = np.asarray(Image.open(ROOT / cfg["file"]).convert("RGB")).copy()
    remove_watermark(sheets)

    manifest = {"idle": extract_standing()}
    for name, cfg in SHEETS.items():
        manifest[name] = extract_sheet(name, cfg, sheets[cfg["file"]])

    (ROOT / "web" / "assets" / "frames.js").write_text(
        "window.ACE_FRAMES = " + json.dumps(manifest) + ";\n", encoding="utf-8"
    )
    total = sum(p.stat().st_size for p in OUT.rglob("*.webp"))
    print(f"Wrote {sum(len(v['frames']) for v in manifest.values())} frames, {total/1024:.0f} KB total")


if __name__ == "__main__":
    main()
