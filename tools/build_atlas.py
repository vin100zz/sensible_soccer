"""Assemble l'atlas de sprites du jeu à partir des sprites découpés.

Usage : python tools/build_atlas.py <dossier_public>

Produit atlas.png + atlas.json (cadres, ancre aux pieds) dans <dossier_public>.
L'équipe B et son gardien sont obtenus en recolorant l'équipe A et le gardien jaune.

Sur les planches générées, chaque colonne est un joueur différent (cheveux, peau) :
la variante v se retrouve en colonne v pour face/dos/droite et en colonne 7 - v pour gauche.
"""
import colorsys
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

SPRITES = Path("assets/sprites")
PLAYER_SCALE = 0.6
BALL_SCALE = 0.26
FLAG_SCALE = 0.42


def load(sheet, r, c):
    prefix = "rouge_" if sheet == "rouges" else "divers_"
    return Image.open(SPRITES / sheet / f"{prefix}r{r}c{c}.png").convert("RGBA")


def scaled(img, s):
    return img.resize((max(1, round(img.width * s)), max(1, round(img.height * s))), Image.LANCZOS)


def shift_hue(img, hue_test, new_hue, min_sat):
    """Recolore les pixels dont la teinte passe hue_test (degrés) et assez saturés."""
    a = np.array(img).astype(float) / 255
    rgb = a[..., :3]
    mx, mn = rgb.max(-1), rgb.min(-1)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    hsv = np.vectorize(colorsys.rgb_to_hsv, otypes=[float, float, float])
    h, s, v = hsv(rgb[..., 0], rgb[..., 1], rgb[..., 2])
    mask = hue_test(h * 360) & (sat > min_sat) & (a[..., 3] > 0)
    back = np.vectorize(colorsys.hsv_to_rgb, otypes=[float, float, float])
    nr, ng, nb = back(np.full_like(h, new_hue / 360), s, v)
    out = rgb.copy()
    out[mask] = np.stack([nr, ng, nb], -1)[mask]
    a[..., :3] = out
    return Image.fromarray((a * 255).round().astype(np.uint8), "RGBA")


def to_blue(img):
    return shift_hue(img, lambda h: (h > 338) | (h < 12), 216, 0.55)


def to_pink(img):
    return shift_hue(img, lambda h: (h > 38) & (h < 68), 322, 0.45)


def main():
    out_dir = Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    frames = {}  # nom -> (image, ancre)

    def add(name, img, anchor="feet"):
        frames[name] = (img, anchor)

    for team, recolor in (("A", None), ("B", to_blue)):
        def prep(r, c, s=PLAYER_SCALE):
            img = scaled(load("rouges", r, c), s)
            return recolor(img) if recolor else img

        for v in range(4):
            add(f"{team}_v{v}_down", prep(0, v))
            add(f"{team}_v{v}_up", prep(0, 4 + v))
            add(f"{team}_v{v}_right", prep(1, v))
            add(f"{team}_v{v}_left", prep(1, 7 - v))
        add(f"{team}_slide_right", prep(2, 4), "center")
        add(f"{team}_slide_down", prep(2, 5), "center")
        add(f"{team}_fall", prep(2, 6), "center")
        add(f"{team}_celebrate0", prep(3, 0))
        add(f"{team}_celebrate1", prep(3, 1))

    for team, recolor in (("A", None), ("B", to_pink)):
        def prep_gk(r, c):
            img = scaled(load("divers", r, c), PLAYER_SCALE)
            return recolor(img) if recolor else img

        add(f"gk{team}_down", prep_gk(0, 0))
        add(f"gk{team}_up", prep_gk(0, 1))
        add(f"gk{team}_diveL", prep_gk(0, 2), "center")
        add(f"gk{team}_diveR", prep_gk(0, 3), "center")
        add(f"gk{team}_catch", prep_gk(0, 4))

    for i in range(4):
        add(f"ball{i}", scaled(load("divers", 2, i), BALL_SCALE), "center")
    add("flag", scaled(load("divers", 2, 4), FLAG_SCALE))

    # rangement en étagères
    pad, width = 2, 1024
    order = sorted(frames, key=lambda n: -frames[n][0].height)
    x = y = shelf = 0
    rects = {}
    for name in order:
        img = frames[name][0]
        if x + img.width + pad > width:
            x, y, shelf = 0, y + shelf + pad, 0
        rects[name] = (x, y)
        x += img.width + pad
        shelf = max(shelf, img.height)
    height = y + shelf
    atlas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    meta = {}
    for name, (img, anchor) in frames.items():
        ax, ay = rects[name]
        atlas.alpha_composite(img, (ax, ay))
        if anchor == "feet":
            pivot = (img.width / 2, img.height - 3)
        else:
            pivot = (img.width / 2, img.height / 2)
        meta[name] = {"x": ax, "y": ay, "w": img.width, "h": img.height, "px": round(pivot[0], 1), "py": round(pivot[1], 1)}
    atlas.save(out_dir / "atlas.png", optimize=True)
    (out_dir / "atlas.json").write_text(json.dumps({"scale": PLAYER_SCALE, "frames": meta}, indent=1))
    print(f"{len(meta)} cadres, atlas {width}x{height}")


if __name__ == "__main__":
    main()
