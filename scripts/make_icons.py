"""Generate Ace's app icons (web favicon + Android launcher icons).

Run directly:  python scripts/make_icons.py
Everything is drawn procedurally with Pillow, so no binary design files are needed.
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
WEB_ASSETS = ROOT / "web" / "assets"
RES = ROOT / "android" / "res"

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\segoeuib.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
]

DARK = (27, 18, 8, 255)
MINT = (124, 232, 197, 255)
GRAD_TOP = (255, 212, 132)
GRAD_MID = (255, 178, 84)
GRAD_BOTTOM = (255, 118, 76)


def load_font():
    for candidate in FONT_CANDIDATES:
        if Path(candidate).exists():
            return candidate
    raise SystemExit("No bold system font found for the icon letter.")


def make_letter(height: int) -> Image.Image:
    """A tightly cropped, antialiased dark 'A'."""
    font_path = load_font()
    font = ImageFont.truetype(font_path, 900)
    tmp = Image.new("RGBA", (1400, 1400), (0, 0, 0, 0))
    d = ImageDraw.Draw(tmp)
    d.text((700, 700), "A", font=font, fill=DARK, anchor="mm")
    bbox = tmp.getbbox()
    letter = tmp.crop(bbox)
    w = max(1, round(letter.width * height / letter.height))
    return letter.resize((w, height), Image.LANCZOS)


def gradient(size: int) -> Image.Image:
    """Diagonal warm gradient matching the in-app brand mark."""
    small = Image.new("RGB", (64, 64))
    px = small.load()
    for y in range(64):
        for x in range(64):
            t = (x * 0.42 + y * 0.58) / 63.0
            if t < 0.45:
                k = t / 0.45
                c = tuple(round(GRAD_TOP[i] + (GRAD_MID[i] - GRAD_TOP[i]) * k) for i in range(3))
            else:
                k = (t - 0.45) / 0.55
                c = tuple(round(GRAD_MID[i] + (GRAD_BOTTOM[i] - GRAD_MID[i]) * k) for i in range(3))
            px[x, y] = c
    return small.resize((size, size), Image.BICUBIC).convert("RGBA")


def rounded_mask(size: int, radius_ratio: float = 0.225) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=round(size * radius_ratio), fill=255)
    return mask


def circle_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    return mask


def compose_badge(canvas_size: int, letter_h: int, color: tuple[int, int, int, int], dot: bool, dot_color) -> Image.Image:
    """Letter + optional status dot, centered on a transparent square."""
    layer = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    letter = make_letter(letter_h)
    lx = (canvas_size - letter.width) // 2 - round(canvas_size * 0.03)
    ly = (canvas_size - letter.height) // 2 - round(canvas_size * 0.015)
    layer.alpha_composite(letter, (lx, ly))
    if dot:
        r = round(canvas_size * 0.062)
        cx = lx + letter.width + round(r * 0.15)
        cy = ly + letter.height - round(r * 0.65)
        d = ImageDraw.Draw(layer)
        ring = round(canvas_size * 0.017)
        d.ellipse((cx - r - ring, cy - r - ring, cx + r + ring, cy + r + ring), fill=dot_color)
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=MINT)
    return layer


def make_launcher(size: int, shape: str) -> Image.Image:
    scale = 2
    big = size * scale
    base = gradient(big)
    badge = compose_badge(big, round(big * 0.56), DARK, True, DARK)
    base.alpha_composite(badge)
    # soft top highlight
    gloss = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gloss)
    gd.ellipse((-big * 0.25, -big * 0.9, big * 1.25, big * 0.42), fill=(255, 255, 255, 34))
    gloss = gloss.filter(ImageFilter.GaussianBlur(big * 0.035))
    base.alpha_composite(gloss)
    mask = rounded_mask(big) if shape == "square" else circle_mask(big)
    out = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    out.paste(base, (0, 0), mask)
    return out.resize((size, size), Image.LANCZOS)


def make_foreground(size: int) -> Image.Image:
    """Adaptive-icon foreground: 108dp canvas, art kept inside the 66dp safe zone."""
    scale = 2
    big = size * scale
    layer = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    # Soft translucent dark plate so the badge reads on any wallpaper.
    plate = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    pd = ImageDraw.Draw(plate)
    inset = round(big * 0.225)
    pd.rounded_rectangle((inset, inset, big - inset, big - inset), radius=round(big * 0.13), fill=(27, 18, 8, 36))
    layer.alpha_composite(plate)
    badge = compose_badge(big, round(big * 0.37), DARK, True, DARK)
    layer.alpha_composite(badge)
    return layer.resize((size, size), Image.LANCZOS)


def save(img: Image.Image, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "PNG", optimize=True)


def main():
    # Web favicon / touch icon
    save(make_launcher(192, "square"), WEB_ASSETS / "icon-192.png")
    save(make_launcher(512, "square"), WEB_ASSETS / "icon-512.png")

    densities = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}
    for name, factor in densities.items():
        folder = RES / f"mipmap-{name}"
        save(make_launcher(round(48 * factor), "square"), folder / "ic_launcher.png")
        save(make_launcher(round(48 * factor), "circle"), folder / "ic_launcher_round.png")
        save(make_foreground(round(108 * factor)), folder / "ic_launcher_foreground.png")
    print("Icons written to web/assets and android/res/mipmap-*")


if __name__ == "__main__":
    sys.exit(main())
