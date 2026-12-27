import { Club, drawLogo, GameData, Kit } from './data';
import { hexToRgb, patternZone } from './kits';

/** Maillot à plat, dessiné aux couleurs et au motif du club, pour l'écran de choix. */
const W = 1000;
const H = 1100;
const SCALE = 0.9;

const BODY =
  'M388 84 C340 104 290 116 246 138 C226 220 238 300 250 372 C262 560 254 800 246 1030 C400 1062 600 1062 754 1030 C746 800 738 560 750 372 C762 300 774 220 754 138 C710 116 660 104 612 84 C580 190 420 190 388 84Z';
const LEFT = 'M250 136 C180 176 130 300 62 452 C108 492 160 516 214 526 C232 470 244 420 251 372 C238 300 230 220 250 136Z';
const RIGHT = 'M750 136 C820 176 870 300 938 452 C892 492 840 516 786 526 C768 470 756 420 749 372 C762 300 770 220 750 136Z';
const NECK = 'M388 84 C420 190 580 190 612 84';

const DARK = 'rgba(10,5,25,.24)';
const LIGHT = 'rgba(255,255,255,.18)';
/** plis du tissu : tracé, épaisseur, couleur, flou */
const FOLDS: [string, number, string, number][] = [
  ['M262 390 C330 470 350 560 330 700', 20, DARK, 12],
  ['M286 386 C362 470 380 560 364 690', 14, LIGHT, 10],
  ['M738 390 C670 480 650 600 676 760', 24, DARK, 13],
  ['M710 392 C640 480 622 600 644 740', 14, LIGHT, 10],
  ['M300 1030 C330 940 320 860 350 790', 22, DARK, 13],
  ['M560 1050 C540 960 580 900 566 820', 22, DARK, 14],
  ['M130 410 C170 360 200 320 232 300', 14, DARK, 9],
  ['M870 410 C830 360 800 320 768 300', 14, DARK, 9],
];

const cache = new Map<string, HTMLCanvasElement>();

function make(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Motif du maillot étiré sur le buste, calculé à demi-définition. */
function patternCanvas(kit: Kit) {
  const c = make(W / 2, H / 2);
  const g = c.getContext('2d')!;
  const img = g.createImageData(c.width, c.height);
  const cols = kit.colors.map(hexToRgb);
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      const [r, v, b] = cols[patternZone(kit.pattern, 0.2 + (0.6 * (x * 2 - 250)) / 500, (y * 2 - 84) / 950)] ?? cols[0];
      const i = (y * c.width + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = v;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

export function jerseyCanvas(data: GameData, club: Club, kit: Kit): HTMLCanvasElement {
  const key = `${club.id}|${kit.pattern}|${kit.colors.join()}`;
  const known = cache.get(key);
  if (known) return known;

  const c = make(W * SCALE, H * SCALE);
  const g = c.getContext('2d')!;
  g.scale(SCALE, SCALE);
  const body = new Path2D(BODY);
  const left = new Path2D(LEFT);
  const right = new Path2D(RIGHT);
  const all = new Path2D();
  for (const p of [body, left, right]) all.addPath(p);
  const main = kit.colors[0];
  const trim = kit.colors[1] ?? main;
  const within = (p: Path2D, draw: () => void) => {
    g.save();
    g.clip(p);
    draw();
    g.restore();
  };
  const shade = (p: Path2D, box: [number, number, number, number], stops: [number, number][]) =>
    within(p, () => {
      const q = g.createLinearGradient(...box);
      for (const [at, a] of stops) q.addColorStop(at, `rgba(30,20,50,${a})`);
      g.globalCompositeOperation = 'multiply';
      g.fillStyle = q;
      g.fillRect(0, 0, W, H);
    });

  // intérieur du col
  const inner = new Path2D('M388 84 C430 62 570 62 612 84 C580 190 420 190 388 84Z');
  g.fillStyle = main;
  g.fill(inner);
  shade(inner, [0, 70, 0, 170], [[0, 0.15], [1, 0.6]]);

  const sleeve = kit.colors[patternZone(kit.pattern, 0.05, 0.25)] ?? main;
  const cuff = sleeve === trim ? main : trim;
  for (const [p, d] of [
    [left, 'M62 452 C108 492 160 516 214 526'],
    [right, 'M938 452 C892 492 840 516 786 526'],
  ] as const) {
    within(p, () => {
      g.fillStyle = sleeve;
      g.fillRect(0, 0, W, H);
      g.strokeStyle = cuff;
      g.lineWidth = 44;
      g.stroke(new Path2D(d));
    });
  }
  const pattern = patternCanvas(kit);
  within(body, () => g.drawImage(pattern, 0, 0, W, H));

  // volume
  shade(body, [240, 0, 760, 0], [[0, 0.38], [0.2, 0.04], [0.62, 0], [1, 0.5]]);
  shade(right, [780, 200, 940, 480], [[0, 0.12], [1, 0.45]]);
  shade(left, [240, 240, 90, 330], [[0, 0.35], [0.6, 0]]);
  // sans filtre de canvas (anciens Safari), les plis seraient des traits durs : on s'en passe
  if (typeof g.filter === 'string') {
    within(all, () => {
      g.lineCap = 'round';
      for (const [d, w, color, blur] of FOLDS) {
        g.filter = `blur(${blur * SCALE}px)`;
        g.strokeStyle = color;
        g.lineWidth = w;
        g.stroke(new Path2D(d));
      }
    });
  }

  // coutures et col
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(10,5,25,.35)';
  g.lineWidth = 2.4;
  g.stroke(new Path2D('M250 136 C230 220 238 300 251 372'));
  g.stroke(new Path2D('M750 136 C770 220 762 300 749 372'));
  g.strokeStyle = trim;
  g.lineWidth = 22;
  g.stroke(new Path2D(NECK));
  drawLogo(g, data, club, 574, 262, 88);

  // on garde les derniers maillots : parcourir les équipes reste instantané
  if (cache.size > 40) cache.delete(cache.keys().next().value!);
  cache.set(key, c);
  return c;
}
