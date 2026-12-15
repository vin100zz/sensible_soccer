import { BAR_Z, CIRCLE_R, GOAL_W, PEN_D, PEN_W, PITCH_H, PITCH_W, TUNING } from './config';
import type { Player, Team } from './entities';
import type { Match, Restart } from './match';
import { clamp, dist, distToSegment, norm, rand } from './math';

const W = PITCH_W;
const H = PITCH_H;

/** Profondeur (0 = sa ligne de but, 1 = ligne adverse) d'un point pour une équipe. */
const depthOf = (t: Team, y: number) => (t.up ? 1 - y / H : y / H);
const yOfDepth = (t: Team, d: number) => (t.up ? H * (1 - d) : H * d);

/** Poste à tenir : la formation coulisse avec le ballon et monte quand on l'a. */
export function formationTarget(m: Match, p: Player): [number, number] {
  const t = p.team;
  const b = m.ball;
  const ballD = depthOf(t, b.y);
  const poss = m.possession();
  let d = p.base.d + (ballD - 0.45) * 0.55 + (poss === t ? 0.07 : poss ? -0.05 : 0);
  if (p.role === 'DEF') d = Math.min(d, Math.max(ballD - 0.04, 0.1));
  if (p.role === 'FWD') d = Math.max(d, 0.32);
  d = clamp(d, 0.05, 0.9);
  const x = clamp(p.base.x + (b.x / W - 0.5) * 0.45, 0.05, 0.95) * W;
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

export function updateTeamAI(m: Match, team: Team, dt: number) {
  const b = m.ball;
  const poss = m.possession();
  const carrier = poss === team ? m.carrier() : null;

  team.chaserTimer -= dt;
  if (team.chaserTimer <= 0) {
    team.chaserTimer = 0.25;
    let best: Player | null = null;
    let bd = Infinity;
    for (const p of team.players) {
      if (p.role === 'GK' || p.state !== 'run') continue;
      const d = dist(p.x, p.y, b.x + b.vx * 0.3, b.y + b.vy * 0.3);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    team.chaser = best;
  }

  for (const p of team.players) {
    if (m.state === 'play' && p === m.human) continue;
    if (m.state === 'restart' && p === m.restart?.taker) continue;
    if (p.state !== 'run' && p.state !== 'hold') continue;
    if (p.role === 'GK') {
      keeperAI(m, p, dt);
      continue;
    }
    if (m.state === 'play' && p === carrier && !team.human) {
      carrierAI(m, p, dt);
      continue;
    }
    if (m.state === 'play' && p === m.passTarget && !b.dribbler && b.lastTouch?.team === team && b.touchAge < 2.5) {
      meetPass(m, p, dt);
      continue;
    }
    if (m.state === 'play' && !team.human && poss !== team && p === team.chaser) {
      chase(m, p, dt);
      continue;
    }
    let [tx, ty] = formationTarget(m, p);
    if (m.state === 'restart' && m.restart && m.restart.team !== team) {
      // les adversaires laissent de l'espace au tireur
      const r = m.restart;
      const d = dist(tx, ty, r.x, r.y);
      if (d < 90) {
        const [nx, ny] = norm(tx - r.x, ty - r.y);
        tx = r.x + nx * 90;
        ty = r.y + ny * 90;
      }
    }
    moveTo(p, tx, ty, dt, 0.85, b);
  }
}

/** Le receveur d'une passe va à la rencontre du ballon, sur sa trajectoire. */
function meetPass(m: Match, p: Player, dt: number) {
  const b = m.ball;
  const sp = b.speed;
  let tx = b.x;
  let ty = b.y;
  if (sp > 40) {
    const [nx, ny] = [b.vx / sp, b.vy / sp];
    const along = Math.max(0, (p.x - b.x) * nx + (p.y - b.y) * ny);
    tx = b.x + nx * along;
    ty = b.y + ny * along;
  }
  moveTo(p, tx, ty, dt, 0.95);
  if (dist(p.x, p.y, tx, ty) < 6) p.face(b.x - p.x, b.y - p.y);
}

function chase(m: Match, p: Player, dt: number) {
  const b = m.ball;
  const t = clamp(dist(p.x, p.y, b.x, b.y) / p.topSpeed, 0, 1.2);
  moveTo(p, b.x + b.vx * t * 0.7, b.y + b.vy * t * 0.7, dt, TUNING.aiSpeed);
  const c = m.carrier();
  // au contact il tente de prendre le ballon ; parfois il préfère le tacle glissé
  if (c && c.team !== p.team && dist(p.x, p.y, b.x, b.y) < 28 && Math.random() < dt * (0.4 + 0.6 * p.stat('tck'))) {
    p.face(b.x - p.x, b.y - p.y);
    m.startSlide(p);
  }
}

function carrierAI(m: Match, p: Player, dt: number) {
  const t = p.team;
  const b = m.ball;
  const gx = W / 2;
  const gy = t.targetGoalY;
  const atFeet = b.dribbler === p;

  p.aiTimer -= dt;
  if (p.aiTimer <= 0 && atFeet) {
    p.aiTimer = TUNING.aiReaction + rand(0, 0.25);
    const dGoal = dist(p.x, p.y, gx, gy);
    let nearOpp = Infinity;
    for (const q of t.opponent.players) nearOpp = Math.min(nearOpp, dist(q.x, q.y, p.x, p.y));

    // portée de tir : plus grande pour un bon frappeur de loin
    const range = 220 + 160 * p.stat('lon');
    if (dGoal < range && Math.abs(p.x - gx) < 280) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const [nx, ny] = norm(gx + side * (GOAL_W / 2 - 16) - b.x, gy - b.y);
      m.shoot(p, nx, ny, rand(0.3, 0.55 + 0.3 * p.stat('fin')), rand(-0.25, 0.25));
      return;
    }
    // sous pression, le bon dribbleur garde plus souvent le ballon
    if (nearOpp < 60 && Math.random() < 0.75 - 0.4 * p.stat('dri')) {
      const mate = bestPassTarget(m, p, null);
      if (mate) {
        m.passTo(p, mate, 0, 0);
        return;
      }
    }
    // course vers le but, en zigzag, en s'écartant des adversaires proches
    let dx = gx + Math.sin(m.clock * 0.7 + p.index) * 180 - p.x;
    let dy = gy - p.y;
    [dx, dy] = norm(dx, dy);
    for (const q of t.opponent.players) {
      const d = dist(q.x, q.y, p.x, p.y);
      if (d < 110 && d > 0) {
        const w = (110 - d) / 110;
        dx += ((p.x - q.x) / d) * w * 1.2;
        dy += ((p.y - q.y) / d) * w * 0.5;
      }
    }
    p.aiDir = norm(dx, dy);
  }

  if (!atFeet && dist(p.x, p.y, b.x, b.y) > 22) {
    moveTo(p, b.x, b.y, dt, TUNING.aiSpeed);
  } else {
    const sp = p.topSpeed * TUNING.aiSpeed * TUNING.dribbleSlow;
    p.steer(p.aiDir[0] * sp, p.aiDir[1] * sp, dt);
    p.face(p.aiDir[0], p.aiDir[1]);
  }
}

/** Meilleur receveur : dans un cône donné (humain) ou selon l'espace et la progression (ordinateur). */
export function bestPassTarget(m: Match, p: Player, cone: [number, number] | null): Player | null {
  let best: Player | null = null;
  let bs = -Infinity;
  for (const mate of p.team.players) {
    if (mate === p || mate.role === 'GK' || mate.state !== 'run') continue;
    const dx = mate.x - p.x;
    const dy = mate.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d < 50 || d > 520) continue;
    let score: number;
    if (cone) {
      const c = (dx * cone[0] + dy * cone[1]) / d;
      if (c < 0.78) continue;
      score = c * 3 - d / 400;
    } else {
      const progress = (mate.y - p.y) * p.team.forward;
      let free = Infinity;
      let blocked = 0;
      for (const q of p.team.opponent.players) {
        free = Math.min(free, dist(q.x, q.y, mate.x, mate.y));
        if (distToSegment(q.x, q.y, p.x, p.y, mate.x, mate.y) < 22) blocked++;
      }
      score = progress / 250 + Math.min(free, 120) / 80 - d / 700 - blocked * 2;
    }
    if (score > bs) {
      bs = score;
      best = mate;
    }
  }
  return best;
}

function keeperAI(m: Match, p: Player, dt: number) {
  const t = p.team;
  const b = m.ball;
  const gy = t.ownGoalY;

  if (b.holder === p) {
    p.holdT += dt;
    p.vx = p.vy = 0;
    if (p.state === 'run') p.setState('hold');
    p.face(0, t.forward);
    if (p.holdT > 1.1 && m.state === 'play') {
      const mates = t.players.filter((q) => q.role !== 'GK' && q.state === 'run');
      const mate = mates[Math.floor(Math.random() * mates.length)];
      b.holder = null;
      p.setState('run');
      m.passTo(p, mate, 0, 0, true);
      p.touchCooldown = 0.6;
    }
    return;
  }
  if (p.state !== 'run') return;

  // tir cadré : plongeon si le ballon passe à portée
  const toward = b.vy * -t.forward;
  if (!b.holder && toward > 220 && m.possession() !== t) {
    const tHit = (p.y - b.y) / b.vy;
    if (tHit > 0 && tHit < 0.55) {
      const px = b.x + b.vx * tHit;
      const pz = b.z + b.vz * tHit - 0.5 * TUNING.gravity * tHit * tHit;
      const off = px - p.x;
      if (Math.abs(off) > 14 && Math.abs(off) < 80 + 40 * p.stat('ref') && pz < BAR_Z + 14 && Math.abs(px - W / 2) < GOAL_W / 2 + 26) {
        p.setState('dive');
        const reach = TUNING.keeperReach * (0.8 + 0.35 * p.stat('ref'));
        p.vx = clamp(off / Math.max(tHit, 0.2), -reach, reach);
        p.vy = 0;
        return;
      }
    }
  }

  // placement : sur la ligne ballon-but, sort un peu quand le ballon approche
  const bd = Math.abs(b.y - gy);
  const k = clamp(bd / 700, 0, 1);
  let tx = W / 2 + clamp((b.x - W / 2) * 0.3, -GOAL_W / 2 + 8, GOAL_W / 2 - 8);
  let ty = gy + t.forward * (16 + 26 * (1 - k));
  const inBox = bd < PEN_D && Math.abs(b.x - W / 2) < PEN_W / 2;
  if (inBox && b.z < 30 && dist(p.x, p.y, b.x, b.y) < 150 && m.possession() !== t.opponent) {
    tx = b.x;
    ty = b.y;
  }
  moveTo(p, tx, ty, dt, 0.95, b);
  if (p.speed < 30) p.face(b.x - p.x, b.y - p.y);
}

/** Remise en jeu par l'ordinateur. */
export function aiTakeRestart(m: Match, r: Restart) {
  const p = r.taker;
  if (r.kind === 'corner') {
    const tx = W / 2 + rand(-90, 90);
    const ty = r.team.targetGoalY - r.team.forward * rand(90, 190);
    const [nx, ny] = norm(tx - m.ball.x, ty - m.ball.y);
    const d = dist(m.ball.x, m.ball.y, tx, ty);
    const sp = clamp(d * 0.95, 300, 560);
    m.kick(p, nx * sp, ny * sp, (TUNING.gravity * (d / sp)) / 2);
    return;
  }
  if (r.kind === 'goalkick') {
    const mates = r.team.players.filter((q) => q.role === 'MID' || q.role === 'FWD');
    m.passTo(p, mates[Math.floor(Math.random() * mates.length)], 0, 0, true);
    return;
  }
  const mate = bestPassTarget(m, p, null);
  m.passTo(p, mate, r.ix, r.iy);
}
