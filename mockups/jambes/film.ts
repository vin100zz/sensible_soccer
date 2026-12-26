import { loadAtlas, loadImage } from './assets';
import { loadData, Club } from './data';
import { Match } from './match';
import { Renderer } from './render';
import { drawFigure, drawFigureShadow, FigurePose, makeFigurePaint, setStyle, STYLES } from './figure';
import { encode } from './mp4';
const W = window as any;
const q = new URLSearchParams(location.search);
const save = (name: string, b: BodyInit) => fetch(`/save?name=${name}`, { method: 'POST', body: b });
const STEP = 1 / 60;
const rng = (a: number) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const idle = { dx: 0, dy: 0, moving: false, firePressed: false, fireReleased: false, fireDown: false, backPressed: false, update() {} } as any;

/** deux équipes menées par l'ordinateur, hasard fixé : la même action pour tous les styles */
function game(a: Club, b: Club, seed: number) {
  Math.random = rng(seed);
  W.__t = 0;
  const m = new Match(idle, a, b) as any;
  m.teamA.human = false;
  const ghost = Object.create(m.teamA.players[9], { x: { value: -9999, writable: true }, y: { value: -9999, writable: true } });
  m.human = ghost;
  m.updateHuman = () => {}; m.updateSwitch = () => {};
  const kick = m.kick.bind(m);
  m.kick = (p: any, ...r: any[]) => { if (p.state === 'run' && !(m.restart?.kind === 'throw') && m.ball.z < 16) { p.kickAt = W.__t; p.kickPow = Math.round(Math.min(1, Math.max(0.45, Math.hypot(r[0], r[1]) / 620)) * 10) / 10; } kick(p, ...r); };
  if (m.restart?.taker) { /* engagement déjà posé */ }
  return { m, tick() { W.__t += STEP; m.update(STEP); m.human = ghost; } };
}
function scout(a: Club, b: Club) {
  const found: any[] = [];
  for (let seed = 1; seed <= 34; seed++) {
    const g = game(a, b, seed); let score = 0; const ev: [number, string][] = []; const was = new Map();
    for (let i = 0; i < 60 * 150; i++) {
      g.tick();
      for (const p of g.m.all) { if (p.state !== was.get(p) && p.state !== 'run') ev.push([W.__t, p.state]); was.set(p, p.state); }
      const s = g.m.teamA.score + g.m.teamB.score;
      if (s > score) {
        score = s; const t = W.__t; const near = ev.filter((e) => e[0] > t - 9 && e[0] <= t + 0.1);
        const c = (k: string) => near.filter((e) => e[1] === k).length;
        found.push({ seed, t: +t.toFixed(2), slide: c('slide'), down: c('down'), dive: c('dive'), y: Math.round(g.m.ball.y) });
      }
    }
  }
  return found.sort((x, y) => (y.slide > 0 ? 2 : 0) + y.down + y.dive * 2 - ((x.slide > 0 ? 2 : 0) + x.down + x.dive * 2));
}

// ————— gros plan : quatre ateliers —————
const CW = 640, CH = 360, Z = 4.6, LOOP = 6;
function studio(ctx: CanvasRenderingContext2D, t: number, A: Club, B: Club, ball: (x: number, y: number, z: number, roll: number) => void) {
  const pa = makeFigurePaint(A.home), pb = makeFigurePaint(B.home), gk = makeFigurePaint(A.home, '#F2C230');
  const base = (x: number, y: number, o: Partial<FigurePose>): FigurePose => ({ x, y, fx: 0, fy: 1, vx: 0, speed: 0, animT: 0, state: 'run', stateT: 0, clock: t, seed: 1, ...o });
  const cell = (i: number, title: string, items: { pose: FigurePose; paint: any; num: number }[], b?: [number, number, number, number]) => {
    const ox = (i % 2) * CW, oy = Math.floor(i / 2) * CH;
    ctx.save(); ctx.beginPath(); ctx.rect(ox, oy, CW, CH); ctx.clip();
    for (let k = 0; k < 4; k++) { ctx.fillStyle = (k + i) % 2 ? '#3f9e51' : '#48aa5b'; ctx.fillRect(ox + k * 160, oy, 160, CH); }
    ctx.translate(ox + CW / 2, oy + CH * 0.62); ctx.scale(Z, Z);
    items.forEach((it) => drawFigureShadow(ctx, it.pose));
    if (b) { ctx.fillStyle = 'rgba(14,30,20,.32)'; ctx.beginPath(); ctx.ellipse(b[0], b[1], 5, 2.4, 0, 0, 7); ctx.fill(); }
    const l = items.map((it) => ({ y: it.pose.y, f: () => drawFigure(ctx, it.pose, it.paint, '#4A2E1C', it.num) }));
    if (b) l.push({ y: b[1], f: () => ball(...b) });
    l.sort((p, r) => p.y - r.y).forEach((e) => e.f());
    ctx.restore();
    ctx.font = '800 22px Nunito, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(title).width;
    ctx.fillStyle = '#1B2340'; ctx.beginPath(); ctx.roundRect(ox + 16, oy + CH - 54, w + 28, 38, 19); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(title, ox + 30, oy + CH - 34);
  };
  // 1. course en boucle : toutes les directions
  const runner = (off: number) => {
    const w = (Math.PI * 2) / 3, a = t * w + off, rx = 48, ry = 18;
    const vx = -Math.sin(a) * rx * w, vy = Math.cos(a) * ry * w, sp = Math.hypot(vx, vy);
    let d = 0; const n = 200;
    for (let i = 0; i < n; i++) { const u = off + (t * w * (i + 0.5)) / n; d += Math.hypot(Math.sin(u) * rx, Math.cos(u) * ry) * ((t * w) / n); }
    return base(Math.cos(a) * rx, Math.sin(a) * ry + 9, { fx: vx / sp, fy: vy / sp, vx, speed: sp, animT: d / 38 });
  };
  const r1 = runner(0), r2 = runner(Math.PI);
  cell(0, 'Course', [{ pose: { ...r1, seed: 2 }, paint: pa, num: 7 }, { pose: { ...r2, seed: 12 }, paint: pb, num: 10 }]);
  // 2. frappe : élan, armé, contact, geste terminé
  {
    const u = t % 3, hit = 1.15, v0 = 105;
    const run = Math.min(u, 0.95), x = -72 + v0 * run + (u > 0.95 ? 9 * (1 - Math.exp(-(u - 0.95) * 9)) : 0);
    const speed = u < 0.95 ? v0 : v0 * Math.exp(-(u - 0.95) * 9);
    const kick = u < hit ? (u - hit) / 0.3 : (u - hit) / 0.5;
    const bx = u < hit ? 42 : 42 + (u - hit) * 330, bz = u < hit ? 0 : Math.max(0, (u - hit) * 80 - 130 * (u - hit) ** 2);
    cell(1, 'Frappe', [{ pose: base(x, 2, { fx: 1, fy: 0, vx: speed, speed, animT: (x + 72) / 38, kick: kick > -1 && kick < 1 ? kick : undefined, seed: 5 }), paint: pa, num: 9 }], [bx, 4, bz, u < hit ? 0 : (u - hit) * 330]);
  }
  // 3. tacle glissé et chute
  {
    const u = t % 3, c = 1.05;
    const vx = 72, x = -78 + vx * Math.min(u, c) + (u > c ? 12 * (1 - Math.exp(-(u - c) * 7)) : 0);
    const down = u >= c && u < c + 0.9;
    const back = u >= c + 0.9 ? Math.min(1, (u - c - 0.9) * 3) : 0;
    const v = pbase();
    function pbase() {
      return base(x, 0, { fx: 1, fy: 0, vx, speed: u < c ? vx : 0, animT: ((x + 78) / 38), state: down ? 'down' : 'run', stateT: down ? u - c : 0, seed: 12 + 0 * back });
    }
    const s0 = c - 0.16, sx = u < s0 ? 88 - 105 * u : 88 - 105 * s0 - (u - s0 < 0.55 ? 245 * ((1 - Math.exp(-2.2 * (u - s0))) / 2.2) : 245 * ((1 - Math.exp(-1.21)) / 2.2));
    const sl = u >= s0 && u < s0 + 0.55;
    const o = Math.max(-30, sx);
    const defender = base(o + 22, 9, { fx: -1, fy: 0, vx: -105, speed: u < s0 ? 105 : 0, animT: (105 * Math.min(u, s0)) / 38, state: sl ? 'slide' : 'run', stateT: sl ? u - s0 : 0, seed: 2 });
    const bx = u < c ? x + 11 : x + 11 - 0 - Math.min(1, u - c) * 0 + (u - c) * -10;
    const by = u < c ? 3 : 3 + (u - c) * 90;
    cell(2, 'Tacle et chute', [{ pose: v, paint: pb, num: 10 }, { pose: defender, paint: pa, num: 4 }], [bx, by, 0, x + (u > c ? (u - c) * 90 : 0)]);
  }
  // 4. gardien puis célébration
  {
    const u = t % 3, j = 0.7;
    const dive = u >= j && u < j + 0.75;
    const dx = u < j ? 0 : 34 * (1 - Math.exp(-Math.min(u - j, 0.75) * 4));
    const keeper = base(-46 + dx, 2, { fx: 0, fy: 1, vx: dive ? 90 : 0, state: dive ? 'dive' : 'run', stateT: dive ? u - j : 0, seed: 3 });
    const f = Math.min(1, u / (j + 0.2));
    const joy = base(58, 4, { state: 'celebrate', stateT: t % (Math.PI / 6 * 6), seed: 5 });
    const gone = u - j - 0.2;
    cell(3, 'Plongeon et but fêté', [{ pose: keeper, paint: gk, num: 1 }, { pose: joy, paint: pa, num: 9 }],
      gone < 0 ? [lerp(-60, -52 + 50, f), lerp(60, 6, f), 8 + 6 * f, u * 200] : [-2 + gone * 60, 6 + gone * 95, Math.max(0, 14 - gone * 30), u * 200]);
  }
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

(async () => {
  await Promise.all([document.fonts.load('40px "Lilita One"'), document.fonts.load('900 16px Nunito'), document.fonts.load('800 16px Nunito')]);
  const [atlas, data] = await Promise.all([loadAtlas(), loadData(loadImage)]);
  const A = data.clubs.find((c) => c.name === 'Man Utd')!, B = data.clubs.find((c) => c.name === 'Chelsea')!;
  const mode = q.get('mode'), style = q.get('style') ?? 'trapu';
  setStyle(style);
  if (mode === 'scout') return save('scout.json', JSON.stringify(scout(A, B).slice(0, 25)));
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const shot = q.get('at');
  const out = async (name: string, frames: number, rate: number, draw: (i: number) => void) => {
    if (shot) {
      const at = shot.split(',').map((s) => Math.round(+s * 60)); let i = 0;
      for (const f of at) { for (; i <= f; i++) draw(i); await save(`${name}_${f}.png`, await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!)))); }
    } else await save(`${name}.mp4`, (await encode(canvas, frames, 60, rate, draw)) as any);
  };
  if (mode === 'studio') {
    canvas.width = CW * 2; canvas.height = CH * 2;
    const ctx = canvas.getContext('2d')!;
    const ball = (x: number, y: number, z: number, roll: number) => {
      const f = atlas.frames[`ball${((Math.floor(roll / 9) % 4) + 4) % 4}`];
      ctx.save(); ctx.translate(x, y - z * 0.8 - 5.5); ctx.scale(0.52, 0.52); ctx.drawImage(atlas.img, f.x, f.y, f.w, f.h, -f.px, -f.py, f.w, f.h); ctx.restore();
    };
    await out(`studio_${style}`, LOOP * 60, 4e6, (i) => { ctx.setTransform(1, 0, 0, 1, 0, 0); studio(ctx, i / 60, A, B, ball); });
  } else if (mode === 'ligne') {
    canvas.width = 1600; canvas.height = 560;
    const ctx = canvas.getContext('2d')!;
    const pa = makeFigurePaint(A.home), names: [string, string][] = [['avant', 'Aujourd’hui'], ['trapu', 'Trapu'], ['athlete', 'Athlète'], ['cartoon', 'Cartoon'], ['pixel', 'Pixel']];
    await out('ligne', 480, 4e6, (i) => {
      const t = i / 60;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (let k = 0; k < 5; k++) { ctx.fillStyle = k % 2 ? '#3f9e51' : '#48aa5b'; ctx.fillRect(k * 320, 0, 320, 560); }
      names.forEach(([s, label], k) => {
        setStyle(s);
        // un tour complet sur soi-même en huit secondes, départ de trois quarts
        const a = Math.PI * 0.2 + (t * Math.PI) / 4;
        const cyc = s === 'avant' ? 38 : STYLES[s].cycle;
        const pose: FigurePose = { x: 0, y: 0, fx: Math.cos(a), fy: Math.sin(a), vx: 0, speed: 110, animT: (t * 2 * cyc) / 38, state: 'run', stateT: 0, seed: 5, clock: t };
        ctx.setTransform(9, 0, 0, 9, k * 320 + 160, 430);
        drawFigureShadow(ctx, pose); drawFigure(ctx, pose, pa, '#4A2E1C', 9);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.font = '400 34px "Lilita One"'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText(label, k * 320 + 160, 525);
      });
    });
  } else {
    const r = new Renderer(canvas, atlas, data) as any;
    if (q.get('vue')) (await import('./config')).TUNING.viewWidth = +q.get('vue')!;
    const g = game(A, B, +q.get('seed')!);
    r.cssW = 1600; r.cssH = 900; r.dpr = 1; canvas.width = 1600; canvas.height = 900;
    const t0 = +q.get('from')!, dur = +q.get('dur')!;
    while (W.__t < t0) { g.tick(); if (W.__t > t0 - 3) r.updateCamera(g.m, STEP); }
    await out(`match_${style}_${q.get('vue') ?? 1320}${shot ? '_s' + q.get('seed') : ''}`, Math.round(dur * 60), 4.2e6, () => { g.tick(); r.draw(g.m, STEP); });
  }
  await save(`fini_${mode}_${style}`, 'ok');
})().catch((e) => save('erreur.txt', String(e?.stack ?? e)));
