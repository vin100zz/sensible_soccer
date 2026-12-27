import type { Kit } from './data';
import { hexToRgb, luminance, patternZone } from './kits';
import { clamp, lerp } from './math';

/**
 * Joueurs dessinés en code, proportions d'athlète : un squelette articulé (hanches, genoux, chevilles, épaules,
 * coudes) posé en trois dimensions selon le regard et l'action, puis projeté en vue 3/4 et habillé.
 * Repère : pieds en 0,0 ; une unité = un pixel monde à l'échelle 1 ; z vers le haut.
 */

const INK = '#1B2340';
const SKINS = ['#F3CDA6', '#E3AF80', '#C68C5C', '#94603A', '#6B4329'];
/** crâne ras : ombre de cheveux sur chaque peau */
const SHAVED = ['#8D7760', '#84664A', '#735135', '#563822', '#3E2718'];
const HAIRS = ['#2A1D15', '#1A1A1A', '#4A2E1C', '#141414', '#7A4A24', '#C9A15A'];
const BOOTS = ['#1C1F2B', '#F6F6F2', '#FFD23C', '#FF5A3C', '#1C1F2B', '#38D6C4'];

/** Taille d'affichage : le joueur fait environ 35 px de haut à l'échelle 1. */
const FIGURE_SCALE = 1.05;

// longueurs du squelette (avant FIGURE_SCALE)
const THIGH = 8;
const SHIN = 8.4;
const LEG = THIGH + SHIN;
const TORSO = 10.2;
const UPPER_ARM = 5.1;
const FOREARM = 4.9;
const FOOT = 3.5;
// demi-largeurs et rayons
const HIP = 2;
const SHOULDER = 4.5;
const DEPTH = 2.3;
const HEAD_R = 2.9;
const NECK = 1.1;
const THIGH_R = 2.15;
const SHIN_R = 1.45;
const ARM_R = 1.2;
const FOOT_R = 1.15;
const LINE = 0.4;

/** distance parcourue en une foulée complète (deux pas) */
export const STRIDE = 50;
/** écrasement de la profondeur : le corps est vu de trois quarts */
const YD = 0.55;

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

/** Où sont les mains d'un gardien allongé, depuis ses pieds, du côté du plongeon. */
export const DIVE_REACH = 29;

export type FigureState = 'run' | 'slide' | 'down' | 'dive' | 'plunge' | 'hold' | 'celebrate';

/** Ce qu'il faut savoir du joueur à dessiner. */
export interface FigurePose {
  x: number;
  y: number;
  /** regard (vecteur unitaire) */
  fx: number;
  fy: number;
  vx: number;
  speed: number;
  /** foulées parcourues */
  animT: number;
  state: FigureState;
  stateT: number;
  /** frappe : de -1 (début de l'armé) à 0 (contact) puis 1 (fin du geste) ; absent sinon */
  kick?: number;
  /** ampleur du geste, de 0 à 1 */
  kickPow?: number;
  /** crochet : avancement du geste, de 0 à 1, et côté ; absent sinon */
  trick?: number;
  trickSide?: number;
  /** horloge en secondes, pour la respiration à l'arrêt */
  clock?: number;
}

type Vec = [number, number, number];
/** Point projeté : x, y à l'écran, d la profondeur (positif vers la caméra), z la hauteur. */
interface Pt {
  x: number;
  y: number;
  d: number;
  z: number;
}
interface Leg {
  hip: Pt;
  knee: Pt;
  ankle: Pt;
  toe: Pt;
}
interface Arm {
  shoulder: Pt;
  elbow: Pt;
  hand: Pt;
}
interface Skeleton {
  legs: Leg[];
  arms: Arm[];
  pelvis: Pt;
  neck: Pt;
  head: Pt;
  /** axes du regard et du buste */
  front: Vec;
  spine: Vec;
  /** demi-largeurs visibles du buste, aux épaules et à la taille */
  chest: number;
  waist: number;
}

const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mix = (a: Vec, ka: number, b: Vec, kb: number): Vec => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
const project = (v: Vec): Pt => ({ x: v[0], y: v[1] * YD - v[2], d: v[1], z: v[2] });
const along = (a: Pt, b: Pt, t: number): Pt => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), d: lerp(a.d, b.d, t), z: lerp(a.z, b.z, t) });

function smooth(a: number, b: number, v: number) {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Valeur à l'instant t dans une suite de poses clés [instant, valeur]. */
function keyed(t: number, keys: [number, number][]) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t < keys[i][0]) return lerp(keys[i - 1][1], keys[i][1], smooth(keys[i - 1][0], keys[i][0], t));
  }
  return keys[keys.length - 1][1];
}

/**
 * Place les articulations. Angles en radians : cuisse et bras depuis la verticale, positifs vers l'avant ; genou et
 * coude, flexion depuis le membre tendu.
 */
function skeleton(p: FigurePose): Skeleton {
  let front: Vec = [p.fx, p.fy, 0];
  let right: Vec = [-p.fy, p.fx, 0];
  let up: Vec = [0, 0, 1];
  /** 0 à l'arrêt, 1 en pleine course */
  const run = smooth(3, 95, p.speed);
  const phase = p.animT * Math.PI * 2;
  const thigh = [0, 0];
  const knee = [0, 0];
  const foot: (number | null)[] = [null, null];
  const arm = [0, 0];
  const elbow = [0, 0];
  const out = [0.18, 0.18];
  let tuck = 0;
  let lean = 0.05 + 0.24 * run;
  let spread = 0.1 * (1 - run);
  let lift = 1.4 * run * Math.max(0, Math.abs(Math.sin(phase)) - 0.35) + (1 - run) * 0.12 * Math.sin((p.clock ?? 0) * 2.6);
  /** hauteur du bassin imposée ; sinon le pied le plus bas touche le sol */
  let pelvis: Vec | null = null;

  for (let i = 0; i < 2; i++) {
    const f = phase + i * Math.PI;
    const s = Math.sin(f);
    thigh[i] = run * (0.24 + 0.78 * s) + (1 - run) * 0.1;
    // genou très plié quand la jambe revient vers l'avant, presque tendu à l'appui
    knee[i] = 0.24 + run * (0.06 + 1.75 * Math.max(0, Math.cos(f + 0.35)) ** 1.4);
    arm[i] = -run * (0.95 * s + 0.1);
    elbow[i] = 0.35 + 1.15 * run;
  }

  switch (p.state) {
    case 'slide': {
      // sur la hanche, une jambe tendue devant ; il se relève à la fin
      const q = Math.min(1, p.stateT * 9);
      const rise = smooth(0.42, 0.56, p.stateT);
      lean = lerp(-1.02 * q, 0.3, rise);
      thigh[0] = lerp(1.52, 0.7, rise);
      knee[0] = lerp(0.06, 1, rise);
      foot[0] = lerp(1.1, 0, rise);
      thigh[1] = lerp(1.15, -0.1, rise);
      knee[1] = lerp(2, 1.2, rise);
      spread = 0.16;
      arm[0] = 0.9;
      elbow[0] = 0.4;
      out[0] = 0.7;
      arm[1] = -0.75;
      elbow[1] = 0.1;
      out[1] = 0.6;
      pelvis = [0, 0, lerp(2.6, LEG * 0.75, rise)];
      break;
    }
    case 'down': {
      // chute vers l'avant, puis il se relève en passant par un genou
      const q = Math.min(1, p.stateT * 5.5);
      const rise = smooth(0.62, 0.9, p.stateT);
      // toujours un peu en travers de l'écran : allongé dans la profondeur, il aurait l'air debout
      const across = Math.hypot(Math.max(0.8, Math.abs(p.fx)), p.fy * 0.6);
      const dx = ((p.fx < 0 ? -1 : 1) * Math.max(0.8, Math.abs(p.fx))) / across;
      const dy = (p.fy * 0.6) / across;
      front = [dx, dy, 0];
      right = [-dy, dx, 0];
      const kicking = 0.5 * Math.sin(p.stateT * 9) ** 2 * (1 - rise);
      lean = lerp(1.5 * q, 0.55, rise);
      thigh[0] = lerp(-1.42 * q, 0.9, rise);
      knee[0] = lerp(0.15 + kicking, 1.7, rise);
      thigh[1] = lerp(-1.5 * q, -0.3, rise);
      knee[1] = lerp(0.1, 1.3, rise);
      spread = 0.2;
      arm[0] = 2.5 * q * (1 - rise);
      arm[1] = 2.2 * q * (1 - rise);
      elbow[0] = 0.4;
      elbow[1] = 0.8;
      out[0] = out[1] = 0.35;
      pelvis = [dx * 2 * q, dy * 2 * q, lerp(lerp(LEG * 0.9, 2.2, q), LEG * 0.62, rise)];
      break;
    }
    case 'dive': {
      // le corps bascule du côté du plongeon, bras tendus, puis retombe
      const dir = (p.vx || p.fx) >= 0 ? 1 : -1;
      const q = Math.min(1, p.stateT * 8);
      const land = smooth(0.3, 0.5, p.stateT);
      const a = q * lerp(1.28, 1.5, land);
      const f = p.fy < 0 ? -1 : 1;
      up = [dir * Math.sin(a), 0, Math.cos(a)];
      front = [0, f, 0];
      right = [-f * Math.cos(a), 0, f * dir * Math.sin(a)];
      lean = 0.05;
      thigh[0] = 0.35;
      knee[0] = 0.75;
      thigh[1] = -0.25;
      knee[1] = 0.35;
      spread = 0.12;
      arm[0] = arm[1] = 2.95;
      elbow[0] = elbow[1] = 0.1;
      out[0] = out[1] = 0.3;
      pelvis = [dir * LEG * 0.75 * q, 0, lerp(LEG * 0.9, lerp(9.5, 3.2, land), q)];
      break;
    }
    case 'plunge': {
      // tête plongeante : le corps à l'horizontale vers l'avant, bras le long du buste, puis réception au sol
      const q = Math.min(1, p.stateT * 9);
      const land = smooth(0.22, 0.42, p.stateT);
      const rise = smooth(0.62, 0.85, p.stateT);
      // un peu en travers de l'écran, sinon il a l'air debout
      const across = Math.hypot(Math.max(0.6, Math.abs(p.fx)), p.fy * 0.75);
      const dx = ((p.fx < 0 ? -1 : 1) * Math.max(0.6, Math.abs(p.fx))) / across;
      const dy = (p.fy * 0.75) / across;
      front = [dx, dy, 0];
      right = [-dy, dx, 0];
      lean = lerp(lerp(1.32, 1.5, land) * q, 0.5, rise);
      thigh[0] = lerp(-1.15 * q, 0.8, rise);
      knee[0] = lerp(0.5, 1.6, rise);
      thigh[1] = lerp(-1.4 * q, -0.3, rise);
      knee[1] = lerp(0.15, 1.2, rise);
      arm[0] = arm[1] = lerp(lerp(-0.7, 2.2, land), 0.4, rise);
      elbow[0] = elbow[1] = 0.45;
      out[0] = out[1] = 0.6;
      spread = 0.14;
      pelvis = [0, 0, lerp(lerp(LEG * 0.9, lerp(9.5, 2.4, land), q), LEG * 0.62, rise)];
      break;
    }
    case 'hold':
      // ballon serré contre la poitrine
      arm[0] = arm[1] = 0.35;
      elbow[0] = elbow[1] = 0.75;
      out[0] = out[1] = 0.28;
      tuck = 0.25;
      break;
    case 'celebrate': {
      const jump = Math.abs(Math.sin(p.stateT * 6));
      lift = jump * 9;
      lean = -0.08;
      thigh[0] = 0.15 + jump * 0.75;
      knee[0] = 0.2 + jump * 1.5;
      thigh[1] = -0.05 - jump * 0.1;
      knee[1] = 0.15 + jump * 0.6;
      spread = 0.18;
      arm[0] = arm[1] = Math.PI;
      elbow[0] = elbow[1] = 0;
      out[0] = out[1] = 0.62 + Math.sin(p.stateT * 12) * 0.14;
      break;
    }
    case 'run':
      if (p.kick !== undefined) {
        // armé, contact, accompagnement : la jambe 0 frappe, l'autre porte, les bras équilibrent
        const k = p.kick;
        const w = (k < 0 ? smooth(-1, -0.6, k) : 1 - smooth(0.62, 1, k)) * (p.kickPow ?? 1);
        const to = (cur: number, keys: [number, number][]) => lerp(cur, keyed(k, keys), w);
        thigh[0] = to(thigh[0], [[-0.55, -0.85], [0, 0.5], [0.4, 1.45], [0.7, 1], [1, 0.3]]);
        knee[0] = to(knee[0], [[-0.55, 1.75], [-0.2, 1.3], [0, 0.18], [0.45, 0.08], [1, 0.6]]);
        foot[0] = -0.55 * w;
        thigh[1] = to(thigh[1], [[-0.5, 0.25], [0.4, -0.18], [1, 0]]);
        knee[1] = to(knee[1], [[0, 0.3]]);
        arm[0] = to(arm[0], [[-0.5, 0.6], [0.4, -1.1]]);
        arm[1] = to(arm[1], [[-0.5, -1], [0.4, 1]]);
        elbow[0] = to(elbow[0], [[0, 0.4]]);
        elbow[1] = to(elbow[1], [[0, 0.5]]);
        out[0] = to(out[0], [[0, 0.45]]);
        out[1] = to(out[1], [[0, 0.75]]);
        lean = to(lean, [[-0.5, 0.1], [0.1, -0.08], [0.45, -0.24], [1, 0.05]]);
      } else if (p.trick !== undefined) {
        // passement de jambe : le corps penche d'un côté, la jambe contourne le ballon, puis il part de l'autre
        const sway = Math.sin(p.trick * Math.PI * 2) * (p.trickSide ?? 1);
        const a = -0.42 * sway;
        [up, right] = [mix(up, Math.cos(a), right, Math.sin(a)), mix(right, Math.cos(a), up, -Math.sin(a))];
        spread += 0.42 * Math.abs(sway);
        const leg = sway > 0 ? 0 : 1;
        thigh[leg] = lerp(thigh[leg], 0.75, Math.abs(sway));
        knee[leg] = lerp(knee[leg], 0.5, Math.abs(sway));
        out[0] = out[1] = 0.18 + 0.6 * Math.abs(sway);
      }
      break;
  }

  // jambes, depuis le bassin
  const side = (i: number) => (i ? 1 : -1);
  const raw = [0, 1].map((i) => {
    const lateral = mix(right, side(i), up, 0);
    const dir = (a: number) => add(mix(front, Math.sin(a), up, -Math.cos(a)), lateral, spread);
    const hip = add([0, 0, 0], lateral, HIP);
    const kn = add(hip, dir(thigh[i]), THIGH);
    const shin = thigh[i] - knee[i];
    const ankle = add(kn, dir(shin), SHIN);
    // pointe vers le bas quand la jambe est derrière, talon d'abord quand elle se pose devant
    const pitch = foot[i] ?? clamp(shin * (shin < 0 ? 0.75 : 0.6), -1.2, 0.5);
    return { hip, knee: kn, ankle, toe: add(ankle, mix(front, Math.cos(pitch), up, Math.sin(pitch)), FOOT) };
  });
  const root: Vec = pelvis ?? [0, 0, lift + FOOT_R - Math.min(...raw.flatMap((l) => [l.ankle[2], l.toe[2]]))];
  const at = (v: Vec) => project(add(v, root));
  const legs = raw.map((l) => ({ hip: at(l.hip), knee: at(l.knee), ankle: at(l.ankle), toe: at(l.toe) }));

  // buste et bras ; les épaules tournent à l'opposé du bassin pendant la course
  const spine = mix(up, Math.cos(lean), front, Math.sin(lean));
  const neck = add(root, spine, TORSO);
  const twist = p.state === 'run' ? Math.sin(phase) * 0.22 * run : 0;
  const across = mix(right, Math.cos(twist), front, Math.sin(twist));
  const arms = [0, 1].map((i) => {
    const dir = (a: number, o: number): Vec => {
      const v = add(mix(front, Math.sin(a), spine, -Math.cos(a)), right, side(i) * o);
      const l = Math.hypot(v[0], v[1], v[2]);
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    const shoulder = add(add(neck, spine, -1.7), across, side(i) * (SHOULDER - 0.4));
    const el = add(shoulder, dir(arm[i], out[i]), UPPER_ARM);
    const hand = add(el, dir(arm[i] + elbow[i], out[i] * 0.5 - tuck), FOREARM);
    return { shoulder: project(shoulder), elbow: project(el), hand: project(hand) };
  });

  // largeur visible du buste : les épaules de face, l'épaisseur de profil
  const a = project(root);
  const b = project(neck);
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const facing = Math.abs((across[0] * (a.y - b.y) + (across[1] * YD - across[2]) * (b.x - a.x)) / len);
  const thick = DEPTH * (1 - facing * 0.5);
  return {
    legs,
    arms,
    pelvis: a,
    neck: b,
    head: project(add(neck, mix(spine, 0.75, up, 0.25), NECK + HEAD_R)),
    front,
    spine,
    chest: Math.hypot(SHOULDER * facing, thick),
    waist: Math.hypot(SHOULDER * 0.72 * facing, thick),
  };
}

/** Apparence tirée d'un nombre stable (voir lookOf) : peau, cheveux, coupe, chaussures. */
function appearance(look: number) {
  const pick = (n: number, div: number) => Math.floor(look / div) % n;
  const skin = pick(SKINS.length, 1);
  const cut = (['court', 'court', 'ras', 'court', 'volume', 'chignon', 'court'] as const)[pick(7, 30)];
  return {
    skin: SKINS[skin],
    // les cheveux clairs vont aux peaux claires
    hair: HAIRS[pick(HAIRS.length, 5) % (skin > 2 ? 4 : HAIRS.length)],
    cut,
    boots: BOOTS[pick(BOOTS.length, 210)],
  };
}

const shades = new Map<string, string>();
/** Couleur assombrie (k < 0) ou éclaircie (k > 0). */
function shade(hex: string, k: number) {
  if (!k) return hex;
  const id = hex + k;
  let s = shades.get(id);
  if (!s) {
    const c = hexToRgb(hex).map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k));
    s = `rgb(${c[0]},${c[1]},${c[2]})`;
    shades.set(id, s);
  }
  return s;
}

/** Ombre portée au sol : elle couvre l'emprise du corps et pâlit quand il décolle. */
export function drawFigureShadow(ctx: CanvasRenderingContext2D, p: FigurePose, size = 1) {
  const s = FIGURE_SCALE * size;
  const sk = skeleton(p);
  const feet = sk.legs.flatMap((l) => [l.ankle, l.toe]);
  const body = [sk.legs[0].ankle, sk.legs[1].ankle, sk.pelvis, sk.neck, sk.head];
  const x0 = Math.min(...body.map((q) => q.x));
  const x1 = Math.max(...body.map((q) => q.x));
  const y0 = Math.min(...body.map((q) => q.d)) * YD;
  const y1 = Math.max(...body.map((q) => q.d)) * YD;
  const low = Math.min(sk.pelvis.z, ...feet.map((q) => q.z));
  ctx.fillStyle = `rgba(14,30,20,${0.32 * clamp(1 - low / 26, 0.5, 1)})`;
  ctx.beginPath();
  ctx.ellipse(p.x + ((x0 + x1) / 2) * s, p.y + ((y0 + y1) / 2) * s, ((x1 - x0) / 2 + 4.5) * s, ((y1 - y0) / 2 + 2.6) * s, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** Segment de membre : deux extrémités avec leur rayon, et sa couleur. */
type Segment = [Pt, number, Pt, number, string];

function capsule(ctx: CanvasRenderingContext2D, a: Pt, ra: number, b: Pt, rb: number) {
  const t = Math.atan2(b.y - a.y, b.x - a.x);
  const q = Math.PI / 2;
  ctx.moveTo(a.x + Math.cos(t + q) * ra, a.y + Math.sin(t + q) * ra);
  ctx.arc(a.x, a.y, ra, t + q, t + 3 * q);
  ctx.arc(b.x, b.y, rb, t - q, t + q);
  ctx.closePath();
}

/** Contour d'un seul tenant, puis chaque segment avec sa face à l'ombre (lumière venant de la gauche). */
function drawLimb(ctx: CanvasRenderingContext2D, segments: Segment[], tone = 0) {
  ctx.beginPath();
  for (const [a, ra, b, rb] of segments) capsule(ctx, a, ra + LINE, b, rb + LINE);
  ctx.fillStyle = shade(segments[0][4], -0.45);
  ctx.fill();
  for (const [a, ra, b, rb, color] of segments) {
    ctx.beginPath();
    capsule(ctx, a, ra, b, rb);
    ctx.fillStyle = shade(color, -0.24 + tone);
    ctx.fill();
    ctx.beginPath();
    const lit = (q: Pt, r: number): Pt => ({ ...q, x: q.x - r * 0.24, y: q.y - r * 0.1 });
    capsule(ctx, lit(a, ra), ra * 0.76, lit(b, rb), rb * 0.76);
    ctx.fillStyle = shade(color, tone);
    ctx.fill();
  }
}

/** Traces de glissade derrière un tacle. */
function drawSkid(ctx: CanvasRenderingContext2D, p: FigurePose, size: number) {
  const k = FIGURE_SCALE * size;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(Math.atan2(p.fy, p.fx));
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.6 * k;
  ctx.beginPath();
  for (const o of [-4, 0, 4]) {
    ctx.moveTo((o ? -18 : -22) * k, o * k);
    ctx.lineTo(-8 * k, o * k);
  }
  ctx.stroke();
  ctx.restore();
}

/** assombrissement des membres du côté opposé à la caméra */
const FAR = -0.18;

export function drawFigure(ctx: CanvasRenderingContext2D, p: FigurePose, paint: FigurePaint, look: number, num: number, size = 1) {
  const sk = skeleton(p);
  const { skin, hair, cut, boots } = appearance(look);
  if (p.state === 'slide') drawSkid(ctx, p, size);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(FIGURE_SCALE * size, FIGURE_SCALE * size);

  const calf = (l: Leg): Segment[] => [
    [l.knee, SHIN_R * 1.08, l.ankle, SHIN_R * 0.82, skin],
    [along(l.knee, l.ankle, 0.3), SHIN_R * 1.12, l.ankle, SHIN_R * 0.86, paint.socks],
  ];
  const boot = (l: Leg, tone: number) => drawLimb(ctx, [[along(l.ankle, l.toe, -0.12), FOOT_R, l.toe, FOOT_R * 0.82, boots]], tone);
  // de face, un pied levé vers l'arrière passe derrière le short : le bas de la jambe se dessine en premier
  const trailing = (l: Leg) => p.state === 'run' && l.ankle.d < l.knee.d - 3;
  const drawLeg = (l: Leg, tone: number) => {
    const behind = trailing(l);
    drawLimb(ctx, [[l.hip, THIGH_R, l.knee, SHIN_R * 1.12, skin], ...(behind ? [] : calf(l))], tone);
    drawLimb(ctx, [[l.hip, THIGH_R * 1.08, along(l.hip, l.knee, 0.6), THIGH_R * 1.12, paint.shorts]], tone);
    if (!behind) boot(l, tone);
  };
  const drawArm = (a: Arm, tone: number) => {
    const g = paint.gloves;
    const palm = ARM_R * (g ? 1.5 : 0.98);
    drawLimb(
      ctx,
      [
        [a.shoulder, ARM_R, a.elbow, ARM_R * 0.9, skin],
        [a.elbow, ARM_R * 0.88, a.hand, ARM_R * 0.78, g ? paint.sleeve : skin],
        [a.hand, palm, a.hand, palm, g ? '#FFFFFF' : skin],
      ],
      tone,
    );
    drawLimb(ctx, [[a.shoulder, ARM_R * 1.2, along(a.shoulder, a.elbow, g ? 1 : 0.72), ARM_R * 1.22, paint.sleeve]], tone);
  };

  // du plus loin au plus près : bras arrière, jambes, buste, tête, bras avant
  const [l0, l1] = sk.legs;
  const [far, near] = l0.knee.d + l0.hip.d <= l1.knee.d + l1.hip.d ? [l0, l1] : [l1, l0];
  const farTone = Math.abs(l0.hip.d - l1.hip.d) < HIP * 0.8 ? 0 : FAR;
  const armBehind = (a: Arm) => (a.shoulder.d + a.elbow.d + a.hand.d) / 3 < sk.neck.d - 0.9;
  const headBehind = sk.head.d < sk.neck.d - 3;
  for (const a of sk.arms) if (armBehind(a)) drawArm(a, FAR);
  if (headBehind) drawHead(ctx, sk, skin, hair, cut);
  for (const l of [far, near]) {
    if (!trailing(l)) continue;
    const tone = l === far ? farTone : 0;
    boot(l, tone);
    drawLimb(ctx, calf(l), tone);
  }
  drawLeg(far, farTone);
  drawLimb(ctx, [[l0.hip, THIGH_R * 1.05, l1.hip, THIGH_R * 1.05, paint.shorts]]);
  drawLeg(near, 0);
  drawTorso(ctx, sk, p, paint, num);
  if (!headBehind) drawHead(ctx, sk, skin, hair, cut);
  for (const a of sk.arms) if (!armBehind(a)) drawArm(a, 0);
  ctx.restore();
}

/** Maillot : texture de la tenue étirée le long du buste, numéro quand on voit le dos. */
function drawTorso(ctx: CanvasRenderingContext2D, sk: Skeleton, p: FigurePose, paint: FigurePaint, num: number) {
  const dx = sk.neck.x - sk.pelvis.x;
  const dy = sk.neck.y - sk.pelvis.y;
  const len = Math.max(4.5, Math.hypot(dx, dy)) + 0.9;
  const { chest, waist } = sk;
  ctx.save();
  ctx.translate(sk.pelvis.x, sk.pelvis.y);
  ctx.rotate(Math.atan2(dy, dx) + Math.PI / 2);
  const outline = (grow: number) => {
    const s = chest + grow;
    const w = waist + grow;
    const top = -len - grow;
    const bottom = 1 + grow;
    ctx.beginPath();
    ctx.moveTo(-w, bottom);
    ctx.lineTo(-s, top + 3.4);
    ctx.quadraticCurveTo(-s, top + 0.5, -s * 0.45, top);
    ctx.lineTo(s * 0.45, top);
    ctx.quadraticCurveTo(s, top + 0.5, s, top + 3.4);
    ctx.lineTo(w, bottom);
    ctx.quadraticCurveTo(0, bottom + 1.2, -w, bottom);
    ctx.closePath();
  };
  outline(LINE);
  ctx.fillStyle = shade(paint.sleeve, -0.45);
  ctx.fill();
  outline(0);
  ctx.clip();
  ctx.drawImage(paint.shirt, -chest, -len, chest * 2, len + 2.4);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(-chest, -len - 2, chest * 0.42, len + 6);
  ctx.fillStyle = 'rgba(10,14,34,0.2)';
  ctx.fillRect(chest * 0.42, -len - 2, chest, len + 6);
  const upright = p.state === 'run' || p.state === 'hold' || p.state === 'celebrate';
  if (upright && p.fy < -0.3 && Math.abs(p.fx) < 0.82) {
    const x = -p.fx * chest * 0.3;
    ctx.font = `800 ${TORSO * (num > 9 ? 0.5 : 0.62)}px "Bricolage Grotesque", "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    if (paint.numLine) {
      ctx.strokeStyle = paint.numLine;
      ctx.lineWidth = 1.4;
      ctx.strokeText(String(num), x, -len * 0.5);
    }
    ctx.fillStyle = paint.num;
    ctx.fillText(String(num), x, -len * 0.5);
  }
  ctx.restore();
}

/** Cou, tête et cheveux, tournés à l'opposé du regard. */
function drawHead(ctx: CanvasRenderingContext2D, sk: Skeleton, skin: string, hair: string, cut: string) {
  const r = HEAD_R;
  const { x, y } = sk.head;
  const line = shade(hair, -0.4);
  const disc = (cx: number, cy: number, rad: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  };
  /** centre d'une masse de cheveux : recul depuis le visage, hauteur sur le crâne */
  const spot = (back: number, top: number): [number, number] => {
    const q = project(mix(sk.front, -back, sk.spine, top));
    return [x + q.x * r, y + q.y * r];
  };
  drawLimb(ctx, [[sk.neck, r * 0.5, sk.head, r * 0.45, skin]], -0.1);
  if (cut === 'volume') {
    const [hx, hy] = spot(0.28, 0.3);
    disc(hx, hy, r * 1.2 + LINE, line);
    disc(hx, hy, r * 1.2, shade(hair, -0.15));
    disc(hx - r * 0.2, hy - r * 0.15, r * 0.95, shade(hair, 0.08));
  } else if (cut === 'chignon') {
    const [hx, hy] = spot(1.05, 0.35);
    disc(hx, hy, r * 0.42 + LINE, line);
    disc(hx, hy, r * 0.42, hair);
  }
  disc(x, y, r + LINE, line);
  disc(x, y, r, shade(skin, -0.2));
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  disc(x - r * 0.16, y - r * 0.1, r * 0.92, skin);
  const [cx, cy] = spot(0.72, 0.5);
  const k = cut === 'ras' ? 0.86 : 1;
  const color = cut === 'ras' ? SHAVED[SKINS.indexOf(skin)] : hair;
  disc(cx, cy, r * k, shade(color, -0.12));
  disc(cx - r * 0.2, cy - r * 0.16, r * k * 0.8, shade(color, 0.12));
  ctx.restore();
}
