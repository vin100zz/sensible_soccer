"""Assemble l'atlas de sprites du jeu à partir des sprites découpés.

Usage : python tools/build_atlas.py <dossier_public>

Produit dans <dossier_public> :
- atlas.png : les sprites, tenue d'origine (maillot et chaussettes rouges, short blanc ;
  gardien jaune) ;
- atlas_kit.png : au même endroit, les zones de la tenue (rouge = maillot, vert = short,
  bleu = chaussettes), que le jeu recolore aux couleurs de chaque club ;
- atlas.json : cadres, ancres, boîte du maillot (pour les motifs) et luminances de référence.

Sur les planches, chaque colonne est un joueur différent (cheveux, peau) : la variante v
se retrouve en colonne v pour face/dos/droite et en colonne 7 - v pour gauche. Les poses
rares n'existent que pour une apparence : elles sont recolorées (peau, cheveux) pour que
chaque joueur garde la même allure quand il tacle, tombe ou fête un but.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from sprite_colors import Looks, kit_masks, lum, red_mask, white_mask, yellow_mask  # noqa: E402

SPRITES = Path("assets/sprites")
PLAYER_SCALE = 0.6
BALL_SCALE = 0.26
FLAG_SCALE = 0.42

# pose -> (ligne, colonne, apparence d'origine) ; plusieurs sources : on prend celle
# de la bonne apparence si elle existe, sinon la première, recolorée
POSES = {
    "slide_right": [(2, 4, 0)],
    "slide_down": [(2, 5, 1)],
    "fall": [(2, 6, 3)],
    "celebrate0": [(3, 0, 0), (3, 1, 1)],
}
# cheveux noirs des deux côtés : on ne touche pas aux cheveux
DARK_HAIR = {1, 3}


def load(sheet, r, c):
    prefix = "rouge_" if sheet == "rouges" else "divers_"
    return np.array(Image.open(SPRITES / sheet / f"{prefix}r{r}c{c}.png").convert("RGBA"))


def scaled(arr, s, resample=Image.LANCZOS):
    img = Image.fromarray(arr)
    return img.resize((max(1, round(img.width * s)), max(1, round(img.height * s))), resample)


def scaled_mask(mask, s):
    img = Image.fromarray((mask * 255).astype(np.uint8), "L")
    img = img.resize((max(1, round(img.width * s)), max(1, round(img.height * s))), Image.BILINEAR)
    return np.array(img) >= 110


def main():
    out_dir = Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    frames = {}  # nom -> (image, masque kit RGB, ancre)

    def add(name, arr, gk=False, anchor="feet", s=PLAYER_SCALE, kit=True):
        img = scaled(arr, s)
        m = np.zeros((img.height, img.width, 3), np.uint8)
        if kit:
            for ch, mask in enumerate(kit_masks(arr, gk)):
                m[..., ch] = np.where(scaled_mask(mask, s), 255, 0)
        frames[name] = (img, Image.fromarray(m, "RGB"), anchor)

    faces = [load("rouges", 0, v) for v in range(4)]
    looks = Looks(faces)

    def look(arr, src, dst):
        if src == dst:
            return arr
        if src in DARK_HAIR and dst in DARK_HAIR:
            return looks.recolor_skin(arr, src, dst)
        return looks.recolor(arr, src, dst)

    for v in range(4):
        add(f"v{v}_down", load("rouges", 0, v))
        add(f"v{v}_up", load("rouges", 0, 4 + v))
        add(f"v{v}_right", load("rouges", 1, v))
        add(f"v{v}_left", load("rouges", 1, 7 - v))
        for pose, sources in POSES.items():
            r, c, src = next((s for s in sources if s[2] == v), sources[0])
            anchor = "feet" if pose.startswith("celebrate") else "center"
            add(f"v{v}_{pose}", look(load("rouges", r, c), src, v), anchor=anchor)

    add("gk_down", load("divers", 0, 0), gk=True)
    add("gk_up", load("divers", 0, 1), gk=True)
    add("gk_diveL", load("divers", 0, 2), gk=True, anchor="center")
    add("gk_diveR", load("divers", 0, 3), gk=True, anchor="center")
    add("gk_catch", load("divers", 0, 4), gk=True)

    for i in range(4):
        add(f"ball{i}", load("divers", 2, i), anchor="center", s=BALL_SCALE, kit=False)
    add("flag", load("divers", 2, 4), s=FLAG_SCALE, kit=False)

    # luminances de référence des couleurs d'origine, pour garder l'ombrage
    ref = {}
    for key, arr, fn in (("red", faces[0], red_mask), ("white", faces[0], white_mask), ("yellow", load("divers", 0, 0), yellow_mask)):
        px = arr[..., :3][fn(arr)].astype(float)
        ref[key] = round(float(np.median(lum(px))), 1)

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
    kit = Image.new("RGB", (width, height), (0, 0, 0))
    meta = {}
    for name, (img, m, anchor) in frames.items():
        ax, ay = rects[name]
        atlas.alpha_composite(img, (ax, ay))
        kit.paste(m, (ax, ay))
        if anchor == "feet":
            pivot = (img.width / 2, img.height - 3)
        else:
            pivot = (img.width / 2, img.height / 2)
        f = {"x": ax, "y": ay, "w": img.width, "h": img.height, "px": round(pivot[0], 1), "py": round(pivot[1], 1)}
        jersey = np.array(m)[..., 0] > 0
        if jersey.any():
            ys, xs = np.nonzero(jersey)
            f["jb"] = [int(xs.min()), int(ys.min()), int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)]
        meta[name] = f
    atlas.save(out_dir / "atlas.png", optimize=True)
    kit.save(out_dir / "atlas_kit.png", optimize=True)
    (out_dir / "atlas.json").write_text(json.dumps({"scale": PLAYER_SCALE, "ref": ref, "frames": meta}, indent=1))
    print(f"{len(meta)} cadres, atlas {width}x{height}, réf. {ref}")


if __name__ == "__main__":
    main()
