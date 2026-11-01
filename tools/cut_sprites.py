"""Découpe une planche de sprites cartoon (fond transparent ou uni) en sprites individuels.

Usage : python tools/cut_sprites.py <planche.png> <dossier_sortie> <cols> <rows> <hauteur_cible> [prefixe]

- fond transparent : utilisé tel quel ; fond uni : détouré d'après la couleur des bords
- chaque sprite est rattaché à sa case de la grille, recadré puis réduit à <hauteur_cible>
  (la même échelle pour toute la planche, calée sur le sprite debout le plus grand)
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage


def alpha_mask(img):
    rgba = np.array(img.convert("RGBA")).astype(int)
    alpha = rgba[..., 3]
    if alpha.min() < 250:
        return rgba, alpha > 24
    # fond uni : couleur dominante des bords, avec une tolérance
    edges = np.concatenate([rgba[0, :, :3], rgba[-1, :, :3], rgba[:, 0, :3], rgba[:, -1, :3]])
    bg = np.median(edges, axis=0)
    dist = np.abs(rgba[..., :3] - bg).sum(-1)
    fg = dist > 60
    rgba[..., 3] = np.clip((dist - 30) * 255 / 60, 0, 255)
    return rgba, fg


def main():
    src, out_dir, cols, rows, target = sys.argv[1], Path(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
    prefix = sys.argv[6] if len(sys.argv) > 6 else ""
    out_dir.mkdir(parents=True, exist_ok=True)

    rgba, fg = alpha_mask(Image.open(src))
    h, w = fg.shape
    labels, n = ndimage.label(ndimage.binary_dilation(fg, iterations=1))
    areas = ndimage.sum(np.ones_like(labels), labels, index=range(1, n + 1))
    cell_w, cell_h = w / cols, h / rows
    cells = {}
    for i, sl in enumerate(ndimage.find_objects(labels), start=1):
        ys, xs = sl
        cy, cx = (ys.start + ys.stop) / 2, (xs.start + xs.stop) / 2
        key = (min(int(cy // cell_h), rows - 1), min(int(cx // cell_w), cols - 1))
        cells.setdefault(key, []).append((i, areas[i - 1], sl))

    # les miettes (bout de gant d'une case voisine, poussières) sont écartées
    boxes, kept = {}, {}
    for key, comps in cells.items():
        biggest = max(a for _, a, _ in comps)
        comps = [c for c in comps if c[1] >= biggest * 0.015 and c[1] >= 60]
        kept[key] = [i for i, _, _ in comps]
        boxes[key] = [min(sl[0].start for _, _, sl in comps), min(sl[1].start for _, _, sl in comps),
                      max(sl[0].stop for _, _, sl in comps), max(sl[1].stop for _, _, sl in comps)]

    # une seule échelle pour la planche : la hauteur médiane des sprites devient <hauteur_cible>
    heights = sorted(b[2] - b[0] for b in boxes.values())
    scale = target / heights[len(heights) // 2]

    frames = []
    pad = 3
    for (r, c), (y0, x0, y1, x1) in sorted(boxes.items()):
        y0, x0 = max(0, y0 - pad), max(0, x0 - pad)
        y1, x1 = min(h, y1 + pad), min(w, x1 + pad)
        part = rgba[y0:y1, x0:x1].copy()
        part[~np.isin(labels[y0:y1, x0:x1], kept[(r, c)]), 3] = 0
        crop = Image.fromarray(part.astype(np.uint8), "RGBA")
        size = (max(1, round(crop.width * scale)), max(1, round(crop.height * scale)))
        small = crop.resize(size, Image.LANCZOS)
        name = f"{prefix}r{r}c{c}.png"
        small.save(out_dir / name)
        frames.append({"name": name, "row": r, "col": c, "w": size[0], "h": size[1]})

    (out_dir / "frames.json").write_text(json.dumps(frames, indent=1))

    cw = max(f["w"] for f in frames) + 8
    ch = max(f["h"] for f in frames) + 8
    zoom = 2
    sheet = Image.new("RGBA", (cols * cw, rows * ch), (58, 140, 70, 255))
    for f in frames:
        sheet.alpha_composite(Image.open(out_dir / f["name"]), (f["col"] * cw + 4, f["row"] * ch + 4))
    sheet.resize((sheet.width * zoom, sheet.height * zoom), Image.NEAREST).save(out_dir / "_preview.png")
    print(f"{len(frames)} sprites, échelle {scale:.3f}, case max {cw - 8}x{ch - 8}")


if __name__ == "__main__":
    main()
