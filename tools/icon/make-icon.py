#!/usr/bin/env python3
"""The Marketplace icon (media/icon.png, 128x128): the activity-bar glyph —
three tiles and a lens — in the tab's group colours on a dark square.
Drawn at 8x and scaled down for smooth edges. Run: python3 tools/icon/make-icon.py"""
import colorsys
from PIL import Image, ImageDraw

S = 8                      # supersampling
N = 128 * S
u = N / 24                 # the SVG's 24-unit grid

def hsl(h, s, l):
    r, g, b = colorsys.hls_to_rgb(h / 360, l, s)
    return (round(r * 255), round(g * 255), round(b * 255), 255)

img = Image.new("RGBA", (N, N), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([0, 0, N - 1, N - 1], radius=int(5 * u), fill=(30, 38, 52, 255))

def tile(x, y, w, h, hue):
    box = [x * u, y * u, (x + w) * u, (y + h) * u]
    d.rounded_rectangle(box, radius=int(1.1 * u), fill=hsl(hue, .62, .60))

tile(3.2, 4.2, 7.6, 5.6, 210)   # group hues as the tab uses them (hsl h 62% 60%)
tile(13.2, 4.2, 7.6, 5.6, 140)
tile(3.2, 13.0, 7.6, 5.6, 35)

# The lens over a fourth tile: the tile shows through its glass.
tile(13.2, 13.0, 7.6, 5.6, 280)
cx, cy, r = 16.6 * u, 15.4 * u, 4.1 * u
glass = Image.new("RGBA", (N, N), (0, 0, 0, 0))
ImageDraw.Draw(glass).ellipse([cx - r, cy - r, cx + r, cy + r], fill=(235, 240, 246, 70))
img.alpha_composite(glass)
light = (235, 240, 246, 255)
d.line([cx + r * .7, cy + r * .7, 21.6 * u, 20.6 * u], fill=light, width=int(2.2 * u))
d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=light, width=int(1.4 * u))

img.resize((128, 128), Image.LANCZOS).save("media/icon.png", optimize=True)
print("media/icon.png")
