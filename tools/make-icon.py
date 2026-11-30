"""Build adaptive-icon PNGs from supplied artwork.

The artwork may contain extra elements (a wordmark, a watermark). We keep only the
largest connected non-white blob, which is the mark itself, then centre it inside the
adaptive-icon safe area on a pure-white background layer.

usage: make-icon.py <src> <outDir> <previewPng> [contentSize]
"""
import os
import sys
from collections import deque

import numpy as np
from PIL import Image, ImageDraw

SRC = sys.argv[1]
OUT_DIR = sys.argv[2]
PREVIEW = sys.argv[3]
CONTENT = int(sys.argv[4]) if len(sys.argv) > 4 else 320

MASTER = 432
DENSITIES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
BG = (255, 255, 255, 255)

img = Image.open(SRC).convert("RGB")
W, H = img.size

# ---- find the largest connected non-white blob on a downscaled copy ----
scale = 512 / max(W, H)
sw, sh = max(1, int(W * scale)), max(1, int(H * scale))
small = img.resize((sw, sh), Image.BILINEAR)
arr = np.asarray(small).astype(np.int16)
mask = np.max(255 - arr, axis=2) > 18

labels = np.zeros((sh, sw), dtype=np.int32)
best_area, best_box, cur = 0, None, 0
for y0 in range(sh):
    for x0 in range(sw):
        if not mask[y0, x0] or labels[y0, x0]:
            continue
        cur += 1
        q = deque([(y0, x0)])
        labels[y0, x0] = cur
        minx = maxx = x0
        miny = maxy = y0
        area = 0
        while q:
            y, x = q.popleft()
            area += 1
            if x < minx: minx = x
            if x > maxx: maxx = x
            if y < miny: miny = y
            if y > maxy: maxy = y
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= ny < sh and 0 <= nx < sw and mask[ny, nx] and not labels[ny, nx]:
                    labels[ny, nx] = cur
                    q.append((ny, nx))
        if area > best_area:
            best_area, best_box = area, (minx, miny, maxx, maxy)

if best_box is None:
    raise SystemExit("no artwork found (image looks blank)")

fx, fy = W / sw, H / sh
pad = int(round(0.02 * max(W, H)))
left = max(0, int(best_box[0] * fx) - pad)
top = max(0, int(best_box[1] * fy) - pad)
right = min(W, int((best_box[2] + 1) * fx) + pad)
bottom = min(H, int((best_box[3] + 1) * fy) + pad)

print(f"source {W}x{H}; largest blob area={best_area}px (downscaled); crop=({left},{top},{right},{bottom})")
if right - left < W * 0.15 or bottom - top < H * 0.15:
    raise SystemExit("crop looks too small - check the source image")

crop = img.crop((left, top, right, bottom))

# force the off-white sticker backdrop to exact #FFFFFF so it blends with the
# adaptive background layer instead of showing a visible square
crop_arr = np.asarray(crop).astype(np.uint8).copy()
crop_arr[np.all(crop_arr >= 244, axis=2)] = (255, 255, 255)
crop = Image.fromarray(crop_arr, "RGB")

ratio = CONTENT / max(crop.size)
new_size = (max(1, round(crop.width * ratio)), max(1, round(crop.height * ratio)))
resized = crop.resize(new_size, Image.LANCZOS)

canvas = Image.new("RGBA", (MASTER, MASTER), (255, 255, 255, 0))
pos = ((MASTER - new_size[0]) // 2, (MASTER - new_size[1]) // 2)
canvas.paste(resized.convert("RGBA"), pos)
print(f"mark {new_size} at {pos} on {MASTER}px canvas (content target {CONTENT})")

for name, size in DENSITIES.items():
    path = os.path.join(OUT_DIR, f"mipmap-{name}")
    os.makedirs(path, exist_ok=True)
    out = canvas.resize((size, size), Image.LANCZOS) if size != MASTER else canvas
    out.save(os.path.join(path, "ic_launcher_foreground.png"), "PNG", optimize=True)
    print("wrote", os.path.join(path, "ic_launcher_foreground.png"), out.size)


def mask_circle(size):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    r = size * 0.5
    d.ellipse((size / 2 - r, size / 2 - r, size / 2 + r, size / 2 + r), fill=255)
    return m


def mask_squircle(size, radius_ratio=0.30):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle((0, 0, size - 1, size - 1), radius=size * radius_ratio, fill=255)
    return m


def compose(mask_fn, backdrop, size=256):
    icon = Image.new("RGBA", (size, size), BG)
    icon.alpha_composite(canvas.resize((size, size), Image.LANCZOS))
    masked = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    masked.paste(icon, (0, 0), mask_fn(size))
    base = Image.new("RGBA", (size, size), backdrop)
    base.alpha_composite(masked)
    return base


tiles = [
    compose(mask_circle, (28, 32, 40, 255)),
    compose(mask_squircle, (28, 32, 40, 255)),
    compose(mask_circle, (232, 236, 245, 255)),
    compose(mask_squircle, (232, 236, 245, 255)),
]
pad = 24
sheet = Image.new("RGBA", (len(tiles) * 256 + pad * (len(tiles) + 1), 256 + pad * 2), (58, 60, 66, 255))
for i, tile in enumerate(tiles):
    sheet.alpha_composite(tile, (pad + i * (256 + pad), pad))
os.makedirs(os.path.dirname(PREVIEW), exist_ok=True)
sheet.save(PREVIEW, "PNG")
print("preview:", PREVIEW, sheet.size)
