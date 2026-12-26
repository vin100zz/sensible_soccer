// Maquette : squelette articulé commun, quatre styles de dessin. « avant » = figurines actuelles.
import * as old from './figure_old';
import type { FigurePaint } from './figure_old';
import { hexToRgb } from './kits';
export { makeFigurePaint, HAIR, FIGURE_SCALE } from './figure_old';
export type { FigurePaint, FigureState } from './figure_old';

export interface FigurePose extends old.FigurePose {
  /** frappe : -1 armé … 0 contact … 1 fin du geste ; absent sinon */
  kick?: number;
  /** ampleur du geste, de la passe courte à la frappe */
  kickPow?: number;
  seed?: number;
  clock?: number;
}
type V = [number, number, number];
type P = { x: number; y: number; d: number; z: number };
const INK = '#1B2340';
const SKIN = ['#F3CDA6', '#E3AF80', '#C68C5C', '#94603A', '#6B4329'];
const HAIRS = ['#2A1D15', '#1A1A1A', '#4A2E1C', '#C9A15A', '#7A4A24', '#141414'];
const BOOTS = ['#1C1F2B', '#F6F6F2', '#FFD23C', '#FF5A3C', '#1C1F2B', '#38D6C4'];

interface Style {
  thigh: number; shin: number; torso: number; sh: number; hip: number; dep: number; head: number; neck: number;
  ua: number; fa: number; tw: number; sw: number; aw: number; boot: number; bootW: number;
  line: number; ink: boolean; eyes: boolean; hose: boolean; cycle: number; amp: number; bounce: number; scale: number; pixel?: number;
}
export const STYLES: Record<string, Style> = {
  trapu: { thigh: 6.2, shin: 6.4, torso: 8.4, sh: 4.8, hip: 2.6, dep: 3.5, head: 4.5, neck: -0.6, ua: 4.2, fa: 4, tw: 2.7, sw: 2, aw: 1.75, boot: 3.6, bootW: 1.7, line: 0.75, ink: true, eyes: true, hose: false, cycle: 42, amp: 1.05, bounce: 1.6, scale: 1.06 },
  athlete: { thigh: 8, shin: 8.4, torso: 10.2, sh: 4.5, hip: 2, dep: 2.7, head: 2.9, neck: 1.1, ua: 5.1, fa: 4.9, tw: 2.15, sw: 1.45, aw: 1.2, boot: 3.5, bootW: 1.15, line: 0.4, ink: false, eyes: false, hose: false, cycle: 50, amp: 1, bounce: 1.4, scale: 1.05 },
  cartoon: { thigh: 7.4, shin: 7.4, torso: 7.4, sh: 4.3, hip: 2, dep: 3.3, head: 4.5, neck: 0.2, ua: 5, fa: 5, tw: 1.8, sw: 1.45, aw: 1.35, boot: 5.4, bootW: 2.3, line: 1, ink: true, eyes: true, hose: true, cycle: 48, amp: 1.18, bounce: 3, scale: 1.05 },
  pixel: { thigh: 6.4, shin: 6.6, torso: 9, sh: 4.7, hip: 2.3, dep: 3.3, head: 4, neck: 0, ua: 4.6, fa: 4.4, tw: 2.5, sw: 1.9, aw: 1.6, boot: 3.6, bootW: 1.6, line: 0, ink: true, eyes: false, hose: false, cycle: 42, amp: 1.05, bounce: 1.5, scale: 1.08, pixel: 1.2 },
};
let current = 'trapu';
export const setStyle = (s: string) => { current = s; };

const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mix = (a: V, ka: number, b: V, kb: number): V => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** interpolation dans une table [temps, valeur] */
const keys = (t: number, k: [number, number][]) => {
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) if (t < k[i][0]) return lerp(k[i - 1][1], k[i][1], smooth(k[i - 1][0], k[i][0], t));
  return k[k.length - 1][1];
};
const memo = new Map<string, string>();
function shade(hex: string, k: number) {
  const id = hex + k;
  let r = memo.get(id);
  if (!r) {
    const c = hexToRgb(hex).map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k));
    memo.set(id, (r = '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')));
  }
  return r;
}

/** écrasement de la profondeur au sol : le corps est vu de trois quarts */
const YD = 0.55;

interface Leg { h: P; k: P; a: P; t: P; }
interface Arm { s: P; e: P; h: P; }
interface Skel { legs: Leg[]; arms: Arm[]; pel: P; neck: P; head: P; R: V; F: V; U: V; Ut: V; sh: number; wa: number; }

function skeleton(p: FigurePose, S: Style): Skel {
  let F: V = [p.fx, p.fy, 0];
  let R: V = [-p.fy, p.fx, 0];
  let U: V = [0, 0, 1];
  const L = S.thigh + S.shin;
  const amp = smooth(3, 95, p.speed);
  const ph = ((p.animT * 38) / S.cycle) * Math.PI * 2;
  let lean = 0.05 + 0.24 * amp;
  const th = [0, 0], kn = [0, 0], ft: (number | null)[] = [null, null];
  const al = [0, 0], el = [0, 0], out = [0.18, 0.18], tuck = [0, 0];
  let spread = 0.1 * (1 - amp);
  let lift = 0;
  let ground = true;
  let pelvis: V = [0, 0, 0];
  const breath = Math.sin((p.clock ?? 0) * 2.6 + (p.seed ?? 0));
  for (let i = 0; i < 2; i++) {
    const f = ph + i * Math.PI;
    const s = Math.sin(f);
    th[i] = amp * S.amp * (0.24 + 0.78 * s) + (1 - amp) * 0.1;
    // genou : très plié quand la jambe revient vers l'avant, presque tendu à l'appui
    kn[i] = 0.12 + amp * (0.18 + 1.75 * Math.max(0, Math.cos(f + 0.35)) ** 1.4) + (1 - amp) * 0.12;
    al[i] = -amp * 0.95 * s - 0.1 * amp;
    el[i] = 0.35 + 1.15 * amp;
  }
  lift = S.bounce * amp * Math.max(0, Math.abs(Math.sin(ph)) - 0.35) + (1 - amp) * 0.12 * breath;
  switch (p.state) {
    case 'slide': {
      const q = Math.min(1, p.stateT * 9);
      const up = smooth(0.42, 0.56, p.stateT);
      lean = lerp(-1.02 * q, 0.3, up);
      th[0] = lerp(1.52, 0.7, up); kn[0] = lerp(0.06, 1, up); ft[0] = lerp(1.1, 0, up);
      th[1] = lerp(1.15, -0.1, up); kn[1] = lerp(2.0, 1.2, up); spread = 0.16;
      al[0] = 0.9; el[0] = 0.4; out[0] = 0.7;
      al[1] = -0.75; el[1] = 0.1; out[1] = 0.6;
      ground = false;
      pelvis = [0, 0, lerp(2.6, L * 0.75, up)];
      break;
    }
    case 'down': {
      const q = Math.min(1, p.stateT * 5.5);
      const up = smooth(0.62, 0.9, p.stateT);
      lean = lerp(1.5 * q, 0.55, up);
      th[0] = lerp(-1.42 * q, 0.9, up); kn[0] = lerp(0.15 + 0.5 * Math.sin(p.stateT * 9) ** 2 * (1 - up), 1.7, up);
      th[1] = lerp(-1.5 * q, -0.3, up); kn[1] = lerp(0.1, 1.3, up); spread = 0.2;
      al[0] = 2.5 * q * (1 - up); al[1] = 2.2 * q * (1 - up); el[0] = 0.4; el[1] = 0.8; out[0] = out[1] = 0.35;
      ground = false;
      pelvis = [F[0] * 2 * q, F[1] * 2 * q, lerp(lerp(L * 0.9, 2.2, q), L * 0.62, up)];
      break;
    }
    case 'dive': {
      const d = (p.vx || p.fx) >= 0 ? 1 : -1;
      const q = Math.min(1, p.stateT * 8);
      const land = smooth(0.3, 0.5, p.stateT);
      const a = lerp(0, lerp(1.28, 1.5, land), q);
      U = [d * Math.sin(a), 0, Math.cos(a)];
      const f = p.fy < 0 ? -1 : 1;
      F = [0, f, 0];
      R = [-f * Math.cos(a), 0, f * d * Math.sin(a)];
      lean = 0.05;
      th[0] = 0.35; kn[0] = 0.75; th[1] = -0.25; kn[1] = 0.35; spread = 0.12;
      al[0] = al[1] = 2.95; el[0] = el[1] = 0.1; out[0] = out[1] = 0.3;
      ground = false;
      pelvis = [d * L * 0.75 * q, 0, lerp(L * 0.9, lerp(9.5, 3.2, land), q)];
      break;
    }
    case 'hold':
      al[0] = al[1] = 0.45; el[0] = el[1] = 1.35; out[0] = out[1] = 0.28; tuck[0] = tuck[1] = 0.62;
      break;
    case 'celebrate': {
      const j = Math.abs(Math.sin(p.stateT * 6));
      lift = j * 9;
      th[0] = 0.15 + j * 0.75; kn[0] = 0.2 + j * 1.5; th[1] = -0.05 - j * 0.1; kn[1] = 0.15 + j * 0.6;
      const w = Math.sin(p.stateT * 12) * 0.14;
      al[0] = al[1] = Math.PI; el[0] = el[1] = 0; out[0] = out[1] = 0.62 + w; spread = 0.18; lean = -0.08;
      break;
    }
    default:
      if (p.kick !== undefined) {
        const k = p.kick;
        const w = k < 0 ? smooth(-1, -0.6, k) : (1 - smooth(0.62, 1, k)) * (p.kickPow ?? 1);
        const put = (a: number[], i: number, v: number) => { a[i] = lerp(a[i], v, w); };
        put(th, 0, keys(k, [[-0.55, -0.85], [0, 0.5], [0.4, 1.45], [0.7, 1.0], [1, 0.3]]));
        put(kn, 0, keys(k, [[-0.55, 1.75], [-0.2, 1.3], [0, 0.18], [0.45, 0.08], [1, 0.6]]));
        put(th, 1, keys(k, [[-0.5, 0.25], [0.4, -0.18], [1, 0]]));
        put(kn, 1, 0.3);
        put(al, 0, keys(k, [[-0.5, 0.6], [0.4, -1.1]])); put(al, 1, keys(k, [[-0.5, -1.0], [0.4, 1.0]]));
        put(el, 0, 0.4); put(el, 1, 0.5); put(out, 0, 0.45); put(out, 1, 0.75);
        lean = lerp(lean, keys(k, [[-0.5, 0.1], [0.1, -0.08], [0.45, -0.24], [1, 0.05]]), w);
        ft[0] = lerp(0, -0.55, w);
      }
  }
  const side = (i: number) => (i ? 1 : -1);
  const hipHalf = S.hip;
  const raw = [0, 1].map((i) => {
    const r: V = mix(R, side(i), U, 0);
    const h: V = add([0, 0, 0], r, hipHalf);
    const dir = (a: number): V => add(mix(F, Math.sin(a), U, -Math.cos(a)), r, spread);
    const k = add(h, dir(th[i]), S.thigh);
    const a = add(k, dir(th[i] - kn[i]), S.shin);
    const sa = th[i] - kn[i];
    const q = ft[i] ?? clamp(sa < 0 ? sa * 0.75 : sa * 0.6, -1.2, 0.5);
    const t = add(a, mix(F, Math.cos(q), U, Math.sin(q)), S.boot);
    return { h, k, a, t };
  });
  if (ground) {
    const low = Math.min(...raw.flatMap((l) => [l.a[2] - S.bootW, l.t[2] - S.bootW]));
    pelvis = [0, 0, -low + lift];
  }
  const Ut = mix(U, Math.cos(lean), F, Math.sin(lean));
  const neck = add(pelvis, Ut, S.torso);
  const pr = (v: V): P => ({ x: v[0], y: v[1] * YD - v[2], d: v[1], z: v[2] });
  const at = (v: V) => pr(add(v, pelvis));
  const legs = raw.map((l) => ({ h: at(l.h), k: at(l.k), a: at(l.a), t: at(l.t) }));
  // les épaules tournent à l'opposé du bassin pendant la course
  const tw = p.state === 'run' ? Math.sin(ph) * 0.22 * amp : 0;
  const Rs = mix(R, Math.cos(tw), F, Math.sin(tw));
  const arms = [0, 1].map((i) => {
    const s = add(add(neck, Ut, -1.7), Rs, side(i) * (S.sh - 0.4));
    const dir = (a: number, o: number): V => {
      const v = add(mix(F, Math.sin(a), Ut, -Math.cos(a)), R, side(i) * o);
      const l = Math.hypot(...v);
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    const e = add(s, dir(al[i], out[i]), S.ua);
    const h = add(e, dir(al[i] + el[i], out[i] * 0.5 - tuck[i]), S.fa);
    return { s: pr(s), e: pr(e), h: pr(h) };
  });
  const head = pr(add(neck, mix(Ut, 0.75, U, 0.25), S.neck + S.head));
  const P0 = pr(pelvis), N = pr(neck);
  // demi-largeur visible du buste : de face les épaules, de profil l'épaisseur
  const ax = N.x - P0.x, ay = N.y - P0.y, al2 = Math.hypot(ax, ay) || 1;
  const across = Math.abs((Rs[0] * -ay + (Rs[1] * YD - Rs[2]) * ax) / al2);
  const sh = Math.hypot(S.sh * across, S.dep * 0.85 * (1 - across * 0.5));
  const wa = Math.hypot(S.sh * 0.72 * across, S.dep * 0.85 * (1 - across * 0.5));
  return { legs, arms, pel: P0, neck: N, head, R, F, U, Ut, sh, wa };
}

const look = (seed: number) => ({
  skin: SKIN[(seed * 7 + (seed >> 3)) % SKIN.length],
  hair: HAIRS[(seed * 5 + (seed >> 2)) % HAIRS.length],
  cut: [0, 0, 1, 0, 2, 3, 0][seed % 7],
  boot: BOOTS[(seed * 3 + (seed >> 4)) % BOOTS.length],
});

export function drawFigureShadow(ctx: CanvasRenderingContext2D, p: FigurePose, size = 1) {
  if (current === 'avant') return old.drawFigureShadow(ctx, p, size);
  const S = STYLES[current];
  const s = S.scale * size;
  const sk = skeleton(p, S);
  // l'ombre couvre l'emprise du corps au sol, pieds compris
  const pts = [sk.legs[0].a, sk.legs[1].a, sk.pel, sk.neck, sk.head];
  const gx = pts.map((q) => q.x), gy = pts.map((q) => q.d * YD);
  const x0 = Math.min(...gx), x1 = Math.max(...gx), y0 = Math.min(...gy), y1 = Math.max(...gy);
  const low = Math.min(sk.legs[0].t.z, sk.legs[1].t.z, sk.legs[0].a.z, sk.legs[1].a.z, sk.pel.z);
  ctx.fillStyle = `rgba(14,30,20,${0.32 * clamp(1 - low / 26, 0.5, 1)})`;
  ctx.beginPath();
  ctx.ellipse(p.x + ((x0 + x1) / 2) * s, p.y + ((y0 + y1) / 2) * s, ((x1 - x0) / 2 + 4.5) * s, ((y1 - y0) / 2 + 2.6) * s, 0, 0, Math.PI * 2);
  ctx.fill();
}

type C = CanvasRenderingContext2D;
function cap(ctx: C, a: P, ra: number, b: P, rb: number) {
  const t = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.moveTo(a.x + Math.cos(t + Math.PI / 2) * ra, a.y + Math.sin(t + Math.PI / 2) * ra);
  ctx.arc(a.x, a.y, ra, t + Math.PI / 2, t + Math.PI * 1.5);
  ctx.arc(b.x, b.y, rb, t - Math.PI / 2, t + Math.PI / 2);
  ctx.closePath();
}
const pl = (a: P, b: P, t: number): P => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), d: lerp(a.d, b.d, t), z: lerp(a.z, b.z, t) });

/** Un membre : contour d'un bloc, puis chaque morceau avec sa face à l'ombre. */
function limb(ctx: C, segs: [P, number, P, number, string][], line: number, ink: string | null, dark: number) {
  ctx.beginPath();
  for (const [a, ra, b, rb] of segs) cap(ctx, a, ra + line, b, rb + line);
  ctx.fillStyle = ink ?? shade(segs[0][4], -0.45);
  ctx.fill('nonzero');
  for (const [a, ra, b, rb, c] of segs) {
    ctx.beginPath();
    cap(ctx, a, ra, b, rb);
    ctx.fillStyle = shade(c, -0.24 + dark);
    ctx.fill();
    ctx.beginPath();
    const o = (q: P, r: number): P => ({ ...q, x: q.x - r * 0.24, y: q.y - r * 0.1 });
    cap(ctx, o(a, ra), ra * 0.76, o(b, rb), rb * 0.76);
    ctx.fillStyle = dark ? shade(c, dark) : c;
    ctx.fill();
  }
}
/** Jambe souple : même articulation, mais tracée en courbe. */
function hose(ctx: C, a: P, k: P, b: P, w: number, line: number, ink: string, cols: [string, number][]) {
  const n = 9;
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t;
    const kx = k.x * 1.35 - (a.x + b.x) * 0.175, ky = k.y * 1.35 - (a.y + b.y) * 0.175;
    return [u * u * a.x + 2 * u * t * kx + t * t * b.x, u * u * a.y + 2 * u * t * ky + t * t * b.y];
  });
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const run = (i0: number, i1: number, width: number, c: string) => {
    ctx.beginPath();
    pts.slice(i0, i1 + 1).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = c; ctx.lineWidth = width; ctx.stroke();
  };
  run(0, n, (w + line) * 2, ink);
  let from = 0;
  for (const [c, to] of cols) { const e = Math.round(to * n); run(from, e, w * 2, c); from = e; }
}

export function drawFigure(ctx: C, p: FigurePose, paint: FigurePaint, hairOld: string, num: number, size = 1) {
  if (current === 'avant') return old.drawFigure(ctx, p, paint, hairOld, num, size);
  const S = STYLES[current];
  if (S.pixel) return drawPixel(ctx, p, paint, num, size, S);
  const sk = skeleton(p, S);
  const lk = look(p.seed ?? num);
  const ink = S.ink ? INK : null;
  const ln = S.line;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(S.scale * size, S.scale * size);

  const bootC = lk.boot;
  // de face, un pied levé vers l'arrière passe derrière le short : le bas de jambe est dessiné en premier
  const behind = (l: Leg) => l.a.d < l.k.d - 3 && p.state === 'run';
  const drawBoot = (l: Leg, dk: number) => limb(ctx, [[pl(l.a, l.t, -0.12), S.bootW, l.t, S.bootW * 0.82, bootC]], ln, ink, dk);
  const drawLow = (l: Leg, far: boolean) => {
    const dk = far ? -0.18 : 0;
    drawBoot(l, dk);
    if (S.hose) hose(ctx, l.h, l.k, l.a, S.sw, ln, INK, [[far ? shade(lk.skin, -0.18) : lk.skin, 0.62], [far ? shade(paint.socks, -0.18) : paint.socks, 1]]);
    else limb(ctx, [[l.k, S.sw * 1.08, l.a, S.sw * 0.82, lk.skin], [pl(l.k, l.a, 0.3), S.sw * 1.12, l.a, S.sw * 0.86, paint.socks]], ln, ink, dk);
  };
  const drawLeg = (l: Leg, far: boolean) => {
    const dk = far ? -0.18 : 0;
    if (behind(l)) {
      if (!S.hose) limb(ctx, [[l.h, S.tw, l.k, S.sw * 1.12, lk.skin]], ln, ink, dk);
      limb(ctx, [[l.h, S.tw * (S.hose ? 1.25 : 1.08), pl(l.h, l.k, 0.6), S.tw * (S.hose ? 1.35 : 1.12), paint.shorts]], ln, ink, dk);
      return;
    }
    if (S.hose) {
      hose(ctx, l.h, l.k, l.a, S.sw, ln, INK, [[lk.skin, 0.62], [paint.socks, 1]].map(([c, t]) => [far ? shade(c as string, -0.18) : c, t]) as [string, number][]);
      const m = pl(l.h, l.k, 0.55);
      limb(ctx, [[l.h, S.tw * 1.25, m, S.tw * 1.35, paint.shorts]], ln, INK, dk);
    } else {
      const sock = pl(l.k, l.a, 0.3);
      limb(ctx, [
        [l.h, S.tw, l.k, S.sw * 1.12, lk.skin],
        [l.k, S.sw * 1.08, l.a, S.sw * 0.82, lk.skin],
        [sock, S.sw * 1.12, l.a, S.sw * 0.86, paint.socks],
      ], ln, ink, dk);
      limb(ctx, [[l.h, S.tw * 1.08, pl(l.h, l.k, 0.6), S.tw * 1.12, paint.shorts]], ln, ink, dk);
    }
    drawBoot(l, dk);
  };
  const hand = paint.gloves ? '#FFFFFF' : lk.skin;
  const drawArm = (a: Arm, far: boolean) => {
    const dk = far ? -0.18 : 0;
    limb(ctx, [
      [a.s, S.aw, a.e, S.aw * 0.9, lk.skin],
      [a.e, S.aw * 0.88, a.h, S.aw * 0.78, paint.gloves ? paint.sleeve : lk.skin],
      [a.h, S.aw * (paint.gloves ? 1.5 : 0.98), a.h, S.aw * (paint.gloves ? 1.5 : 0.98), hand],
    ], ln, ink, dk);
    limb(ctx, [[a.s, S.aw * 1.2, pl(a.s, a.e, paint.gloves ? 1 : 0.72), S.aw * 1.22, paint.sleeve]], ln, ink, dk);
  };

  const far = sk.legs[0].k.d + sk.legs[0].h.d <= sk.legs[1].k.d + sk.legs[1].h.d ? 0 : 1;
  const flat = Math.abs(sk.legs[0].h.d - sk.legs[1].h.d) < S.hip * 0.8;
  const armBack = sk.arms.map((a) => (a.s.d + a.e.d + a.h.d) / 3 < sk.neck.d - 0.9);
  sk.arms.forEach((a, i) => armBack[i] && drawArm(a, true));
  const headFirst = sk.head.d < sk.neck.d - 3;
  if (headFirst) drawHead(ctx, sk, S, lk);
  sk.legs.forEach((l, i) => behind(l) && drawLow(l, i === far && !flat));
  drawLeg(sk.legs[far], !flat);
  limb(ctx, [[sk.legs[0].h, S.tw * 1.05, sk.legs[1].h, S.tw * 1.05, paint.shorts]], ln, ink, 0);
  drawLeg(sk.legs[1 - far], false);

  // buste : le maillot suit l'axe du corps
  const dx = sk.neck.x - sk.pel.x, dy = sk.neck.y - sk.pel.y;
  const len = Math.max(4.5, Math.hypot(dx, dy)) + 0.9;
  ctx.save();
  ctx.translate(sk.pel.x, sk.pel.y);
  ctx.rotate(Math.atan2(dy, dx) + Math.PI / 2);
  const body = (g: number) => {
    const s = sk.sh + g, w = sk.wa + g, t = -len - g, b = 1 + g;
    ctx.beginPath();
    ctx.moveTo(-w, b);
    ctx.lineTo(-s, t + 3.4);
    ctx.quadraticCurveTo(-s, t + 0.5, -s * 0.45, t);
    ctx.lineTo(s * 0.45, t);
    ctx.quadraticCurveTo(s, t + 0.5, s, t + 3.4);
    ctx.lineTo(w, b);
    ctx.quadraticCurveTo(0, b + 1.2, -w, b);
    ctx.closePath();
  };
  body(ln);
  ctx.fillStyle = ink ?? shade(paint.sleeve, -0.45);
  ctx.fill();
  body(0);
  ctx.save();
  ctx.clip();
  ctx.drawImage(paint.shirt, -sk.sh, -len, sk.sh * 2, len + 2.4);
  ctx.fillStyle = 'rgba(10,14,34,0.2)';
  ctx.fillRect(sk.sh * 0.42, -len - 2, sk.sh, len + 6);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(-sk.sh, -len - 2, sk.sh * 0.42, len + 6);
  if (p.fy < -0.3 && Math.abs(p.fx) < 0.82 && p.state !== 'down' && p.state !== 'slide' && p.state !== 'dive') {
    const nx = -p.fx * sk.sh * 0.3;
    ctx.font = `900 ${S.torso * (num > 9 ? 0.5 : 0.62)}px Nunito, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    if (paint.numLine) { ctx.strokeStyle = paint.numLine; ctx.lineWidth = 1.4; ctx.strokeText(String(num), nx, -len * 0.5); }
    ctx.fillStyle = paint.num;
    ctx.fillText(String(num), nx, -len * 0.5);
  }
  ctx.restore();
  ctx.restore();

  if (!headFirst) drawHead(ctx, sk, S, lk);
  sk.arms.forEach((a, i) => armBack[i] || drawArm(a, false));
  ctx.restore();
}

function drawHead(ctx: C, sk: Skel, S: Style, lk: ReturnType<typeof look>) {
  const r = S.head, h = sk.head;
  const ink = S.ink ? INK : shade(lk.hair, -0.4);
  const pj = (v: V) => ({ x: v[0], y: v[1] * YD - v[2] });
  const circle = (x: number, y: number, q: number, c: string) => { ctx.beginPath(); ctx.arc(x, y, q, 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill(); };
  if (S.neck > 0.5) limb(ctx, [[sk.neck, r * 0.5, h, r * 0.45, lk.skin]], S.line, S.ink ? INK : null, -0.1);
  if (lk.cut === 2) {
    // coupe volumineuse
    const b = pj(mix(sk.F, -0.28, sk.Ut, 0.3));
    circle(h.x + b.x * r, h.y + b.y * r, r * 1.2 + S.line, ink);
    circle(h.x + b.x * r, h.y + b.y * r, r * 1.2, shade(lk.hair, -0.15));
    circle(h.x + b.x * r - r * 0.2, h.y + b.y * r - r * 0.15, r * 0.95, shade(lk.hair, 0.08));
  }
  if (lk.cut === 3) {
    // chignon
    const b = pj(mix(sk.F, -1.05, sk.Ut, 0.35));
    circle(h.x + b.x * r, h.y + b.y * r, r * 0.42 + S.line, ink);
    circle(h.x + b.x * r, h.y + b.y * r, r * 0.42, lk.hair);
  }
  circle(h.x, h.y, r + S.line, ink);
  circle(h.x, h.y, r, shade(lk.skin, -0.2));
  ctx.save();
  ctx.beginPath();
  ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
  ctx.clip();
  circle(h.x - r * 0.16, h.y - r * 0.1, r * 0.92, lk.skin);
  const o = pj(mix(sk.F, -0.72, sk.Ut, 0.5));
  const cut = lk.cut === 1 ? 0.86 : 1;
  const hx = h.x + o.x * r, hy = h.y + o.y * r;
  const hc = lk.cut === 1 ? shade(lk.skin, -0.42) : lk.hair;
  circle(hx, hy, r * cut, shade(hc, -0.12));
  circle(hx - r * 0.2, hy - r * 0.16, r * cut * 0.8, shade(hc, 0.12));
  ctx.restore();
  if (S.eyes) {
    for (const s of [-1, 1]) {
      const e = mix(mix(sk.F, 0.9, sk.R, s * 0.42), 1, sk.Ut, -0.06);
      if (e[1] * 0.9 + e[2] * 0.4 < 0.02) continue;
      const q = pj(e);
      ctx.beginPath();
      ctx.ellipse(h.x + q.x * r * 0.86, h.y + q.y * r * 0.86 + r * 0.02, r * 0.12, r * 0.19, 0, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
    }
  }
}

// ————— version pixel : le même squelette, posé sur une grille grossière —————
const GW = 64, GH = 56, OX = 32, OY = 42;
const cache = new Map<string, HTMLCanvasElement>();
function drawPixel(ctx: C, p0: FigurePose, paint: FigurePaint, num: number, size: number, S: Style) {
  const seed = p0.seed ?? num;
  // huit directions et huit images par foulée, comme sur les machines d'époque
  const a = (Math.round(Math.atan2(p0.fy, p0.fx) / (Math.PI / 4)) * Math.PI) / 4;
  const cyc = ((((p0.animT * 38) / S.cycle) % 1) + 1) % 1;
  const p: FigurePose = {
    ...p0, fx: Math.cos(a), fy: Math.sin(a), clock: 0, seed: 0,
    speed: p0.speed < 12 ? 0 : p0.speed < 60 ? 50 : 100,
    animT: ((Math.floor(cyc * 8) + 0.5) / 8) * (S.cycle / 38),
    stateT: Math.floor(p0.stateT * 14) / 14,
    kick: p0.kick === undefined ? undefined : Math.round(p0.kick * 5) / 5,
  };
  const key = [paint.sleeve, paint.shorts, paint.gloves, seed, a.toFixed(2), p.speed, p.speed ? p.animT.toFixed(3) : 0, p.state, p.state === 'run' || p.state === 'hold' ? 0 : p.stateT.toFixed(2), p.kick, p.kickPow?.toFixed(1), Math.sign(p.vx)].join();
  let c = cache.get(key);
  if (!c) cache.set(key, (c = raster(p, paint, seed, S)));
  if (cache.size > 6000) cache.clear();
  const px = S.pixel! * size;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(c, p0.x - OX * px, p0.y - OY * px, GW * px, GH * px);
  ctx.imageSmoothingEnabled = true;
}
function raster(p: FigurePose, paint: FigurePaint, seed: number, S: Style) {
  const sk = skeleton(p, S), lk = look(seed);
  const buf: (string | null)[] = new Array(GW * GH).fill(null);
  const u = S.scale / S.pixel!;
  const g = (q: P) => [OX + q.x * u, OY + q.y * u];
  const seg = (a: P, ra: number, b: P, rb: number, col: string | ((t: number, s: number) => string)) => {
    const [ax, ay] = g(a), [bx, by] = g(b);
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const qx = x + 0.5 - ax, qy = y + 0.5 - ay;
      const t = l2 ? clamp((qx * dx + qy * dy) / l2, 0, 1) : 0;
      const ex = qx - dx * t, ey = qy - dy * t;
      const r = Math.max(0.72, lerp(ra, rb, t) * u);
      if (ex * ex + ey * ey <= r * r) {
        const s = l2 ? (ex * -dy + ey * dx) / Math.sqrt(l2) / r : 0;
        buf[y * GW + x] = typeof col === 'string' ? (ex > r * 0.35 ? shade(col, -0.22) : col) : col(t, s);
      }
    }
  };
  const leg = (l: Leg, far: boolean) => {
    const k = (c: string) => (far ? shade(c, -0.2) : c);
    const boot = () => seg(l.a, S.bootW, l.t, S.bootW * 0.8, k(lk.boot === '#1C1F2B' ? '#2A2E40' : lk.boot));
    const low = l.a.d < l.k.d - 3 && p.state === 'run';
    if (low) boot();
    seg(l.k, S.sw, l.a, S.sw * 0.9, k(lk.skin));
    seg(pl(l.k, l.a, 0.35), S.sw, l.a, S.sw * 0.9, k(paint.socks));
    seg(l.h, S.tw, l.k, S.sw, k(lk.skin));
    seg(l.h, S.tw * 1.1, pl(l.h, l.k, 0.55), S.tw * 1.1, k(paint.shorts));
    if (!low) boot();
  };
  const arm = (m: Arm, far: boolean) => {
    const k = (c: string) => (far ? shade(c, -0.2) : c);
    seg(m.e, S.aw * 0.8, m.h, S.aw * 0.8, k(paint.gloves ? '#FFFFFF' : lk.skin));
    seg(m.s, S.aw * 1.05, m.e, S.aw, k(paint.sleeve));
  };
  const shirt = paint.shirt.getContext('2d')!.getImageData(0, 0, 52, 42).data;
  const hex = (i: number) => '#' + [0, 1, 2].map((n) => shirt[i + n].toString(16).padStart(2, '0')).join('');
  const back = sk.arms.map((m) => (m.s.d + m.e.d + m.h.d) / 3 < sk.neck.d - 0.9);
  sk.arms.forEach((m, i) => back[i] && arm(m, true));
  const far = sk.legs[0].k.d + sk.legs[0].h.d <= sk.legs[1].k.d + sk.legs[1].h.d ? 0 : 1;
  leg(sk.legs[far], Math.abs(sk.legs[0].h.d - sk.legs[1].h.d) > S.hip * 0.8);
  seg(sk.legs[0].h, S.tw, sk.legs[1].h, S.tw, paint.shorts);
  leg(sk.legs[1 - far], false);
  seg(pl(sk.pel, sk.neck, 0.18), sk.wa, pl(sk.pel, sk.neck, 0.72), sk.sh, (t, s) => {
    const c = hex((Math.floor(clamp(1 - t, 0.02, 0.98) * 42) * 52 + Math.floor(clamp((s + 1) / 2, 0.02, 0.98) * 52)) * 4);
    return s > 0.5 ? shade(c, -0.2) : c;
  });
  const h = sk.head, r = S.head;
  const o = mix(sk.F, -0.62, sk.Ut, 0.55);
  const hp: P = { ...h, x: h.x + o[0] * r, y: h.y + (o[1] * YD - o[2]) * r };
  seg(h, r, h, r, lk.skin);
  const hair = lk.cut === 1 ? shade(lk.skin, -0.35) : lk.hair;
  seg(hp, r * (lk.cut === 2 ? 1.1 : 0.88), hp, r * 0.88, hair);
  sk.arms.forEach((m, i) => back[i] || arm(m, false));
  const c = document.createElement('canvas');
  c.width = GW; c.height = GH;
  const q = c.getContext('2d')!;
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const v = buf[y * GW + x];
    const near = !v && ((x && buf[y * GW + x - 1]) || (x < GW - 1 && buf[y * GW + x + 1]) || (y && buf[(y - 1) * GW + x]) || (y < GH - 1 && buf[(y + 1) * GW + x]));
    if (!v && !near) continue;
    q.fillStyle = v ?? '#141A30';
    q.fillRect(x, y, 1, 1);
  }
  return c;
}
