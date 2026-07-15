#!/usr/bin/env python3
"""Generate all PNG/ICO favicons FROM favicon.svg so every icon is identical.

Renders the SVG with resvg-py (preserves transparency, unlike qlmanage),
then composes every required size on a square canvas.

Run from repo root:  python3 scripts/gen-icons.py
"""
import os
import sys

import resvg_py
from PIL import Image

SVG = "public/favicon.svg"
OUT = "public"

TARGETS = {
    "icon-512.png": 512,
    "icon-192.png": 192,
    "apple-touch-icon.png": 180,
}


def render_svg(svg_string: str, size: int) -> Image.Image:
    """Render SVG with resvg (transparency preserved) onto a square canvas."""
    # Render preserving aspect ratio, then center on a square transparent canvas.
    png = resvg_py.svg_to_bytes(svg_string=svg, width=size, height=size)
    img = Image.open(io.BytesIO(png)).convert("RGBA")
    w, h = img.size
    if w == size and h == size:
        return img
    # Center the non-square render on a square transparent canvas.
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.paste(img, ((size - w) // 2, (size - h) // 2), img)
    return canvas


if __name__ == "__main__":
    import io

    if not os.path.isfile(SVG):
        print(f"✗ {SVG} not found (run from repo root)", file=sys.stderr)
        sys.exit(1)

    with open(SVG, encoding="utf-8") as f:
        svg = f.read()

    # High-res source render, downsampled for crispness.
    big = render_svg(svg, 1024)

    for name, size in TARGETS.items():
        big.resize((size, size), Image.LANCZOS).save(f"{OUT}/{name}")

    # Multi-resolution .ico for Google + legacy browsers.
    big.resize((256, 256), Image.LANCZOS).save(
        f"{OUT}/favicon.ico",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    print("✓ icon-512.png, icon-192.png, apple-touch-icon.png, favicon.ico")
    print("✓ All icons regenerated from favicon.svg")
