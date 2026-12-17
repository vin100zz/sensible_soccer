import type { Kit } from './data';
import { hexToRgb, luminance, patternZone } from './kits';

/**
 * Joueurs en figurines de bois : corps peint au motif du maillot, tête en bois,
 * calotte de cheveux tournée à l'opposé du regard, deux bras qui balancent.
 * Tout est dessiné en code (repère : pieds en 0,0 ; une unité = un pixel monde à l'échelle 1).
 */

const INK = '#1B2340';
const OUTLINE = 'rgba(27,35,64,0.55)';
const WOOD_HI = '#F6DDB5';
const WOOD_LO = '#C99A63';
const WOOD = '#E2BE8C';
/** couleurs de cheveux, choisies par l'apparence du joueur */
export const HAIR = ['#4A2E1C', '#1A1A1A', '#C9A15A', '#2A1D15', '#8C5A2B', '#3B2A20'];

/** Taille d'affichage : la figurine fait environ 31 px de haut à l'échelle 1. */
export const FIGURE_SCALE = 1.15;

// proportions (avant FIGURE_SCALE)
const W = 13;
const SHORTS_H = 7;
const SHIRT_H = 10.5;
const HEAD_R = 5.4;
const ARM_L = 8;
const Y_SHIRT = -SHORTS_H + 1 - SHIRT_H;
const Y_HEAD = Y_SHIRT - HEAD_R + 0.8;

/** Peinture d'une tenue, préparée une fois par équipe. */
export interface FigurePaint {
  /** maillot avec son motif, étiré sur le buste */
  shirt: HTMLCanvasElement;
  sleeve: string;
  shorts: string;
  socks: string;
  /** chiffres du dos : couleur et contour */
  num: string;
  numLine: string | null;
  gloves: boolean;
}

export function makeFigurePaint(kit: Kit, keeper?: string): FigurePaint {
  const c = document.createElement('canvas');
  c.width = 52;
  c.height = 42;
  const g = c.getContext('2d')!;
  const main = keeper ?? kit.colors[0];
  if (keeper) {
    g.fillStyle = keeper;
    g.fillRect(0, 0, c.width, c.height);
  } else {
    const img = g.createImageData(c.width, c.height);
    const cols = kit.colors.map(hexToRgb);
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const col = cols[patternZone(kit.pattern, (x + 0.5) / c.width, (y + 0.5) / c.height)] ?? cols[0];
        const i = (y * c.width + x) * 4;
        img.data[i] = col[0];
        img.data[i + 1] = col[1];
        img.data[i + 2] = col[2];
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }
  const light = luminance(hexToRgb(main)) > 150;
  return {
    shirt: c,
    sleeve: keeper ?? kit.colors[patternZone(kit.pattern, 0.05, 0.25)] ?? kit.colors[0],
    shorts: kit.shorts,
    socks: keeper ?? kit.socks,
    num: light ? INK : '#FFFFFF',
    numLine: light ? null : 'rgba(27,35,64,0.8)',
    gloves: !!keeper,
  };
}

export type FigureState = 'run' | 'slide' | 'down' | 'dive' | 'hold' | 'celebrate';

/** Ce que la figurine doit savoir du joueur à dessiner. */
export interface FigurePose {
  x: number;
  y: number;
  /** regard (vecteur unitaire) */
  fx: number;
  fy: number;
  vx: number;
  speed: number;
  animT: number;
  state: FigureState;
  stateT: number;
}

function shade(hex: string, k: number) {
  const c = hexToRgb(hex).map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Lumière venant de la gauche : reflet clair puis ombre sur le flanc droit. */
function sideLight(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const g = ctx.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0, 'rgba(255,255,255,0.25)');
  g.addColorStop(0.45, 'rgba(255,255,255,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
}

/** Inclinaison de la figurine : sur le côté pour les tacles, chutes et plongeons. */
function tilt(p: FigurePose) {
  const dirX = (p.state === 'dive' ? p.vx || p.fx : p.fx) >= 0 ? 1 : -1;
  switch (p.state) {
    case 'slide':
      return dirX * 1.25;
    case 'down':
      return dirX * Math.min(1, p.stateT * 6) * 1.57;
    case 'dive':
      return dirX * 1.57;
    default:
      return 0;
  }
}

/** Ombre portée au sol, suit la figurine quand elle bascule. */
export function drawFigureShadow(ctx: CanvasRenderingContext2D, p: FigurePose, size = 1) {
  const s = FIGURE_SCALE * size;
  const lean = Math.sin(tilt(p));
  const lift = p.state === 'dive' ? 0.75 : p.state === 'celebrate' ? 1 - Math.abs(Math.sin(p.stateT * 7)) * 0.35 : 1;
  ctx.fillStyle = `rgba(14,30,20,${0.3 * lift})`;
  ctx.beginPath();
  ctx.ellipse(p.x + lean * 9 * s, p.y, (9 + Math.abs(lean) * 7) * s, 4 * s, 0, 0, Math.PI * 2);
  ctx.fill();
}

export function drawFigure(
  ctx: CanvasRenderingContext2D,
  p: FigurePose,
  paint: FigurePaint,
  hair: string,
  num: number,
  size = 1,
) {
  const side = Math.abs(p.fx) > Math.abs(p.fy) * 1.05;
  const dirX = p.fx >= 0 ? 1 : -1;
  const lean0 = tilt(p);
  const moving = p.state === 'run' && p.speed > 18;
  const s = moving ? Math.sin(p.animT * Math.PI * 2) : 0;
  let z = 0;
  let lean = lean0;
  // angle de chaque bras depuis la verticale ; positif = vers l'extérieur (de face) ou vers l'avant (de profil)
  let arms: [number, number] = [0.18, 0.18];
  switch (p.state) {
    case 'run':
      z = Math.abs(s) * 1.8;
      lean = (side ? p.fx * 0.2 : 0) + s * 0.07;
      arms = side ? [s * 0.9, -s * 0.9] : [Math.max(0.12, 0.25 + s * 0.35), Math.max(0.12, 0.25 - s * 0.35)];
      break;
    case 'slide':
      arms = [2.6, 0.5];
      break;
    case 'down':
      arms = [1.4, 1.4];
      break;
    case 'dive':
      z = 8;
      arms = [2.9, 2.9];
      break;
    case 'hold':
      // ballon serré contre la poitrine
      arms = [-0.55, -0.55];
      break;
    case 'celebrate': {
      z = Math.abs(Math.sin(p.stateT * 7)) * 10;
      const wave = Math.sin(p.stateT * 14) * 0.25;
      arms = [2.5 + wave, 2.5 - wave];
      break;
    }
  }
  // de profil, les bras suivent le regard ; tacles et chutes se lisent mieux ainsi
  const profile = side || p.state === 'slide' || p.state === 'down' || p.state === 'dive';
  const k = FIGURE_SCALE * size;

  if (p.state === 'slide') {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(p.fy, p.fx));
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.6 * k;
    for (const o of [-4, 0, 4]) {
      ctx.beginPath();
      ctx.moveTo((-8 - (o ? 10 : 14)) * k, o * k);
      ctx.lineTo(-8 * k, o * k);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();
  ctx.translate(p.x, p.y - z * 0.8 * k);
  ctx.scale(k, k);
  ctx.rotate(lean);
  ctx.lineWidth = 1;
  ctx.lineJoin = 'round';

  const hand = paint.gloves ? '#FFFFFF' : WOOD;
  const drawArm = (i: number, back: boolean) => {
    const sx = profile ? 0 : (i ? 1 : -1) * (W / 2 - 0.5);
    const sy = Y_SHIRT + 2.6;
    const dir = profile ? dirX : i ? 1 : -1;
    const ex = sx + Math.sin(arms[i]) * ARM_L * dir;
    const ey = sy + Math.cos(arms[i]) * ARM_L;
    const mx = sx + (ex - sx) * 0.55;
    const my = sy + (ey - sy) * 0.55;
    ctx.lineCap = 'round';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 4.4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = back ? shade(paint.sleeve, -0.25) : paint.sleeve;
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(mx, my);
    ctx.stroke();
    ctx.strokeStyle = back ? shade(hand, -0.2) : hand;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx + (ex - sx) * 0.5, sy + (ey - sy) * 0.5);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    if (paint.gloves) {
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ex, ey, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  };

  // bras caché derrière le corps, de profil
  if (profile) drawArm(0, true);

  // short
  roundRect(ctx, -W / 2, -SHORTS_H, W, SHORTS_H, 3.5);
  ctx.fillStyle = paint.shorts;
  ctx.fill();
  ctx.save();
  ctx.clip();
  sideLight(ctx, -W / 2, -SHORTS_H, W, SHORTS_H);
  ctx.restore();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1;
  ctx.stroke();

  // maillot : texture de la tenue, numéro quand on voit le dos
  roundRect(ctx, -W / 2, Y_SHIRT, W, SHIRT_H, 4.5);
  ctx.save();
  ctx.clip();
  ctx.drawImage(paint.shirt, -W / 2, Y_SHIRT, W, SHIRT_H);
  sideLight(ctx, -W / 2, Y_SHIRT, W, SHIRT_H);
  if (p.fy < -0.3 && !side && p.state !== 'down' && p.state !== 'slide') {
    ctx.font = '900 6.5px Nunito, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const ny = Y_SHIRT + SHIRT_H * 0.52;
    if (paint.numLine) {
      ctx.strokeStyle = paint.numLine;
      ctx.lineWidth = 1.8;
      ctx.strokeText(String(num), 0, ny);
    }
    ctx.fillStyle = paint.num;
    ctx.fillText(String(num), 0, ny);
  }
  ctx.restore();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1;
  ctx.stroke();

  // tête en bois et calotte de cheveux à l'opposé du regard
  const hg = ctx.createRadialGradient(-1.8, Y_HEAD - 2, 0.5, 0, Y_HEAD, HEAD_R);
  hg.addColorStop(0, WOOD_HI);
  hg.addColorStop(1, WOOD_LO);
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(0, Y_HEAD, HEAD_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.clip();
  const cx = -p.fx * HEAD_R * 0.6;
  const cy = Y_HEAD - HEAD_R * 0.42 - p.fy * HEAD_R * 0.5;
  const capG = ctx.createRadialGradient(cx - HEAD_R * 0.35, cy - HEAD_R * 0.4, HEAD_R * 0.1, cx, cy, HEAD_R);
  capG.addColorStop(0, shade(hair, 0.3));
  capG.addColorStop(1, shade(hair, -0.15));
  ctx.fillStyle = capG;
  ctx.beginPath();
  ctx.arc(cx, cy, HEAD_R * 1.02, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, Y_HEAD, HEAD_R, 0, Math.PI * 2);
  ctx.stroke();

  // bras visibles, par-dessus le corps
  if (profile) drawArm(1, false);
  else {
    drawArm(0, false);
    drawArm(1, false);
  }
  ctx.restore();
}
