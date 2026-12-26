import { BAR_Z, CIRCLE_R, GOAL_W, M, PEN_D, PEN_W, PITCH_H, PITCH_W, TUNING } from './config';
import type { Ball, Player, Team } from './entities';
import type { Match, Restart } from './match';
import { clamp, dist, distToSegment, lerp, norm, rand } from './math';

const W = PITCH_W;
const H = PITCH_H;

/** au-delà, la passe est levée */
export const LOFT_D = 25 * M;
const MAX_PASS = 38 * M;

/** Profondeur (0 = sa ligne de but, 1 = ligne adverse) d'un point pour une équipe. */
const depthOf = (t: Team, y: number) => (t.up ? 1 - y / H : y / H);
const yOfDepth = (t: Team, d: number) => (t.up ? H * (1 - d) : H * d);

// ————— hors-jeu —————

/** Ligne de hors-jeu, en profondeur : l'avant-dernier adversaire, ou le ballon, jamais avant le milieu du terrain. */
export function offsideDepth(m: Match, t: Team) {
  let last = -1;
  let second = -1;
  for (const q of t.opponent.players) {
    const d = depthOf(t, q.y);
    if (d > last) {
      second = last;
      last = d;
    } else if (d > second) second = d;
  }
  return Math.max(0.5, second, depthOf(t, m.ball.y));
}

export const offsideLineY = (m: Match, t: Team) => yOfDepth(t, offsideDepth(m, t));

/** À la même hauteur on n'est pas hors-jeu : l'attaquant a 30 cm de tolérance. */
export function isOffside(m: Match, p: Player) {
  return depthOf(p.team, p.y) > offsideDepth(m, p.team) + (0.3 * M) / H;
}

/** Ramène une destination derrière la ligne de hors-jeu, telle que le joueur l'a vue. */
function onside(p: Player, y: number) {
  return yOfDepth(p.team, Math.min(depthOf(p.team, y), p.lineSeen));
}

// ————— trajectoires —————

/** Vitesse initiale d'une passe au sol pour qu'elle arrive encore vivante à la distance d. */
export function groundPassSpeed(d: number) {
  return clamp(d * TUNING.groundFriction + 150, 200, TUNING.passSpeed * 1.5);
}

/** Durée d'une passe jusqu'à la distance d, au sol ou levée. */
export function passTime(d: number, total = d) {
  if (total > LOFT_D) return d / clamp(total * 0.95, 300, 640);
  const f = TUNING.groundFriction;
  return -Math.log(Math.max(0.08, 1 - (f * d) / groundPassSpeed(total))) / f;
}

/** Position du ballon libre dans t secondes ; low : à portée de pied, ou de tête devant le but. */
function ballAt(b: Ball, t: number): { x: number; y: number; low: boolean } {
  const g = TUNING.gravity;
  const tl = b.z > 0 || b.vz > 0 ? (b.vz + Math.sqrt(b.vz * b.vz + 2 * g * b.z)) / g : 0;
  const air = Math.min(t, tl);
  const f = TUNING.groundFriction + 0.08;
  const roll = t > tl ? ((1 - Math.exp(-f * (t - tl))) / f) * (tl > 0 ? 0.88 : 1) : 0;
  const z = t < tl ? b.z + b.vz * t - 0.5 * g * t * t : 0;
  const x = b.x + b.vx * (air + roll);
  const y = b.y + b.vy * (air + roll);
  // dans les surfaces, on va chercher le ballon de la tête
  const box = Math.min(y, H - y) < PEN_D && Math.abs(x - W / 2) < PEN_W / 2;
  return { x, y, low: z < (box && t < tl ? 40 : 14) };
}

/** Premier point où le joueur peut couper la trajectoire du ballon. */
export function intercept(b: Ball, p: Player): { x: number; y: number; t: number } {
  const sp = p.topSpeed * 0.92;
  let at = ballAt(b, 0);
  for (let t = 0; t <= 3; t += 0.1) {
    at = ballAt(b, t);
    if (at.low && dist(p.x, p.y, at.x, at.y) <= 10 + sp * t) return { x: at.x, y: at.y, t };
  }
  return { x: at.x, y: at.y, t: 3 + dist(p.x, p.y, at.x, at.y) / sp };
}

// ————— placement —————

/** Poste à tenir : bloc large et étagé avec le ballon, resserré et reculé sans lui. */
export function formationTarget(m: Match, p: Player): [number, number] {
  const t = p.team;
  const b = m.ball;
  const ballD = clamp(depthOf(t, b.y), 0, 1);
  const bx = clamp(b.x / W, 0, 1) - 0.5;
  const wide = Math.abs(p.base.x - 0.5) > 0.3;
  const a = t.attack;

  // hauteur de chaque ligne, avec et sans le ballon
  let att: number;
  let def: number;
  if (p.role === 'DEF') {
    att = 0.11 + 0.44 * ballD + (wide ? 0.07 : 0);
    def = Math.min(0.05 + 0.52 * ballD + (wide ? 0.015 : 0), 0.44, Math.max(ballD - 0.04, 0.05));
  } else if (p.role === 'MID') {
    att = 0.25 + 0.58 * ballD + (wide ? 0.07 : p.index % 2 ? 0.03 : -0.03);
    def = Math.min(0.13 + 0.6 * ballD, 0.6);
  } else {
    // un attaquant décroche entre les lignes, l'autre joue sur l'épaule du dernier défenseur
    att = 0.46 + 0.46 * ballD;
    if (p.index === 10 && ballD > 0.35) att = Math.max(att, Math.min(offsideDepth(m, t) - (p.runLead * M) / H, ballD + 0.3));
    def = Math.min(0.3 + 0.56 * ballD, 0.74) + (p.index % 2 ? 0.02 : -0.03);
  }
  let xa = 0.5 + (p.base.x - 0.5) * 1.1 + bx * 0.16;
  const xd = 0.5 + (p.base.x - 0.5) * 0.74 + bx * 0.42;

  // ballon dans le couloir près de la ligne de but : on occupe la surface et ses abords pour le centre en retrait
  if (ballD > 0.78 && Math.abs(bx) > 0.2 && !wide && p.role !== 'DEF') {
    const side = Math.sign(bx);
    if (p.role === 'FWD') {
      const near = (p.base.x - 0.5) * side > 0;
      xa = 0.5 + side * (near ? 0.07 : -0.09);
      att = near ? 0.94 : 0.9;
    } else {
      const near = (p.base.x - 0.5) * side > 0;
      xa = 0.5 + side * (near ? 0.16 : -0.06);
      att = near ? 0.84 : 0.81;
    }
  }
  const d = clamp(lerp(def, att, a), 0.04, 0.95);
  const x = clamp(lerp(xd, xa, a), 0.04, 0.96) * W;
  return [x, yOfDepth(t, d)];
}

export function kickoffSpot(p: Player, kicking: boolean): [number, number] {
  const t = p.team;
  if (kicking && p.index === 9) return [W / 2 - 4, H / 2 - t.forward * 14];
  let d = Math.min(p.base.d + 0.02, 0.46);
  let x = p.base.x * W;
  let y = yOfDepth(t, d);
  // l'équipe qui n'engage pas reste hors du rond central
  const dc = dist(x, y, W / 2, H / 2);
  if (dc < CIRCLE_R + 16) {
    d = 0.5 - (CIRCLE_R + 16) / H;
    y = yOfDepth(t, d);
    x = p.base.x * W;
  }
  return [x, y];
}

function moveTo(p: Player, tx: number, ty: number, dt: number, factor: number, faceBall?: { x: number; y: number }) {
  const d = dist(p.x, p.y, tx, ty);
  const [nx, ny] = norm(tx - p.x, ty - p.y);
  const sp = Math.min(p.topSpeed * factor, d * 4);
  p.steer(nx * sp, ny * sp, dt);
  if (sp > 25) p.face(nx, ny);
  else if (faceBall) p.face(faceBall.x - p.x, faceBall.y - p.y);
}

/** Replacement : au petit trot quand on est presque en place, en courant quand on est loin. */
function jogTo(m: Match, p: Player, tx: number, ty: number, dt: number, min = 0.3) {
  const d = dist(p.x, p.y, tx, ty);
  if (d < 0.8 * M) {
    p.steer(0, 0, dt);
    p.face(m.ball.x - p.x, m.ball.y - p.y);
    return;
  }
  moveTo(p, tx, ty, dt, clamp(min + (d - 3 * M) / (20 * M), min, 0.9), m.ball);
}

/** Distance (en pixels) de l'adversaire le plus proche d'un point. */
function space(t: Team, x: number, y: number) {
  let d = Infinity;
  for (const q of t.opponent.players) if (q.role !== 'GK') d = Math.min(d, dist(q.x, q.y, x, y));
  return d;
}

/** Chances qu'une passe arrive : chaque adversaire peut couper la trajectoire ou disputer la réception. */
function passOdds(t: Team, fx: number, fy: number, tx: number, ty: number, duel = true) {
  const d = dist(fx, fy, tx, ty);
  if (d < 1) return 1;
  const ux = (tx - fx) / d;
  const uy = (ty - fy) / d;
  const loft = d > LOFT_D;
  let odds = loft ? 0.8 : 1;
  for (const q of t.opponent.players) {
    const along = (q.x - fx) * ux + (q.y - fy) * uy;
    if (along < 4) continue;
    const end = along > d - 2 * M;
    if (end) {
      if (!duel) continue;
      const c = dist(q.x, q.y, tx, ty);
      odds *= clamp(0.45 + c / (6 * M), 0.3, 1);
    } else if (!loft) {
      const c = Math.abs((q.x - fx) * uy - (q.y - fy) * ux);
      const reach = 14 + q.topSpeed * 0.7 * Math.max(0, passTime(along, d) - 0.3);
      odds *= clamp(0.55 + (c - reach) / (4 * M), 0.08, 1);
    }
  }
  return odds;
}

/** Intérêt d'avoir le ballon à cet endroit : la progression, et surtout la proximité du but dans l'axe. */
function worth(t: Team, x: number, y: number) {
  const dg = dist(x, y, W / 2, t.targetGoalY) / M;
  const d = depthOf(t, y);
  // le couloir près de la ligne de but vaut cher aussi : c'est de là que partent les centres
  const wing = clamp(1 - Math.abs(Math.abs(x - W / 2) / W - 0.31) / 0.16, 0, 1) * clamp((d - 0.6) / 0.25, 0, 1) * clamp((0.99 - d) / 0.05, 0, 1);
  return 0.5 * d + 1.0 * Math.exp(-Math.max(0, dg - 7) / 11) + 0.3 * wing;
}

/** Point de réception d'un coéquipier en mouvement, s'il est servi maintenant. */
export function leadPoint(fx: number, fy: number, q: Player): [number, number] {
  let x = q.x;
  let y = q.y;
  for (let i = 0; i < 2; i++) {
    const t = Math.min(passTime(dist(fx, fy, x, y)), 1.8);
    x = q.x + q.vx * t * 0.85;
    y = q.y + q.vy * t * 0.85;
  }
  return [clamp(x, 12, W - 12), clamp(y, 12, H - 12)];
}

// ————— jeu d'équipe —————

/** Décisions collectives, quelques fois par seconde : qui presse, qui couvre, qui marque qui, où se démarquer. */
function planTeam(m: Match, team: Team) {
  const b = m.ball;
  const free = !b.dribbler && !b.holder;

  // presseur : le premier sur le ballon ; couverture : le suivant
  let best: Player | null = null;
  let second: Player | null = null;
  let bt = Infinity;
  let st = Infinity;
  for (const p of team.players) {
    if (p.role === 'GK' || p.state !== 'run' || m.isFlagged(p)) continue;
    let t = free ? intercept(b, p).t : dist(p.x, p.y, b.x, b.y) / p.topSpeed;
    if (p === team.chaser) t -= 0.25;
    if (t < bt) {
      second = best;
      st = bt;
      best = p;
      bt = t;
    } else if (t < st) {
      second = p;
      st = t;
    }
  }
  team.chaser = best;
  team.cover = second;

  // marquage : du plus dangereux au moins dangereux, chacun prend l'adversaire le plus proche de sa zone
  for (const p of team.players) p.mark = null;
  if (m.control === team) return;
  const threats = team.opponent.players
    .filter((q) => q.role !== 'GK' && q !== b.dribbler && depthOf(team, q.y) < 0.62)
    .sort((q, r) => depthOf(team, q.y) - depthOf(team, r.y));
  for (const q of threats) {
    let who: Player | null = null;
    let wd = 13 * M;
    for (const p of team.players) {
      if (p.role === 'GK' || p.role === 'FWD' || p.mark || p === best || p === second) continue;
      const [zx, zy] = formationTarget(m, p);
      const d = dist(zx, zy, q.x, q.y) * 0.6 + dist(p.x, p.y, q.x, q.y) * 0.4;
      if (d < wd) {
        wd = d;
        who = p;
      }
    }
    if (who) who.mark = q;
  }
}

export function updateTeamAI(m: Match, team: Team, dt: number) {
  const b = m.ball;
  const ours = m.control === team;
  // le bloc se déploie ou se replie progressivement après un changement de possession
  team.attack = clamp(team.attack + (ours ? dt / 1.8 : -dt / 1.4), 0, 1);

  team.planTimer -= dt;
  // temps de lecture : on ne réagit pas à une passe adverse à l'instant où elle part
  const reading = !b.dribbler && b.lastTouch?.team === team.opponent && b.touchAge < TUNING.aiReaction * 1.5;
  if (team.planTimer <= 0 && !reading) {
    team.planTimer = 0.25;
    planTeam(m, team);
  }

  for (const p of team.players) {
    if (m.state === 'play' && p === m.human) continue;
    if (m.state === 'restart' && p === m.restart?.taker) continue;
    if (p.state !== 'run' && p.state !== 'hold') continue;
    if (p.role === 'GK') {
      keeperAI(m, p, dt);
      continue;
    }
    if (m.state === 'play' && !m.dead) {
      if (b.dribbler === p) {
        carrierAI(m, p, dt);
        continue;
      }
      if (!b.dribbler && !b.holder) {
        // ballon libre : le receveur va au-devant, sinon le mieux placé des deux camps le dispute
        if (p === m.passTarget && b.lastTouch?.team === team) {
          goIntercept(m, p, dt);
          continue;
        }
        const passing = m.passTarget?.team === team;
        const justKicked = p === b.lastTouch && b.touchAge < 0.5;
        if (!passing && p === team.chaser && !team.human && !justKicked) {
          goIntercept(m, p, dt);
          continue;
        }
      }
      if (!ours && b.dribbler && !team.human && p === team.chaser) {
        press(m, p, dt);
        continue;
      }
      if (!ours && b.dribbler && p === (team.human ? firstOther(m, team) : team.cover)) {
        coverBall(m, p, dt);
        continue;
      }
    }
    if (ours) offTheBall(m, p, dt);
    else defend(m, p, dt);
  }
}

// ————— coups de pied arrêtés —————

/** Coup franc d'où l'on peut tirer directement. */
export function freeKickRange(r: Restart) {
  return dist(r.x, r.y, W / 2, r.team.targetGoalY) < 27 * M && Math.abs(r.x - W / 2) < 16 * M;
}

/** Tout le monde est en place : le mur est formé, ou la surface est vide avant un penalty. */
export function setPieceReady(m: Match, r: Restart) {
  if (r.kind === 'corner') return r.team.players.filter((p) => p !== r.taker && inCrossArea(r, p)).length > 2;
  return m.all.every((p) => {
    if (p === r.taker || p.role === 'GK') return true;
    if (r.kind === 'penalty') return Math.abs(p.y - r.team.targetGoalY) > PEN_D || Math.abs(p.x - W / 2) > PEN_W / 2;
    const spot = r.wall?.includes(p) && setPieceSpot(m, p);
    return !spot || dist(p.x, p.y, spot[0], spot[1]) < 1.2 * M;
  });
}

/** Place imposée sur coup de pied arrêté : le mur, ou l'attente hors de la surface sur penalty. */
function setPieceSpot(m: Match, p: Player): [number, number] | null {
  const r = m.restart ?? m.dead;
  if (!r) return null;
  const attacks = p.team === r.team;
  const gy = r.team.targetGoalY;
  const back = -r.team.forward;
  if (r.kind === 'penalty') {
    // défenseurs de l'équipe qui tire et attaquants de l'autre restent à leur poste
    if (p.role === (attacks ? 'DEF' : 'FWD')) return null;
    const i = attacks ? p.index - 7.5 : p.index - 4.5;
    return [W / 2 + (i + (attacks ? 0.5 : 0)) * 3.4 * M, gy + back * (PEN_D + (attacks ? 1.4 : 2.8) * M)];
  }
  if (r.kind === 'corner') {
    // côté du corner : 1 pour la droite de l'écran ; distances en mètres depuis l'axe et la ligne de but
    const side = Math.sign(r.x - W / 2);
    const plan: Record<number, [number, number]> = attacks
      ? { 9: [3.5, 6.5], 10: [-3, 8], 6: [1, 11.5], 7: [-7, 10.5], [side > 0 === r.team.up ? 5 : 8]: [-12, 17] }
      : { 1: [side > 0 === p.team.up ? -5 : 4, 3], 4: [side > 0 === p.team.up ? 4 : -5, 3], 2: [1.5, 5.5], 3: [-1.5, 7], 6: [0, 10.5], 7: [-5, 9.5] };
    const at = plan[p.index];
    return at ? [W / 2 + side * at[0] * M, gy + back * at[1] * M] : null;
  }
  if (r.kind === 'freekick' && !attacks && freeKickRange(r)) {
    const d = dist(r.x, r.y, W / 2, gy);
    // entre le ballon et le premier poteau, à 9,15 m
    const [ux, uy] = norm(W / 2 + Math.sign(r.x - W / 2) * GOAL_W * 0.2 - r.x, gy - r.y);
    const cx = r.x + ux * CIRCLE_R * 1.03;
    const cy = r.y + uy * CIRCLE_R * 1.03;
    if (!r.wall) {
      const size = Math.abs(r.x - W / 2) > 11 * M ? 2 : d < 23 * M ? 4 : 3;
      const near = (q: Player) => dist(q.x, q.y, cx, cy);
      // les plus proches, défenseurs mis à part, rangés sans avoir à se croiser
      const free = p.team.players.filter((q) => q.role === 'MID' || q.role === 'FWD').sort((a, b) => near(a) - near(b));
      r.wall = free.slice(0, size).sort((a, b) => (b.x - a.x) * uy - (b.y - a.y) * ux);
    }
    const i = r.wall.indexOf(p);
    if (i < 0) return null;
    const side = (i - (r.wall.length - 1) / 2) * 16;
    return [cx - uy * side, cy + ux * side];
  }
  return null;
}

/** L'adversaire se tient à distance du ballon posé, et le contourne s'il doit passer de l'autre côté. */
function around(r: Restart, p: Player, tx: number, ty: number): [number, number] {
  const room = r.kind === 'freekick' || r.kind === 'offside' ? CIRCLE_R : 6 * M;
  if (dist(tx, ty, r.x, r.y) < room * 1.03) {
    const [nx, ny] = norm(tx - r.x || 1, ty - r.y);
    tx = r.x + nx * room * 1.03;
    ty = r.y + ny * room * 1.03;
  }
  const [px, py] = [p.x - r.x, p.y - r.y];
  const inside = Math.hypot(px, py) < room;
  if (!inside && distToSegment(r.x, r.y, p.x, p.y, tx, ty) > room * 0.97) return [tx, ty];
  // il longe le cercle dans le sens le plus court, en s'écartant s'il est dedans
  const turn = (px * (ty - r.y) - py * (tx - r.x) < 0 ? -1 : 1) * (inside ? 0.25 : 0.5);
  const a = Math.atan2(py, px) + turn;
  return [r.x + Math.cos(a) * room * 1.15, r.y + Math.sin(a) * room * 1.15];
}

/** Zone où un centre peut être repris. */
const inCrossArea = (r: Restart, q: Player) => Math.abs(q.y - r.team.targetGoalY) < 15 * M && Math.abs(q.x - W / 2) < 13 * M;

/** Ballon levé devant le but : partenaire visé et point de chute. lateral oriente le choix, de -1 à 1. */
export function crossPoint(r: Restart, lateral = 0): { mate: Player | null; at: [number, number] } {
  const gy = r.team.targetGoalY;
  const mates = r.team.players.filter((q) => q !== r.taker && q.role !== 'GK' && inCrossArea(r, q));
  let mate: Player | null = mates[Math.floor(Math.random() * mates.length)] ?? null;
  if (lateral) for (const q of mates) if (mate && (q.x - mate.x) * lateral > 0) mate = q;
  if (mate) return { mate, at: [mate.x, mate.y] };
  return { mate, at: [W / 2 + (lateral * 5 + rand(-3, 3)) * M, gy - r.team.forward * rand(5.5, 11.5) * M] };
}

/** Équipe du joueur : le premier défenseur autre que lui assure la couverture. */
function firstOther(m: Match, team: Team) {
  return team.chaser !== m.human ? team.chaser : team.cover;
}

/** Va couper la trajectoire du ballon au premier point possible. */
export function goIntercept(m: Match, p: Player, dt: number) {
  const b = m.ball;
  const at = intercept(b, p);
  const d = dist(p.x, p.y, at.x, at.y);
  moveTo(p, at.x, at.y, dt, 1);
  if (d < 8) p.face(b.x - p.x, b.y - p.y);
}

/** Pressing : le défenseur se place entre le ballon et son but, temporise, puis va au contact par à-coups. */
function press(m: Match, p: Player, dt: number) {
  const b = m.ball;
  const t = p.team;
  const depth = depthOf(t, b.y);
  const d = dist(p.x, p.y, b.x, b.y);
  p.lungeT -= dt;
  if (p.lungeT < -0.6) {
    // plus près de son but, on attend moins ; un bon tacleur se lance plus souvent
    p.lungeT = (rand(0.9, 2) * (depth < 0.3 ? 0.45 : 1) * (1.3 - 0.5 * p.stat('tck'))) / TUNING.aiPress;
  }
  const lunging = p.lungeT < 0 && d < 5 * M;
  if (lunging) {
    moveTo(p, b.x + b.vx * 0.12, b.y + b.vy * 0.12, dt, 1.02 * TUNING.aiSpeed);
    // il se jette plus volontiers au milieu que dans sa surface, où la faute coûte un penalty
    const risk = depth < 0.17 ? 0.4 : 1;
    if (d < 32 && Math.random() < dt * (0.5 + 0.5 * p.stat('tck')) * risk * TUNING.aiPress) {
      p.face(b.x - p.x, b.y - p.y);
      m.startSlide(p);
    }
    return;
  }
  // dans le camp adverse on laisse construire, dans le sien on serre
  const gap = lerp(1.7, 4.5, clamp((depth - 0.45) / 0.3, 0, 1)) * M;
  const [nx, ny] = norm(W / 2 - b.x, t.ownGoalY - b.y);
  moveTo(p, b.x + nx * gap + b.vx * 0.25, b.y + ny * gap + b.vy * 0.25, dt, (d > 8 * M ? 0.92 : 0.98) * TUNING.aiSpeed);
  if (d < 6 * M) p.face(b.x - p.x, b.y - p.y);
}

/** Deuxième défenseur : en retrait du premier, dans l'axe du but. */
function coverBall(m: Match, p: Player, dt: number) {
  const b = m.ball;
  const t = p.team;
  const [nx, ny] = norm(W / 2 - b.x, t.ownGoalY - b.y);
  const gap = Math.min(6.5 * M, dist(b.x, b.y, W / 2, t.ownGoalY) * 0.5);
  const [fx, fy] = formationTarget(m, p);
  // s'il est loin du ballon, il garde plutôt sa place dans le bloc
  const k = clamp(1.4 - dist(p.x, p.y, b.x, b.y) / (16 * M), 0, 1);
  jogTo(m, p, lerp(fx, b.x + nx * gap, k), lerp(fy, b.y + ny * gap, k), dt, 0.6);
}

/** Sans le ballon : tenir sa zone, en se rapprochant de l'adversaire à surveiller. */
function defend(m: Match, p: Player, dt: number) {
  const r = m.restart ?? m.dead;
  const spot = setPieceSpot(m, p);
  if (r && spot) {
    const [sx, sy] = r.kind === 'penalty' ? spot : around(r, p, spot[0], spot[1]);
    if (dist(p.x, p.y, spot[0], spot[1]) < 1.5 * M) moveTo(p, sx, sy, dt, 0.6, m.ball);
    else jogTo(m, p, sx, sy, dt, 0.95);
    return;
  }
  let [tx, ty] = formationTarget(m, p);
  const q = p.mark;
  const t = p.team;
  let urgency = 0.32;
  if (q) {
    const depth = depthOf(t, q.y);
    const danger = clamp(1.1 - depth / 0.5, 0, 1);
    const gap = lerp(4.5, 2.7, danger) * M;
    const [nx, ny] = norm(W / 2 - q.x, t.ownGoalY - q.y);
    const k = lerp(0.3, 0.65, danger);
    tx = lerp(tx, q.x + nx * gap, k);
    ty = lerp(ty, q.y + ny * gap, k);
    urgency = lerp(0.32, 0.62, danger);
  }
  if (r && r.team !== t) [tx, ty] = around(r, p, tx, ty);
  jogTo(m, p, tx, ty, dt, urgency);
}

/** Avec le ballon : les plus proches viennent en soutien, les attaquants font des appels, les autres écartent. */
function offTheBall(m: Match, p: Player, dt: number) {
  const b = m.ball;
  const t = p.team;
  const spot = setPieceSpot(m, p);
  if (spot) {
    p.runT = 0;
    jogTo(m, p, spot[0], spot[1], dt, 0.85);
    return;
  }
  p.runT -= dt;
  p.offT -= dt;
  if (p.offT <= 0) {
    p.offT = rand(0.35, 0.6);
    // un joueur qui lit bien le jeu reste derrière la ligne, un autre s'y laisse parfois prendre
    p.runLead = rand(-2.4, 1.4) + 1.2 * p.stat('dec') - (p.runT > 0 ? 2.6 : 0);
    p.lineSeen = offsideDepth(m, t) - (p.runLead * M) / H;
    if (p.runT <= 0) {
      findSpace(m, p);
      maybeRun(m, p);
    }
  }
  if (p.runT > 0) {
    // l'appel longe la ligne sans la franchir : c'est la passe qui ouvre la course
    moveTo(p, p.spotX, onside(p, p.spotY), dt, 1);
    return;
  }
  // un soutien se rend vite disponible quand le porteur est pressé
  const c = b.dribbler;
  const hot = c && c.team === t && space(t, c.x, c.y) < 3.5 * M && dist(p.x, p.y, c.x, c.y) < 18 * M;
  // hors-jeu, il se replace vite pour redevenir jouable
  const min = hot || isOffside(m, p) ? 0.7 : 0.34;
  jogTo(m, p, p.spotX, onside(p, p.spotY), dt, min);
}

/** Cherche autour de son poste un endroit libre où la passe peut arriver. */
function findSpace(m: Match, p: Player) {
  const t = p.team;
  const src = m.passTarget?.team === t && !m.ball.dribbler ? m.passTarget : m.ball;
  const [fx, fy] = formationTarget(m, p);
  let bx = fx;
  let by = fy;
  const d0 = dist(fx, fy, src.x, src.y);
  // rang parmi les plus proches du ballon : les trois premiers offrent un appui court
  let rank = 0;
  for (const q of t.players) {
    if (q !== p && q.role !== 'GK' && q !== m.ball.dribbler && dist(q.x, q.y, src.x, src.y) < dist(p.x, p.y, src.x, src.y)) rank++;
  }
  if (rank < 3 && d0 > 14 * M) {
    const k = (14 * M) / d0;
    bx = lerp(fx, src.x + (fx - src.x) * k, 0.75);
    by = lerp(fy, src.y + (fy - src.y) * k, 0.75);
  }
  let best = -Infinity;
  for (let i = 0; i < 13; i++) {
    // le poste lui-même, puis deux couronnes de points autour
    const a = (i * Math.PI) / 3 + (i > 6 ? Math.PI / 6 : 0);
    const r = i === 0 ? 0 : i <= 6 ? 4.5 * M : 8.5 * M;
    const x = clamp(bx + Math.cos(a) * r, 1.5 * M, W - 1.5 * M);
    const y = onside(p, clamp(by + Math.sin(a) * r, 2 * M, H - 2 * M));
    const ds = dist(x, y, src.x, src.y);
    let s = passOdds(t, src.x, src.y, x, y) + 0.45 * Math.min(1, space(t, x, y) / (8 * M));
    s += 0.6 * worth(t, x, y) - 0.3 * (r / (8.5 * M)) - 0.2 * Math.min(1, dist(x, y, p.x, p.y) / (12 * M));
    if (ds < 8 * M) s -= (1 - ds / (8 * M)) * 1.2;
    for (const q of t.players) {
      if (q === p || q.role === 'GK') continue;
      const dq = dist(x, y, q.spotX || q.x, q.spotY || q.y);
      if (dq < 9 * M) s -= (1 - dq / (9 * M)) * 0.7;
    }
    if (s > best) {
      best = s;
      p.spotX = x;
      p.spotY = y;
    }
  }
}

/** Appel en profondeur dans le dos de la défense, quand le porteur a le temps de lever la tête. */
function maybeRun(m: Match, p: Player) {
  const t = p.team;
  const c = m.ball.dribbler;
  if (p.runT > -1 || !c || c.team !== t || p.role === 'DEF') return;
  const depth = depthOf(t, p.y);
  if (depthOf(t, c.y) < 0.35 || depth < 0.45 || depth > 0.88) return;
  if (dist(p.x, p.y, c.x, c.y) > 32 * M || space(t, c.x, c.y) < 2.5 * M) return;
  if (t.players.filter((q) => q.runT > 0).length > 1) return;
  if (Math.random() > (p.role === 'FWD' ? 0.6 : 0.3)) return;
  // course vers l'intervalle le moins gardé derrière la ligne
  let best = -Infinity;
  for (let i = -2; i <= 2; i++) {
    const x = clamp(p.x + i * 5 * M, 5 * M, W - 5 * M);
    const y = yOfDepth(t, Math.min(depth + 0.17, 0.92));
    const s = space(t, x, y) / (6 * M) + worth(t, x, y) - Math.abs(i) * 0.12;
    if (s > best) {
      best = s;
      p.spotX = x;
      p.spotY = y;
    }
  }
  p.runT = rand(1.3, 2);
  // pendant sa course, il garde un œil sur la ligne
  p.offT = Math.min(p.runT, 0.6);
}

// ————— porteur du ballon —————

/** Chances de marquer d'ici : distance, angle et défenseurs dans l'axe du tir. */
function shotValue(t: Team, x: number, y: number) {
  const gy = t.targetGoalY;
  const d = dist(x, y, W / 2, gy) / M;
  const angle = Math.abs(y - gy) / M / Math.max(d, 0.1);
  let v = Math.exp(-Math.max(0, d - 6) / 9) * clamp(angle * 1.3, 0, 1);
  for (const q of t.opponent.players) {
    if (q.role === 'GK') continue;
    const along = ((W / 2 - x) * (q.x - x) + (gy - y) * (q.y - y)) / (d * M);
    if (along < 5 || along > d * M) continue;
    const c = Math.abs((W / 2 - x) * (q.y - y) - (gy - y) * (q.x - x)) / (d * M);
    if (c < 1.3 * M) v *= 0.55;
  }
  return v;
}

function carrierAI(m: Match, p: Player, dt: number) {
  const t = p.team;
  const b = m.ball;
  const gx = W / 2;
  const gy = t.targetGoalY;
  const near = space(t, p.x, p.y);
  const depth = depthOf(t, p.y);
  // lancé dans le dos de la défense : plus personne entre lui et le gardien
  const away = depth > 0.52 && clearPath(t, p);
  // un défenseur à la traîne gêne bien moins qu'un défenseur en face
  const pressure = clamp(1 - (near - 1.1 * M) / (2.8 * M), 0, 1) * (away ? 0.35 : 1);
  p.ownT += dt;

  p.aiTimer -= dt;
  if (p.aiTimer <= 0) {
    p.aiTimer = TUNING.aiReaction * rand(0.7, 1.3) * (1.2 - 0.4 * p.stat('dec'));

    const v = shotValue(t, p.x, p.y);
    // seul face au gardien, il s'approche avant de frapper
    const wait = away && dist(p.x, p.y, gx, gy) > 13 * M ? 0.3 : 0;
    if (v > 0.205 + wait - 0.12 * p.stat('lon') - 0.1 * pressure - (p.ownT > 2 ? 0.05 : 0)) {
      // plutôt du côté que le gardien laisse ouvert
      const open = Math.sign(gx - t.opponent.keeper.x) || 1;
      const side = Math.random() < 0.5 + 0.35 * p.stat('fin') ? open : -open;
      const [nx, ny] = norm(gx + side * (GOAL_W / 2 - 22) - b.x, gy - b.y);
      m.shoot(p, nx, ny, rand(0.55, 0.8 + 0.2 * p.stat('fin')), rand(-0.15, 0.15), 1 + 0.8 * pressure);
      return;
    }

    // garder le ballon a de la valeur tant qu'on a du temps et de l'espace devant soi
    p.aiDir = driveDir(t, p);
    const ahead = clamp(space(t, p.x + p.aiDir[0] * 6 * M, p.y + p.aiDir[1] * 6 * M) / (8 * M), 0, 1);
    // devant, on joue plus vite
    const patience = TUNING.aiPatience * (depthOf(t, p.y) > 0.66 ? 0.65 : 1);
    const keep = 1.02 + (away ? 0.35 : 0) + 0.22 * ahead + 0.12 * p.stat('dri') * pressure - 0.6 * pressure - (0.16 / patience) * Math.max(0, p.ownT - patience);
    // le temps de contrôler et de lever la tête : avant cela, seule une occasion nette part tout de suite
    const settle = 0.6 * clamp(1 - p.ownT / (0.9 * patience), 0, 1) * (1 - pressure);
    const pass = choosePass(m, p);
    if (pass && pass.score > keep + settle) {
      m.passTo(p, pass.mate, 0, 0, pass.loft, pass.at);
      return;
    }
  }

  // conduite tranquille quand rien ne presse, accélération dans l'espace ou près du but
  const calm = near > 6 * M && depth < 0.55;
  // en échappée, il pousse son ballon et court presque à pleine vitesse
  const sp = p.topSpeed * TUNING.aiSpeed * (away ? 1.02 : TUNING.dribbleSlow) * (calm ? 0.55 : 1);
  p.steer(p.aiDir[0] * sp, p.aiDir[1] * sp, dt);
  p.face(p.aiDir[0], p.aiDir[1]);
}

/** Aucun joueur de champ adverse dans le couloir entre le porteur et le but. */
function clearPath(t: Team, p: Player) {
  const gx = W / 2;
  const gy = t.targetGoalY;
  const d = dist(p.x, p.y, gx, gy);
  const [ux, uy] = norm(gx - p.x, gy - p.y);
  return !t.opponent.players.some((q) => {
    if (q.role === 'GK') return false;
    const along = (q.x - p.x) * ux + (q.y - p.y) * uy;
    if (along < 0.5 * M || along > d) return false;
    return Math.abs((q.x - p.x) * uy - (q.y - p.y) * ux) < 2.5 * M + 0.3 * along;
  });
}

/** Meilleure direction de conduite parmi douze : vers l'avant, là où l'espace est libre. */
function driveDir(t: Team, p: Player): [number, number] {
  const here = worth(t, p.x, p.y);
  let best = -Infinity;
  let dir: [number, number] = [0, t.forward];
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const x = p.x + ux * 5 * M;
    const y = p.y + uy * 5 * M;
    let s = (worth(t, x, y) - here) * 7;
    s += 0.9 * Math.min(1, space(t, x, y) / (6 * M)) + 0.5 * Math.min(1, space(t, p.x + ux * 2 * M, p.y + uy * 2 * M) / (3 * M));
    if (x < 2 * M || x > W - 2 * M || y < 2 * M || y > H - 2 * M) s -= 1;
    // évite de changer de cap à chaque décision
    s += 0.25 * (ux * p.fx + uy * p.fy);
    if (s > best) {
      best = s;
      dir = [ux, uy];
    }
  }
  return dir;
}

interface PassChoice {
  mate: Player;
  score: number;
  /** passe dans l'espace : point visé */
  at?: [number, number];
  loft?: boolean;
}

/** Meilleure passe pour l'ordinateur : sûreté, progression, espace du receveur, profondeur et côté libre. */
function choosePass(m: Match, p: Player): PassChoice | null {
  const t = p.team;
  const b = m.ball;
  const here = worth(t, p.x, p.y);
  const depth = depthOf(t, p.y);
  // une perte près de son but coûte cher
  const cost = 0.3 + 1.35 * (1 - depth);
  // côté bouché : adversaires massés autour du ballon, ou trop de touches de suite dans le même couloir
  let around = 0;
  for (const q of t.opponent.players) if (dist(q.x, q.y, b.x, b.y) < 15 * M) around++;
  const stale = clamp((t.flankRun - 2) / 3, 0, 1);
  const crowd = Math.max(clamp((around - 2) / 3, 0, 1), stale);

  let best: PassChoice | null = null;
  const consider = (c: PassChoice) => {
    // un joueur qui lit mal le jeu choisit moins bien
    c.score += rand(-0.14, 0.14) * (1.1 - p.stat('dec'));
    if (!best || c.score > best.score) best = c;
  };

  // l'appréciation du hors-jeu à la passe est à quelques dizaines de centimètres près
  const limit = offsideDepth(m, t) + (rand(0, 4.5) * (1.2 - p.stat('dec')) * M) / H;
  for (const mate of t.players) {
    // un joueur lancé à pleine vitesse est plus difficile à juger
    const slack = mate.runT > 0 ? (5 * M) / H : 0;
    if (mate === p || mate.state !== 'run' || depthOf(t, mate.y) > limit + slack) continue;
    if (mate.role === 'GK' && depth > 0.4) continue;
    const [x, y] = leadPoint(b.x, b.y, mate);
    const d = dist(b.x, b.y, x, y);
    const open = space(t, x, y);
    if (d > 5 * M && d < MAX_PASS) {
      const gain = worth(t, x, y) - here;
      const across = Math.abs(x - b.x) / W;
      let s = 0.88 - (1 - passOdds(t, b.x, b.y, x, y)) * cost + (gain > 0 ? 1.6 : 1.9) * gain + 0.22 * Math.min(1, open / (7 * M));
      s -= Math.max(0, d / M - 20) * 0.012 * (1 - 0.8 * crowd);
      // renversement : on cherche le côté libre quand le nôtre est bouché
      s += (0.12 + 0.4 * crowd) * clamp((across - 0.22) / 0.3, 0, 1) * clamp((open - 5 * M) / (7 * M), 0, 1);
      if (across < 0.2 && gain < 0.05) s -= 0.16 * stale;
      // redoublements : rendre le ballon n'a d'intérêt que pour avancer
      const again = t.recent.filter((q) => q === mate).length;
      s -= (gain > 0.06 ? 0.04 : 0.1) * again;
      if (mate === p.gotFrom) s -= gain > 0.06 ? 0.05 : 0.2;
      if (mate.role === 'GK') s -= 0.3;
      consider({ mate, score: s });
    }
    if (mate.role !== 'GK') {
      const deep = throughBall(m, p, mate);
      // centre vers un partenaire dans la surface, repris de la tête ou du pied
      const wideX = Math.abs(p.x - W / 2) / W;
      if (wideX > 0.2 && depth > 0.72 && Math.abs(x - W / 2) < 0.19 * W && Math.abs(y - t.targetGoalY) < 15 * M) {
        const odds = clamp(0.42 + (open - M) / (6 * M), 0.3, 0.8);
        consider({ mate, score: 1.06 - (1 - odds) * cost * 0.7 + 1.1 * (worth(t, x, y) - here), at: [x, y], loft: true });
      }
      if (deep) consider({ mate, score: 1.02 + (mate.runT > 0 ? 0.12 : 0) - (1 - deep.odds) * cost + 1.6 * (worth(t, deep.x, deep.y) - here), at: [deep.x, deep.y] });
    }
  }
  return best;
}

/** Passe dans le dos de la défense : un point que le coéquipier atteint avant tout le monde, gardien compris. */
function throughBall(m: Match, p: Player, mate: Player): { x: number; y: number; odds: number } | null {
  const t = p.team;
  const b = m.ball;
  const line = offsideDepth(m, t);
  const md = depthOf(t, mate.y);
  if (md < line - (9 * M) / H || line > 0.88 || depthOf(t, b.y) > line - (2 * M) / H) return null;
  let best: { x: number; y: number; odds: number } | null = null;
  for (const ahead of [6, 10, 14]) {
    for (const side of [-5, 0, 5]) {
      const x = clamp(mate.x + side * M, 3 * M, W - 3 * M);
      const y = yOfDepth(t, Math.min(line + (ahead * M) / H, 0.95));
      const d = dist(b.x, b.y, x, y);
      if (d > 32 * M || d < 7 * M) continue;
      const tb = passTime(d);
      const tm = 0.15 + dist(mate.x, mate.y, x, y) / (mate.topSpeed * 0.95);
      // le ballon ne doit pas l'attendre trop longtemps
      if (tm > tb + 0.9) continue;
      const arrive = Math.max(tb, tm);
      let margin = Infinity;
      for (const q of t.opponent.players) margin = Math.min(margin, 0.35 + dist(q.x, q.y, x, y) / (q.topSpeed * 0.95) - arrive);
      const odds = clamp(0.5 + margin * 0.9, 0, 0.95) * passOdds(t, b.x, b.y, x, y, false);
      if (!best || odds > best.odds) best = { x, y, odds };
    }
  }
  return best && best.odds > 0.35 ? best : null;
}

/** Passe du joueur vers l'avant : dans la course du coéquipier s'il peut gagner le duel dans le dos de la défense. */
export function humanPassPoint(m: Match, p: Player, mate: Player | null, dir: [number, number]): [number, number] | undefined {
  if (!mate || mate.role === 'GK' || dir[1] * p.team.forward < 0.5 || isOffside(m, mate)) return undefined;
  const deep = throughBall(m, p, mate);
  return deep && deep.odds > 0.45 ? [deep.x, deep.y] : undefined;
}

/** Receveur de la passe du joueur, dans la direction visée. */
export function bestPassTarget(m: Match, p: Player, cone: [number, number]): Player | null {
  const b = m.ball;
  let best: Player | null = null;
  let bs = -Infinity;
  for (const mate of p.team.players) {
    if (mate === p || mate.state !== 'run') continue;
    const [x, y] = leadPoint(b.x, b.y, mate);
    const d = dist(p.x, p.y, x, y);
    if (d < 3 * M || d > MAX_PASS) continue;
    // l'alignement avec la flèche l'emporte, puis la distance ; à égalité, la ligne de passe ouverte
    const c = ((x - p.x) * cone[0] + (y - p.y) * cone[1]) / d;
    if (c < 0.78) continue;
    const s = c * 3.2 - d / (34 * M) + 0.35 * passOdds(p.team, b.x, b.y, x, y) - (mate.role === 'GK' ? 0.4 : 0) - (isOffside(m, mate) ? 0.6 : 0);
    if (s > bs) {
      bs = s;
      best = mate;
    }
  }
  return best;
}

// ————— gardien —————

function keeperAI(m: Match, p: Player, dt: number) {
  const t = p.team;
  const b = m.ball;
  const gy = t.ownGoalY;

  if (b.holder === p) {
    p.holdT += dt;
    p.vx = p.vy = 0;
    if (p.state === 'run') p.setState('hold');
    p.face(0, t.forward);
    // il attend que ses défenseurs s'écartent, puis relance court si c'est possible
    if (p.holdT > 1.8 && m.state === 'play') {
      p.setState('run');
      keeperRelease(m, p);
      p.touchCooldown = 0.6;
    }
    return;
  }
  if (p.state !== 'run') return;

  // penalty : sur sa ligne jusqu'à la frappe
  const dead = m.restart ?? m.dead;
  if (dead?.kind === 'penalty' && dead.team !== t) {
    moveTo(p, W / 2, gy + t.forward * 5, dt, 0.95, b);
    p.face(0, t.forward);
    return;
  }

  // tir cadré : plongeon si le ballon passe à portée
  const toward = b.vy * -t.forward;
  // il lit la frappe un court instant avant de partir : une frappe placée de près le prend de vitesse
  if (!b.holder && toward > 220 && m.control !== t && b.touchAge > 0.3 - 0.12 * p.stat('ref')) {
    const tHit = (p.y - b.y) / b.vy;
    if (tHit > 0 && tHit < 0.55) {
      const px = b.x + b.vx * tHit;
      const pz = b.z + b.vz * tHit - 0.5 * TUNING.gravity * tHit * tHit;
      const off = px - p.x;
      if (Math.abs(off) > 14 && Math.abs(off) < 80 + 40 * p.stat('ref') && pz < BAR_Z + 14 && Math.abs(px - W / 2) < GOAL_W / 2 + 26) {
        p.setState('dive');
        const reach = 0.46 * TUNING.keeperReach * (0.8 + 0.35 * p.stat('ref'));
        // lecture imparfaite : plus la frappe est proche, plus il se trompe ; un bon gardien se trompe moins
        const far = dist(p.x, p.y, b.x, b.y) / M;
        const misread = rand(-1, 1) * 125 * (1.25 - 0.55 * p.stat('ref')) * clamp(1.5 - far / 14, 0.45, 1);
        p.vx = clamp((off + misread) / Math.max(tHit, 0.2), -reach, reach);
        p.vy = 0;
        return;
      }
    }
  }

  // placement : sur la ligne ballon-but, sort un peu quand le ballon approche
  const bd = Math.abs(b.y - gy);
  const k = clamp(bd / (44 * M), 0, 1);
  let tx = W / 2 + clamp((b.x - W / 2) * 0.3, -GOAL_W / 2 + 8, GOAL_W / 2 - 8);
  let ty = gy + t.forward * (16 + 30 * (1 - k));
  // il ne sort pas sur un ballon que son équipe maîtrise
  const ownPass = m.passTarget?.team === t && m.passTarget !== p;
  const inBox = bd < PEN_D && Math.abs(b.x - W / 2) < PEN_W / 2;
  if ((inBox && b.z < 30 && dist(p.x, p.y, b.x, b.y) < 8.5 * M && !b.dribbler && !ownPass && b.speed < 380) || (m.passTarget === p && !b.dribbler)) {
    const at = intercept(b, p);
    tx = at.x;
    ty = at.y;
  }
  moveTo(p, tx, ty, dt, 0.95, b);
  if (p.speed < 30) p.face(b.x - p.x, b.y - p.y);
}

/** Relance du gardien : au plus libre des joueurs proches, sinon un long ballon devant. */
function keeperRelease(m: Match, p: Player) {
  const pass = choosePass(m, p);
  if (pass && pass.score > 0.75) {
    m.passTo(p, pass.mate, 0, 0, false, pass.at);
    return;
  }
  const mates = p.team.players.filter((q) => q !== p && q.role !== 'DEF' && q.state === 'run');
  m.passTo(p, mates[Math.floor(Math.random() * mates.length)] ?? null, 0, p.team.forward, true);
}

/** Remise en jeu par l'ordinateur. */
export function aiTakeRestart(m: Match, r: Restart) {
  const p = r.taker;
  if (r.kind === 'penalty') {
    // un côté, rarement plein centre
    const lateral = Math.random() < 0.1 ? 0 : (Math.random() < 0.5 ? -1 : 1) * rand(0.45, 0.67);
    m.setPieceShot(p, lateral, rand(0.45, 0.8), 0, 0.8);
    return;
  }
  const range = dist(r.x, r.y, W / 2, r.team.targetGoalY) / M;
  if (r.kind === 'freekick' && freeKickRange(r) && Math.random() < 1.5 - range / 24) {
    // par-dessus le mur, vers le côté que le gardien laisse ouvert, avec un peu d'effet
    const open = Math.sign(W / 2 - r.team.opponent.keeper.x) || 1;
    m.setPieceShot(p, open * rand(0.4, 0.67), rand(0.35, 0.65), rand(-0.3, 0.3), 0.9);
    return;
  }
  if (r.kind === 'corner' || (r.kind === 'freekick' && range < 38)) {
    const c = crossPoint(r);
    if (r.kind === 'corner' || c.mate) {
      m.passTo(p, c.mate, 0, 0, true, c.at);
      return;
    }
  }
  if (r.kind === 'goalkick') {
    keeperRelease(m, p);
    return;
  }
  const pass = choosePass(m, p);
  m.passTo(p, pass?.mate ?? null, r.ix, r.iy, false, pass?.at);
}
