"""Analyse des couleurs des sprites : peau, cheveux et tenue.

Les planches générées donnent à chaque colonne une apparence (cheveux, peau) :
  v0 cheveux châtains, peau claire · v1 cheveux noirs, peau foncée
  v2 cheveux blonds, peau claire   · v3 cheveux noirs, peau mate
Les poses rares (glissade, chute, joie) n'existent que pour une apparence : on les
recolore vers les autres pour qu'un joueur garde la même tête quand il tacle.
"""
import numpy as np
from scipy import ndimage


def hsv(a):
    rgb = a[..., :3] / 255
    mx = rgb.max(-1)
    mn = rgb.min(-1)
    d = mx - mn
    s = np.where(mx > 0, d / np.maximum(mx, 1e-6), 0)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    nz = np.where(d > 1e-6, d, 1)
    h = np.where(mx == r, ((g - b) / nz) % 6, np.where(mx == g, (b - r) / nz + 2, (r - g) / nz + 4)) * 60
    h = np.where(d > 1e-6, h, 0)
    return h, s, mx


def opaque(a):
    return a[..., 3] > 100


def red_mask(a):
    h, s, v = hsv(a)
    return ((h > 340) | (h < 11)) & (s > 0.55) & (v > 0.3) & opaque(a)


def white_mask(a):
    h, s, v = hsv(a)
    return (s < 0.2) & (v > 0.62) & opaque(a)


def dark_mask(a):
    h, s, v = hsv(a)
    return (v < 0.24) & opaque(a)


def skin_mask(a, variant):
    h, s, v = hsv(a)
    warm = (h >= 11) & (h <= 36) & opaque(a)
    if variant == 0:
        return warm & (s > 0.25) & (s < 0.66) & (v > 0.62)
    if variant == 2:
        return warm & (h < 29) & (s > 0.25) & (s < 0.66) & (v > 0.7)
    if variant == 1:
        return warm & (s > 0.55) & (v > 0.32) & (v < 0.85)
    return warm & (s > 0.55) & (v > 0.42)


def hair_mask(a, variant):
    h, s, v = hsv(a)
    if variant == 0:
        return (h >= 4) & (h <= 26) & (s > 0.6) & (v > 0.18) & (v < 0.62) & opaque(a)
    if variant == 2:
        return (h >= 26) & (h <= 50) & (s > 0.6) & (v > 0.45) & opaque(a)
    # cheveux noirs : grandes plages sombres collées à la peau, loin des chaussettes
    dark = dark_mask(a)
    thick = ndimage.binary_opening(dark, iterations=2)
    lab, n = ndimage.label(thick)
    skin = skin_mask(a, variant)
    red = red_mask(a)
    out = np.zeros_like(dark)
    for i in range(1, n + 1):
        comp = lab == i
        if comp.sum() < 40:
            continue
        ring = ndimage.binary_dilation(comp, iterations=3) & ~comp
        if (ring & skin).sum() > 1.5 * (ring & red).sum() + 4:
            out |= ndimage.binary_dilation(comp, iterations=1) & dark
    return out


def mean_color(a, mask):
    return a[..., :3][mask].astype(float).mean(0)


def lum(rgb):
    return rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114


def transfer(a, mask, src_mean, dst_mean):
    """Recolore les pixels du masque : même ombrage relatif, autre couleur de base."""
    out = a.copy().astype(float)
    px = out[..., :3][mask]
    k = lum(px) / max(lum(src_mean[None])[0], 1)
    k = np.clip(k, 0.35, 1.6)[:, None]
    base = dst_mean[None]
    col = np.where(k <= 1, base * k, base + (255 - base) * (k - 1) * 0.6)
    out[..., :3][mask] = np.clip(col, 0, 255)
    return out.astype(np.uint8)


class Looks:
    """Couleurs de référence de chaque apparence, mesurées sur les sprites de face."""

    def __init__(self, faces):
        self.skin = []
        self.hair = []
        for v, a in enumerate(faces):
            self.skin.append(mean_color(a, skin_mask(a, v)))
            hm = hair_mask(a, v)
            self.hair.append(mean_color(a, hm) if hm.any() else np.array([28.0, 24, 26]))

    def recolor(self, a, src, dst):
        if src == dst:
            return a
        skin = skin_mask(a, src)
        hair = hair_mask(a, src) & ~skin
        a = transfer(a, skin, self.skin[src], self.skin[dst])
        return transfer(a, hair, self.hair[src], self.hair[dst])

    def recolor_skin(self, a, src, dst):
        return transfer(a, skin_mask(a, src), self.skin[src], self.skin[dst])


def yellow_mask(a):
    h, s, v = hsv(a)
    return (h > 38) & (h < 68) & (s > 0.45) & (v > 0.45) & opaque(a)


def kit_masks(a, gk=False):
    """Zones de la tenue : maillot, short, chaussettes (masques booléens).

    Joueurs : maillot et chaussettes rouges, short blanc. Les chaussettes sont les
    plages rouges qui touchent une chaussure (grande plage sombre).
    Gardien : maillot et chaussettes jaunes, short noir laissé tel quel.
    """
    base = yellow_mask(a) if gk else red_mask(a)
    # les pixels de bord anti-crénelés suivent leur zone
    soft = ndimage.binary_dilation(base, iterations=1) & opaque(a) & ~dark_mask(a) & ~white_mask(a)
    h, s, v = hsv(a)
    near = ((h > 38) & (h < 70)) if gk else ((h > 325) | (h < 18))
    soft &= (s > 0.35) & near
    kit = base | soft
    # chaussures : grandes plages sombres (la bouche ouverte est bien plus petite)
    dark = dark_mask(a)
    boots = ndimage.binary_opening(dark, iterations=2)
    blab, bn = ndimage.label(boots)
    bsize = ndimage.sum(boots, blab, range(1, bn + 1))
    big_boots = np.isin(blab, [i + 1 for i, sz in enumerate(bsize) if sz >= 100])
    lab, n = ndimage.label(kit)
    socks = np.zeros_like(kit)
    total = kit.sum()
    for i in range(1, n + 1):
        comp = lab == i
        area = comp.sum()
        if area < 12 or (area < 90 and not (ndimage.binary_dilation(comp, iterations=3) & big_boots).any()):
            kit &= ~comp  # petites taches rouges : bouche, reflets
            continue
        if area > 0.25 * total:
            continue
        ring = ndimage.binary_dilation(comp, iterations=3) & ~comp
        if (ring & big_boots).sum() >= 3:
            socks |= comp
    jersey = kit & ~socks
    shorts = np.zeros_like(kit)
    if not gk:
        wm = white_mask(a)
        lab, n = ndimage.label(wm)
        sizes = ndimage.sum(wm, lab, range(1, n + 1))
        big = max(sizes) if n else 0
        for i, sz in enumerate(sizes, 1):
            if sz > 0.3 * big and sz > 60:
                shorts |= lab == i
        shorts = ndimage.binary_dilation(shorts, iterations=1) & opaque(a) & ~dark_mask(a) & ~jersey & ~socks
        hh, ss, vv = hsv(a)
        shorts &= ss < 0.35
    return jersey, shorts, socks
