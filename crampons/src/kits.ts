import type { Atlas } from './assets';
import type { Kit } from './data';

export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const luminance = ([r, g, b]: RGB) => r * 0.299 + g * 0.587 + b * 0.114;

/** Écart perçu (approché) entre deux couleurs. */
export function colorDistance(a: RGB, b: RGB) {
  const rm = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

/** Couleur dominante vue de loin : maillot, un peu de short. */
export function kitTone(k: Kit): RGB {
  const s = hexToRgb(k.colors[0]);
  const o = hexToRgb(k.shorts);
  return [s[0] * 0.75 + o[0] * 0.25, s[1] * 0.75 + o[1] * 0.25, s[2] * 0.75 + o[2] * 0.25];
}

/** Le visiteur garde sa tenue domicile sauf si elle se confond avec celle du recevant. */
export function pickAwayKit(home: Kit, visitor: { home: Kit; away: Kit | null }): Kit {
  const ref = kitTone(home);
  const clash = (k: Kit) => colorDistance(kitTone(k), ref) + colorDistance(hexToRgb(k.colors[0]), hexToRgb(home.colors[0])) * 0.5;
  const candidates = [visitor.home, visitor.away].filter((k): k is Kit => !!k);
  // tenue de secours : blanche, ou noire si le recevant est clair
  const light = luminance(hexToRgb(home.colors[0])) > 150;
  const spare: Kit = light
    ? { pattern: 1, colors: ['#1E2230', '#F2C230', '#F2C230'], shorts: '#1E2230', socks: '#1E2230' }
    : { pattern: 1, colors: ['#F4F4F4', '#1E2230', '#1E2230'], shorts: '#F4F4F4', socks: '#F4F4F4' };
  for (const k of candidates) if (clash(k) > 260) return k;
  return spare;
}

const GK_COLORS = ['#F2C230', '#3BB54A', '#F07CC0', '#FF8C1A', '#39C6E0', '#2A2A2A', '#9B6CF0'];

/** Couleur du gardien : la plus éloignée des maillots déjà sur le terrain. */
export function pickKeeperColor(avoid: string[]): string {
  let best = GK_COLORS[0];
  let bd = -1;
  for (const c of GK_COLORS) {
    const d = Math.min(...avoid.map((a) => colorDistance(hexToRgb(c), hexToRgb(a))));
    if (d > bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}

/**
 * Zone du motif (0 principale, 1 secondaire, 2 troisième) en un point du maillot,
 * u et v de 0 à 1 dans la boîte du maillot. Numérotation des motifs de fmastra.
 */
export function patternZone(p: number, u: number, v: number): number {
  const sleeve = u < 0.2 || u > 0.8;
  const c = Math.abs(u - 0.5);
  const band = (x: number, at: number, w: number) => Math.abs(x - at) < w;
  switch (p) {
    case 2:
      return sleeve ? 1 : 0;
    case 3:
    case 37:
      return Math.floor(u * 5) % 2;
    case 12:
      return Math.floor(u * 8) % 2;
    case 48:
      return Math.floor(u * 5) % 2 ? 1 : band((u * 5) % 1, 0.5, 0.08) ? 2 : 0;
    case 55:
      return Math.floor(u * 8) % 2 ? 1 : 0;
    case 4:
      return Math.floor(v * 5) % 2;
    case 13:
      return band(v, 0.35, 0.12) || band(v, 0.72, 0.12) ? 1 : 0;
    case 14:
      return Math.floor(v * 9) % 2;
    case 49:
    case 51:
      return Math.floor(v * 5) % 2 ? 1 : band((v * 5) % 1, 0.5, 0.1) ? 2 : 0;
    case 44:
      return Math.floor(v * 6) % 3;
    case 5:
      return u < 0.5 ? 0 : 1;
    case 6:
      return u < 0.5 !== v < 0.5 ? 1 : 0;
    case 7:
      return (Math.floor(u * 4) + Math.floor(v * 4)) % 2;
    case 8:
      return band(u, 1 - v, 0.15) ? 1 : 0;
    case 20:
      return band(u, v, 0.15) ? 1 : 0;
    case 38:
      return band(u, 1 - v, 0.17) ? (u + v < 1 ? 1 : 2) : 0;
    case 39:
      return band(u, v, 0.17) ? (u < v ? 1 : 2) : 0;
    case 28:
      return u + v < 1 ? 0 : 1;
    case 43:
      return u > v ? 1 : 0;
    case 9:
      return c < 0.22 ? 1 : 0;
    case 10:
    case 36:
      return c > 0.3 ? 1 : 0;
    case 11:
      return c < 0.2 ? 1 : sleeve && v > 0.3 && v < 0.4 ? 2 : 0;
    case 15:
      return band(v, 0.4, 0.1) ? 1 : 0;
    case 16:
      return c < 0.09 ? 1 : 0;
    case 17:
      return band(u, 0.66, 0.08) ? 1 : 0;
    case 18:
      return band(u, 0.34, 0.08) ? 1 : 0;
    case 19:
      return v > 0.55 ? 1 : 0;
    case 21:
      return v < 0.3 ? (v < 0.15 ? 1 : 2) : 0;
    case 22:
      return band(u, 0.66, 0.1) ? (u < 0.66 ? 1 : 2) : 0;
    case 23:
      return band(u, 0.34, 0.1) ? (u < 0.34 ? 1 : 2) : 0;
    case 24:
      return Math.floor(u * 3) === 1 ? 1 : 0;
    case 25:
      return v < 0.16 || (sleeve && v < 0.4) ? 1 : 0;
    case 26:
      return u > 0.8 ? 1 : 0;
    case 27:
      return u < 0.2 ? 1 : 0;
    case 29:
    case 40:
      return band(v, 0.22 + c * 0.6, 0.07) ? 1 : 0;
    case 52:
      return band(v, 0.22 + c * 0.6, 0.12) ? (v < 0.22 + c * 0.6 ? 1 : 2) : 0;
    case 30:
      return band(v, 0.4, 0.12) ? (v < 0.4 ? 1 : 2) : 0;
    case 31:
      return band(u, 0.62, 0.035) || band(u, 0.72, 0.035) ? 1 : 0;
    case 32:
      return band(u, 0.38, 0.035) || band(u, 0.28, 0.035) ? 1 : 0;
    case 33:
      return c < 0.22 ? (c < 0.08 ? 2 : 1) : 0;
    case 34:
      return v < 0.22 ? 1 : 0;
    case 35:
      return v < 0.28 && c < 0.28 - v ? 1 : 0;
    case 41:
      return Math.floor(u * 6) % 3;
    case 42:
      return u < 0.2 ? 1 : u > 0.8 ? 2 : 0;
    case 45:
      return c < 0.07 || band(v, 0.4, 0.07) ? 1 : 0;
    case 46:
      return band(u, 0.65, 0.07) || band(v, 0.4, 0.07) ? 1 : 0;
    case 47:
      return band(u, 0.35, 0.07) || band(v, 0.4, 0.07) ? 1 : 0;
    case 50:
      return sleeve || v < 0.2 ? 1 : 0;
    case 53:
      return c < 0.22 ? (u < 0.5 ? 1 : 2) : 0;
    case 54:
      return band(v, 0.4, 0.08) || v > 0.72 ? 1 : 0;
    case 56:
      return sleeve ? 2 : Math.floor(u * 4) % 2;
    case 57:
      return c < 0.2 ? (c > 0.16 ? 2 : 1) : 0;
    default:
      return 0;
  }
}

let source: { base: ImageData; kit: ImageData } | null = null;

function readPixels(atlas: Atlas) {
  if (source) return source;
  const w = atlas.img.width;
  const h = atlas.img.height;
  const read = (img: HTMLImageElement) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, w, h);
  };
  source = { base: read(atlas.img), kit: read(atlas.kit) };
  return source;
}

/** Une couleur très sombre perd son ombrage : on la relève un peu pour garder le volume. */
function shadeable(c: RGB): RGB {
  const l = luminance(c);
  if (l >= 56) return c;
  const k = (56 - l) / 56;
  return [c[0] + 46 * k, c[1] + 46 * k, c[2] + 50 * k];
}

/**
 * Atlas aux couleurs d'un club : maillot (avec son motif), short et chaussettes sont
 * repeints en gardant l'ombrage du dessin. Les gardiens prennent la couleur keeper.
 * only : ne peindre que ces cadres (aperçu du menu).
 */
export function paintAtlas(atlas: Atlas, kit: Kit, keeper: string, only?: string[]): HTMLCanvasElement {
  const { base, kit: mask } = readPixels(atlas);
  const w = base.width;
  const out = new ImageData(new Uint8ClampedArray(base.data), w, base.height);
  const d = out.data;
  const m = mask.data;
  const shirt = kit.colors.map((c) => shadeable(hexToRgb(c)));
  const shorts = shadeable(hexToRgb(kit.shorts));
  const socks = shadeable(hexToRgb(kit.socks));
  const gk = shadeable(hexToRgb(keeper));

  const names = only ?? Object.keys(atlas.frames);
  for (const name of names) {
    const f = atlas.frames[name];
    if (!f?.jb) continue;
    const isGk = name.startsWith('gk');
    const [jx, jy, jw, jh] = f.jb;
    for (let y = f.y; y < f.y + f.h; y++) {
      for (let x = f.x; x < f.x + f.w; x++) {
        const i = (y * w + x) * 4;
        const r = m[i];
        const g = m[i + 1];
        const b = m[i + 2];
        if (!(r | g | b) || d[i + 3] === 0) continue;
        let col: RGB;
        let ref: number;
        if (r) {
          ref = isGk ? atlas.ref.yellow : atlas.ref.red;
          col = isGk ? gk : shirt[patternZone(kit.pattern, (x - f.x - jx) / jw, (y - f.y - jy) / jh)];
        } else if (g) {
          ref = atlas.ref.white;
          col = shorts;
        } else {
          ref = isGk ? atlas.ref.yellow : atlas.ref.red;
          col = isGk ? gk : socks;
        }
        const l = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        const k = Math.min(1.8, l / ref);
        if (k <= 1) {
          d[i] = col[0] * k;
          d[i + 1] = col[1] * k;
          d[i + 2] = col[2] * k;
        } else {
          const t = (k - 1) * 0.7;
          d[i] = col[0] + (255 - col[0]) * t;
          d[i + 1] = col[1] + (255 - col[1]) * t;
          d[i + 2] = col[2] + (255 - col[2]) * t;
        }
      }
    }
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = base.height;
  c.getContext('2d')!.putImageData(out, 0, 0);
  return c;
}
