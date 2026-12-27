import { BAR_Z, CIRCLE_R, GOAL_W, M, PEN_D, PEN_W, PITCH_H, PITCH_W, TUNING } from './config';
import type { Ball, Player, Team } from './entities';
import type { Match, Restart } from './match';
import { clamp, dist, distToSegment, lerp, norm, rand } from './math';

const W = PITCH_W;
const H = PITCH_H;

/** au-delà, la passe est levée */
export const LOFT_D = 25 * M;
const MAX_PASS = 38 * M;
/** attrait d'un joueur libre sur l'aile quand la défense est regroupée */
const WING_PLAY = 0.22;
/** seuil au-dessus duquel une occasion vaut un tir, pour un frappeur sans talent particulier */
const SHOT_BAR = 0.12;
/** retenue avant une frappe lointaine */
const FAR_SHOT = 0.06;
/** ce qu'il reste d'une occasion pour chaque défenseur sur la trajectoire */
const SCREEN = 0.65;
/** envie de déborder jusqu'à la ligne de but plutôt que de lâcher le ballon */
const BYLINE = 0.4;
/** goût du dribble en un contre un, du lob face à un gardien avancé, et de la passe en retrait */
const TAKE_ON = 0.68;
const LOB = 0.08;
/** goût de la frappe enroulée, pour un tireur technique décalé et peu gêné */
const CURL = 0.6;
/** geste difficile : écart par rapport à une frappe ordinaire */
const CURL_MISS = 2;
const CUT_BACK = 1.1;
const TENSE = 1.6;
/** attrait d'un joueur de deuxième ligne démarqué à portée de tir, pour un attaquant et pour les autres */
const LAY_OFF = 0.45;
const SECOND_LINE = 0.4;
/** surprise d'un centre vers un joueur venu de derrière, et méfiance envers le ballon attendu sur l'avant-centre */
const LATE = 0.2;
const RAIDER = 0.45;
const OBVIOUS = 0.08;
/** retenue d'un centre lancé trop tôt */
const EARLY = 0.95;
/** allure du repli quand on est dépassé, avant le réglage de vitesse de l'ordinateur */
const RECOVERY = 0.78;
/** préférence pour la vedette de l'équipe au moment de passer */
const STAR = 0.22;
/** repli d'une équipe réduite à dix, et élan de celle d'en face */
const SHORT_DEEP = 0.4;
/** goût du centre levé quand des partenaires se lancent vers les poteaux */
const WHIP = 0.3;
/** attachement d'un joueur démarqué à l'emplacement qu'il a choisi */
const STEADY = 0.6;
/** vitesse à laquelle la destination d'un replacement se déplace, par seconde */
const GLIDE = 3;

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

/** temps de lecture du plus lent des gardiens avant de réagir à une frappe */
const REFLEX = 0.41;
/** détente d'un gardien sur une frappe proche */
const NEAR_REACH = 0.21;
/** ce que gagne un gardien à plonger sur une frappe lointaine, en plus de sa détente de près */
const FAR_REACH = 0.36;

/** allure d'un gardien qui recule sous un lob */
const BACKPEDAL = 0.68;

/** Vitesse initiale d'une passe au sol pour qu'elle arrive encore vivante à la distance d. */
export function groundPassSpeed(d: number) {
  return clamp(d * TUNING.groundFriction + 190, 230, TUNING.passSpeed * 1.5);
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

/** Où et quand un ballon libre franchira la ligne de but, s'il passe entre les poteaux ou tout près ; null sinon. */
function goalCrossing(b: Ball, gy: number): { x: number; z: number; t: number } | null {
  const toward = gy > H / 2 ? 1 : -1;
  if (b.vy * toward < 60) return null;
  let { x, y, z, vx, vy, vz } = b;
  const step = 0.03;
  for (let t = step; t < 2.6; t += step) {
    const air = z > 0 || vz > 0;
    const f = Math.exp(-(air ? TUNING.airDrag : TUNING.groundFriction + 0.08) * step);
    vx *= f;
    vy *= f;
    if (air) vz -= TUNING.gravity * step;
    x += vx * step;
    y += vy * step;
    z += vz * step;
    if (z < 0) {
      z = 0;
      vz = vz < -70 ? -vz * TUNING.bounce : 0;
    }
    if ((y - gy) * toward >= 0) return Math.abs(x - W / 2) < GOAL_W / 2 + 26 && z < BAR_Z + 14 ? { x, z, t } : null;
    if (vy * toward < 25) return null;
  }
  return null;
}

/** Point où le gardien peut cueillir un ballon aérien, bras levés, dans ses six mètres et un peu au-delà. */
function claimPoint(b: Ball, k: Player): { x: number; y: number; t: number } | null {
  const gy = k.team.ownGoalY;
  const g = TUNING.gravity;
  const land = (b.vz + Math.sqrt(b.vz * b.vz + 2 * g * b.z)) / g;
  for (let t = 0.1; t < Math.min(land, 2.4); t += 0.08) {
    const z = b.z + b.vz * t - 0.5 * g * t * t;
    if (z > BAR_Z + 4) continue;
    const x = b.x + b.vx * t;
    const y = b.y + b.vy * t;
    if (Math.abs(y - gy) > 9.5 * M || (y - gy) * k.team.forward < 4 || Math.abs(x - W / 2) > 11 * M) continue;
    if (dist(k.x, k.y, x, y) - 14 < k.topSpeed * 0.92 * (t - 0.1)) return { x, y, t };
  }
  return null;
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
  // le bloc avance quand il faut marquer, recule quand le porteur adverse a le temps de lancer dans son dos
  const eager = eagerness(t);
  const lift = 0.09 * t.urge;
  const drop = 0.055 * t.threat;

  // hauteur de chaque ligne, avec et sans le ballon
  let att: number;
  let def: number;
  if (p.role === 'DEF') {
    att = 0.11 + 0.48 * ballD + p.base.push + lift;
    const top = 0.43 + 0.04 * t.tactics.line + 0.06 * eager + 0.07 * t.hunt + 0.5 * lift;
    def = Math.min(0.05 + 0.52 * ballD + (wide ? 0.015 : 0), top, Math.max(ballD - 0.07, 0.05)) - drop;
  } else if (p.role === 'MID') {
    att = 0.25 + 0.58 * ballD + p.base.push + lift + (t.breakT > 0 ? 0.06 : 0);
    def = Math.min(0.13 + 0.6 * ballD + 0.05 * t.hunt, 0.6 + 0.08 * eager + 0.12 * t.hunt) + Math.max(0, p.base.push - 0.07) - 0.6 * drop;
  } else {
    // un attaquant décroche entre les lignes, l'autre joue sur l'épaule du dernier défenseur
    att = 0.46 + 0.46 * ballD;
    if (p.base.tip && ballD > 0.35) att = Math.max(att, Math.min(offsideDepth(m, t) - (p.runLead * M) / H, ballD + 0.3));
    def = Math.min(0.3 + 0.56 * ballD + 0.05 * t.hunt, 0.74 + 0.12 * t.hunt) + 0.08 * eager + (p.base.tip ? -0.03 : 0.02);
  }
  let xa = 0.5 + (p.base.x - 0.5) * 1.1 + bx * 0.16;
  const xd = 0.5 + (p.base.x - 0.5) * 0.74 + bx * 0.42;

  const siege = clamp((ballD - 0.62) / 0.1, 0, 1);
  const side = Math.sign(bx) || 1;
  const near = (p.base.x - 0.5) * side > 0;
  // le latéral du côté du ballon monte dans le couloir et dépasse son ailier, qui rentre à l'intérieur
  const overlap = clamp((ballD - 0.3) / 0.1, 0, 1) * clamp((Math.abs(bx) - 0.1) / 0.1, 0, 1);
  if (wide && near && overlap > 0) {
    if (p.role === 'DEF') {
      att = lerp(att, Math.min(ballD + 0.07, 0.92), overlap);
      xa = lerp(xa, 0.5 + side * 0.44, overlap);
    } else {
      // il attend son latéral à hauteur du ballon, prêt pour la passe en retrait
      xa = lerp(xa, 0.5 + side * 0.27, overlap);
      att = lerp(att, Math.min(att, ballD + 0.01), overlap * siege);
    }
  }
  // celui qui se projette part tôt, dès que l'attaque passe le milieu du terrain
  const raid = p === t.raider ? clamp((ballD - 0.5) / 0.14, 0, 1) : 0;
  // ballon dans le dernier tiers : la surface et ses abords se remplissent
  if (siege > 0 && p.role === 'DEF' && !wide) {
    // les centraux suivent pour garder l'équipe courte
    att = lerp(att, ballD - 0.24, siege);
  } else if (raid > 0) {
    // celui qui se projette : le latéral opposé surgit au second poteau, le milieu arrive lancé dans l'axe
    const out = clamp(Math.abs(bx) / 0.2, 0, 1);
    xa = lerp(xa, wide ? 0.5 - side * 0.2 : 0.5 - side * out * 0.03, raid);
    att = lerp(att, wide ? Math.min(ballD + 0.15, 0.92) : ballD > 0.8 ? 0.885 : Math.min(ballD + 0.04, 0.8), raid);
  } else if (siege > 0 && p.base.push < 0) {
    // la sentinelle reste derrière le ballon : c'est l'appui qui permet de recommencer l'attaque
    att = lerp(att, Math.min(ballD - 0.12, 0.76), siege);
    xa = lerp(xa, 0.5 + bx * 0.6, siege);
  } else if (siege > 0 && p.role !== 'DEF') {
    const out = clamp(Math.abs(bx) / 0.2, 0, 1);
    if (p.role === 'FWD') {
      // premier poteau et point de penalty ; un avant-centre seul prend l'axe
      const solo = Math.abs(p.base.x - 0.5) < 0.05;
      xa = lerp(xa, 0.5 + side * out * (solo ? 0.03 : near ? 0.07 : -0.07), siege);
      att = lerp(att, solo ? 0.92 : near ? 0.93 : 0.9, siege);
    } else if (wide && !near) {
      // l'ailier opposé vient au second poteau
      const inner = t.raider && Math.abs(t.raider.base.x - 0.5) > 0.3 ? 0.08 : 0.15;
      xa = lerp(xa, 0.5 - side * inner, siege * out);
      att = lerp(att, 0.93, siege * out);
    } else if (!wide) {
      // un milieu offensif se projette, les autres restent à l'entrée de la surface
      const runner = p.base.push >= 0.03;
      xa = lerp(xa, 0.5 + side * out * (near ? 0.14 : -0.05), siege * 0.8);
      // il arrive lancé au moment du centre plutôt que d'attendre, arrêté, au milieu des défenseurs
      att = lerp(att, runner ? (ballD > 0.82 ? 0.885 : 0.81) : 0.78, siege);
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

function moveTo(p: Player, tx: number, ty: number, dt: number, factor: number, faceBall?: { x: number; y: number }, accel = p.accel) {
  const d = dist(p.x, p.y, tx, ty);
  const [nx, ny] = norm(tx - p.x, ty - p.y);
  const sp = Math.min(p.topSpeed * factor, d * 4);
  p.steer(nx * sp, ny * sp, dt, accel);
  if (sp > 25) p.face(nx, ny);
  else if (faceBall) p.face(faceBall.x - p.x, faceBall.y - p.y);
}

/** Replacement : au petit trot quand on est presque en place, en courant quand on est loin. */
function jogTo(m: Match, p: Player, tx: number, ty: number, dt: number, min = 0.3) {
  // la destination glisse au lieu de sauter : il infléchit sa course plutôt que de faire demi-tour
  const jump = dist(p.goX, p.goY, tx, ty);
  const f = jump < 10 * M ? 1 - Math.exp(-GLIDE * dt) : 1;
  tx = p.goX = f < 1 ? lerp(p.goX, tx, f) : tx;
  ty = p.goY = f < 1 ? lerp(p.goY, ty, f) : ty;
  const d = dist(p.x, p.y, tx, ty);
  if (d < 0.8 * M) {
    p.steer(0, 0, dt);
    p.face(m.ball.x - p.x, m.ball.y - p.y);
    return;
  }
  moveTo(p, tx, ty, dt, clamp(min + (d - 3 * M) / (20 * M), min, Math.max(min, 0.9)), m.ball, p.accel * 0.6);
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
  return 0.5 * d + 1.0 * Math.exp(-Math.max(0, dg - 7) / 11) + 0.36 * wing;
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

/** Urgence selon le score et la minute : on se découvre pour revenir, on gère quand on mène. */
function urgency(m: Match, team: Team) {
  const late = clamp((m.clock / TUNING.matchSeconds - 0.5) / 0.4, 0, 1);
  const diff = team.score - team.opponent.score;
  // en infériorité on se regroupe, sauf s'il faut absolument marquer ; en supériorité on pousse
  const uneven = clamp(team.missing, -2, 2) * (team.missing > 0 && diff < 0 ? 1 - 0.7 * late : 1);
  return clamp(scoreUrgency(diff, late) - SHORT_DEEP * uneven, -1, 1);
}

function scoreUrgency(diff: number, late: number) {
  if (diff < 0) return late * (diff < -1 ? 1 : 0.8);
  if (diff > 0) return -late * (diff > 1 ? 0.6 : 0.9);
  return 0.2 * late;
}

/** Envie d'aller chercher le ballon haut, de -1 à 1 : le style de l'équipe, et le score en fin de match. */
function eagerness(t: Team) {
  return clamp(t.tactics.press + 0.8 * t.urge - 0.5 * Math.max(0, t.missing), -1, 1);
}

/** Décisions collectives, quelques fois par seconde : qui presse, qui couvre, qui marque qui, où se démarquer. */
function planTeam(m: Match, team: Team) {
  const b = m.ball;
  team.urge = urgency(m, team);
  // un porteur qui a du champ peut lancer dans le dos de la défense : la ligne recule avant qu'il ne soit trop tard
  const c = b.dribbler;
  const cd = depthOf(team, b.y);
  const open = c && c.team !== team ? clamp((space(c.team, c.x, c.y) / M - 2.2) / 3, 0, 1) * clamp((0.8 - cd) / 0.12, 0, 1) : 0;
  team.threat += (open - team.threat) * 0.45;
  const free = !b.dribbler && !b.holder;

  // chasse : les équipes qui aiment presser étouffent la relance ; d'autres seulement juste après avoir perdu le ballon
  const eager = eagerness(team);
  const high = clamp(1.25 * eager + 0.1, 0, 1) * clamp((cd - 0.56) / 0.1, 0, 1);
  const again = team.lostT < 4.5 && cd > 0.45 ? clamp(0.45 + 0.6 * eager, 0, 1) * clamp((4.5 - team.lostT) / 2, 0, 1) : 0;
  team.hunt += ((m.control === team ? 0 : Math.max(high, again)) - team.hunt) * 0.5;
  const hunting = team.hunt > 0.35;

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

  // une attaque sur deux ou trois amène un joueur de plus dans la surface : latéral opposé ou milieu de l'arrière
  if (m.control !== team) {
    team.raider = null;
    team.raidSet = false;
  } else if (!team.raidSet && cd > 0.5) {
    team.raidSet = true;
    team.raider = chooseRaider(team, b.x);
  }

  // débordement : l'avant-centre coupe au premier poteau, un autre surgit au second, un troisième s'arrête au point de penalty
  const wing = c && c.team === team ? Math.abs(c.x - W / 2) / W : 0;
  if (wing < 0.2 || cd < 0.7) team.boxRuns = false;
  else if (!team.boxRuns && cd > 0.79) {
    team.boxRuns = true;
    sendToPosts(m, team, c!);
  }

  // marquage : du plus dangereux au moins dangereux, chacun prend l'adversaire le plus proche de sa zone
  for (const p of team.players) p.mark = null;
  if (m.control === team) return;
  const threats = team.opponent.players
    .filter((q) => q.role !== 'GK' && q !== b.dribbler && depthOf(team, q.y) < 0.62 + 0.4 * team.hunt)
    // en chasse, on coupe d'abord les solutions proches du ballon
    .sort((q, r) => (hunting ? dist(q.x, q.y, b.x, b.y) - dist(r.x, r.y, b.x, b.y) : depthOf(team, q.y) - depthOf(team, r.y)));
  for (const q of threats) {
    let who: Player | null = null;
    let wd = (13 + 5 * team.hunt) * M;
    for (const p of team.players) {
      if (p.role === 'GK' || (p.role === 'FWD' && !hunting) || p.mark || p === best || p === second) continue;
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

/** Course de chacun vers sa zone, lancée au moment où l'ailier va centrer. Distances en mètres depuis l'axe et la ligne de but. */
function sendToPosts(m: Match, t: Team, c: Player) {
  const side = Math.sign(c.x - W / 2) || 1;
  const posts: [number, number][] = [[3.6, 8.5], [-6, 9], [-0.5, 12.5]];
  const free = t.players.filter((q) => q !== c && q.role !== 'GK' && q.state === 'run' && (q.role !== 'DEF' || q === t.raider) && depthOf(t, q.y) > 0.64);
  for (const [px, py] of posts) {
    const x = W / 2 + side * px * M;
    const y = t.targetGoalY - t.forward * py * M;
    const near = (q: Player) => dist(q.x, q.y, x, y) - (q.role === 'FWD' ? 4 * M : 0) - 3 * M * q.stat('dec');
    const q = free.filter((o) => o.runT <= 0 || o.boxRun <= 0).sort((a, b) => near(a) - near(b))[0];
    if (!q || dist(q.x, q.y, x, y) > 22 * M) continue;
    free.splice(free.indexOf(q), 1);
    q.spotX = x;
    q.spotY = y;
    q.runT = q.boxRun = rand(1.3, 1.9);
    q.offT = 0.3;
    q.runLead = 0.4;
    q.lineSeen = offsideDepth(m, t);
  }
}

/** part des attaques placées où un joueur de l'arrière se projette dans la surface */
const RAID = 0.95;

function chooseRaider(t: Team, ballX: number): Player | null {
  if (Math.random() > RAID + 0.3 * t.urge - 0.6 * Math.max(0, t.missing)) return null;
  const backs = t.players.filter((q) => q.role === 'DEF' && Math.abs(q.base.x - 0.5) > 0.3 && (q.base.x * W - W / 2) * (ballX - W / 2) < 0);
  const mids = t.players.filter((q) => q.role === 'MID' && Math.abs(q.base.x - 0.5) < 0.3 && q.base.push < 0.03);
  const pool = Math.random() < 0.75 && backs.length ? backs : mids;
  return pool[Math.floor(Math.random() * pool.length)] ?? null;
}

/** Ballon récupéré : contre éclair si l'adversaire est découvert, sinon on repose le jeu. */
function startBreak(m: Match, t: Team) {
  const cd = depthOf(t, m.ball.y);
  if (cd > 0.72) return;
  const facing = t.opponent.players.filter((q) => q.role !== 'GK' && depthOf(t, q.y) > cd + 0.02).length;
  // une équipe directe ou qui attend bas vit de ces ballons-là
  if (Math.random() < 0.2 + 0.17 * (8.5 - facing) - 0.35 * t.tactics.poss - 0.12 * t.tactics.press + 0.2 * t.urge) t.breakT = rand(5, 7);
}

/** Une-deux : après une passe courte, le passeur part aussitôt dans le dos de son adversaire direct. */
export function startOneTwo(m: Match, p: Player, mate: Player) {
  const t = p.team;
  const depth = depthOf(t, p.y);
  if (p.role === 'GK' || mate.role === 'GK' || depth < 0.5 || depth > 0.9 || dist(p.x, p.y, mate.x, mate.y) > 17 * M) return;
  if (space(t, p.x, p.y) > 6 * M || Math.random() > 0.3 + 0.4 * p.stat('dec')) return;
  p.runT = rand(1.3, 1.8);
  p.offT = 0.5;
  p.runLead = 0;
  p.lineSeen = offsideDepth(m, t);
  p.spotX = clamp(p.x + clamp(W / 2 - p.x, -5 * M, 5 * M), 3 * M, W - 3 * M);
  p.spotY = yOfDepth(t, Math.min(depth + 0.12, 0.93));
}

export function updateTeamAI(m: Match, team: Team, dt: number) {
  const b = m.ball;
  const ours = m.control === team;
  // le bloc se déploie ou se replie progressivement après un changement de possession
  team.attack = clamp(team.attack + (ours ? dt / (team.breakT > 0 ? 0.9 : 1.8) : -dt / 1.4), 0, 1);
  team.lostT += dt;
  team.breakT -= dt;
  if (ours !== team.had) {
    team.had = ours;
    team.breakT = 0;
    if (!ours) team.lostT = m.state === 'play' && !m.dead ? 0 : 9;
    else if (m.state === 'play' && !m.dead) startBreak(m, team);
  }

  team.planTimer -= dt;
  // temps de lecture : on ne réagit pas à une passe adverse à l'instant où elle part
  const reading = m.loose <= 0 && !b.dribbler && b.lastTouch?.team === team.opponent && b.touchAge < TUNING.aiReaction * team.level.reaction * 2.2;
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
        // deuxième ballon : les deux premiers de chaque équipe et les renards de surface se jettent dessus
        if (m.loose > 0 && !justKicked && !m.isFlagged(p) && (p === team.chaser || p === team.cover || (p.role === 'FWD' && dist(p.x, p.y, b.x, b.y) < 12 * M))) {
          goIntercept(m, p, dt);
          continue;
        }
        if (!passing && p === team.chaser && !team.human && !justKicked) {
          goIntercept(m, p, dt);
          continue;
        }
      }
      // passe adverse vers le joueur qu'il surveille : il sort sur lui pour arriver en même temps que le ballon
      if (!ours && !b.dribbler && !b.holder && p.mark && p.mark === m.passTarget && m.loose <= 0 && b.touchAge > 0.5 - 0.3 * p.stat('dec')) {
        stepOut(p, p.mark, b, dt);
        continue;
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
  if (r.kind === 'corner') {
    return r.team.players.every((p) => {
      const at = p !== r.taker && setPieceSpot(m, p);
      return !at || dist(p.x, p.y, at[0], at[1]) < 4 * M;
    });
  }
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
    r.plan ??= cornerPlan(r);
    const at = r.plan.get(p);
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

/** Qui se place où sur un corner : les grands gabarits montent, deux joueurs restent derrière. */
function cornerPlan(r: Restart) {
  const plan = new Map<Player, [number, number]>();
  const aerial = (p: Player) => (p.info.h - 180) / 12 + p.stat('str');
  const field = (t: Team) => t.players.filter((p) => p.role !== 'GK' && p !== r.taker);
  if (r.keeperUp) plan.set(r.team.keeper, [-3, 7.5]);
  const outside = (p: Player) => p.role === 'DEF' && Math.abs(p.base.x - 0.5) > 0.3;
  const give = (list: Player[], spots: [number, number][]) => list.slice(0, spots.length).forEach((p, i) => plan.set(p, spots[i]));

  const t = r.team;
  const roll = Math.random();
  r.variant ??= roll < 0.3 ? 'near' : roll < 0.58 ? 'far' : roll < 0.8 ? 'spot' : 'short';
  // les latéraux gardent la maison ; les centraux aussi quand on tient le score en fin de match
  const rest = (p: Player) => (outside(p) ? 0 : p.role === 'MID' && p.base.push < 0 ? 1 : p.role === 'DEF' ? 3 : 2);
  const stay = field(t).sort((a, b) => rest(a) - rest(b));
  const home = t.urge < -0.5 ? field(t).filter((p) => p.role === 'DEF') : stay.slice(0, 2);
  let up = field(t).filter((p) => !home.includes(p));
  // un partenaire vient proposer le corner à deux ; le joueur en a toujours un à disposition
  if (r.variant === 'short' || t.human) {
    const mate = [...up].sort((a, b) => aerial(a) - aerial(b))[0];
    plan.set(mate, [26, 6]);
    up = up.filter((p) => p !== mate);
  }
  // le meilleur frappeur de loin attend le ballon repoussé à l'entrée de la surface
  const edge = [...up].sort((a, b) => b.stat('lon') - aerial(b) * 0.5 - a.stat('lon') + aerial(a) * 0.5)[0];
  plan.set(edge, [-3, 18.5]);
  up = up.filter((p) => p !== edge).sort((a, b) => aerial(b) + (b.role === 'DEF' ? 0.6 : 0) - aerial(a) - (a.role === 'DEF' ? 0.6 : 0));
  give(up, [[0, 9.5], [-5.5, 8], [3.8, 6.8], [-1.5, 6], [-8, 11], [4.5, 11.5]]);

  // la défense : les moins grands aux poteaux, les autres en zone, un attaquant reste devant pour le contre
  const foe = field(t.opponent).filter((p) => !p.base.tip).sort((a, b) => aerial(b) - aerial(a));
  give(foe.slice(-2), [[4, 1.5], [-4.2, 1.5]]);
  give(foe.slice(0, -2), [[1.8, 5.5], [-1.8, 6.5], [4.2, 6.5], [-5, 8.5], [0.8, 9.5], [-2.5, 11.5], [-4, 17]]);
  return plan;
}

/** Corner de l'ordinateur : au premier poteau, au second, au point de penalty, ou joué à deux. */
function takeCorner(m: Match, r: Restart) {
  const side = Math.sign(r.x - W / 2);
  const gy = r.team.targetGoalY;
  if (r.variant === 'short') {
    const mate = [...(r.plan?.entries() ?? [])].find(([p, at]) => p.team === r.team && at[0] > 20)?.[0];
    if (mate) {
      m.passTo(r.taker, mate, 0, 0);
      return;
    }
  }
  const [ax, az] = r.variant === 'near' ? [4.2, 6] : r.variant === 'far' ? [-6, 7.5] : [0, 9.5];
  let at: [number, number] = [W / 2 + side * ax * M, gy - r.team.forward * az * M];
  // le ballon va vers la zone choisie, de préférence sur un défenseur central monté de la tête
  const pull = (q: Player) => dist(q.x, q.y, at[0], at[1]) - (q.role === 'DEF' ? 7 * M : 0);
  let mate: Player | null = null;
  for (const q of r.team.players) {
    if (q === r.taker || !q.outfield || !inCrossArea(r, q)) continue;
    if (!mate || pull(q) < pull(mate)) mate = q;
  }
  if (mate) at = [lerp(at[0], mate.x, 0.8), lerp(at[1], mate.y, 0.8)];
  at = [at[0] + rand(-1.2, 1.2) * M, at[1] + rand(-1.2, 1.2) * M];
  m.passTo(r.taker, mate, 0, 0, true, at);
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
  const mates = r.team.players.filter((q) => q !== r.taker && q.outfield && inCrossArea(r, q));
  let mate: Player | null = mates[Math.floor(Math.random() * mates.length)] ?? null;
  if (lateral) for (const q of mates) if (mate && (q.x - mate.x) * lateral > 0) mate = q;
  if (mate) return { mate, at: [mate.x, mate.y] };
  return { mate, at: [W / 2 + (lateral * 5 + rand(-3, 3)) * M, gy - r.team.forward * rand(5.5, 11.5) * M] };
}

/** Équipe du joueur : le premier défenseur autre que lui assure la couverture. */
/**
 * Centre du joueur dans le jeu : une charge courte cherche le premier poteau, une charge longue le second.
 * Le ballon tombe dans la course du partenaire le mieux placé, ou dans la zone si personne n'y est.
 */
export function openCross(m: Match, p: Player, power: number): { mate: Player | null; at: [number, number] } {
  const t = p.team;
  const side = Math.sign(p.x - W / 2) || 1;
  const zx = W / 2 + side * lerp(4, -6.5, power) * M;
  const zy = t.targetGoalY - t.forward * 8.5 * M;
  let mate: Player | null = null;
  let best = 16 * M;
  let at: [number, number] = [zx, zy];
  for (const q of t.players) {
    if (q === p || !q.outfield || q.state !== 'run' || isOffside(m, q)) continue;
    const [lx, ly] = leadPoint(p.x, p.y, q);
    if (Math.abs(lx - W / 2) > 15 * M) continue;
    const d = dist(lx, ly, zx, zy);
    if (d < best) {
      best = d;
      mate = q;
      // jamais dans les bras du gardien
      const out = clamp(Math.abs(ly - t.targetGoalY), 6.5 * M, 17 * M);
      at = [lerp(lx, zx, 0.25), lerp(t.targetGoalY - t.forward * out, zy, 0.25)];
    }
  }
  return { mate, at };
}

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

/** Au marquage : il monte sur le receveur, côté but, pour disputer le ballon dès le contrôle. */
function stepOut(p: Player, q: Player, b: Ball, dt: number) {
  const at = intercept(b, q);
  const [nx, ny] = norm(W / 2 - at.x, p.team.ownGoalY - at.y);
  // il ne s'arrache pas de sa ligne pour un ballon trop loin de lui
  const reach = clamp(1.5 - dist(p.x, p.y, at.x, at.y) / (12 * M), 0.35, 1);
  moveTo(p, at.x + nx * 0.7 * M, at.y + ny * 0.7 * M, dt, reach);
}

/** Pressing : le défenseur se place entre le ballon et son but, temporise, puis va au contact par à-coups. */
function press(m: Match, p: Player, dt: number) {
  const b = m.ball;
  const t = p.team;
  const depth = depthOf(t, b.y);
  const d = dist(p.x, p.y, b.x, b.y);
  // face à un porteur qui s'attarde, les tentatives se rapprochent
  const idle = clamp((b.touchAge - 2) / 2, 0, 1);
  p.lungeT -= p.lungeT > 0 ? dt * (1 + 3 * idle) : dt * (1 - 0.6 * idle);
  if (p.lungeT < -0.6) {
    // plus près de son but, on attend moins ; un bon tacleur se lance plus souvent
    p.lungeT = (rand(0.5, 1.2) * (depth < 0.3 ? 0.5 : 1) * (1 - 0.45 * t.hunt) * (1.3 - 0.5 * p.stat('tck'))) / (TUNING.aiPress * t.level.press);
  }
  const lunging = p.lungeT < 0 && d < (5 + 4 * idle) * M;
  if (lunging) {
    moveTo(p, b.x + b.vx * 0.12, b.y + b.vy * 0.12, dt, 1.02 * TUNING.aiSpeed);
    // il se jette plus volontiers au milieu que dans sa surface, où la faute coûte un penalty
    const risk = depth < 0.17 ? 0.4 : 1;
    if (d < 32 && Math.random() < dt * (0.8 + 0.8 * p.stat('tck')) * risk * (p.yellow ? 0.35 : 1) * TUNING.aiPress * t.level.press) {
      p.face(b.x - p.x, b.y - p.y);
      m.startSlide(p);
    }
    return;
  }
  // dans le camp adverse on laisse construire, dans le sien on serre
  // selon le style et le score, on l'attend de plus loin ou on va le chercher
  const eager = eagerness(t);
  const wait = lerp(1.6, lerp(eager > 0 ? 3.8 - 2 * eager : 3.8 - 3.5 * eager, 1.2, t.hunt), clamp((depth - 0.45 - 0.1 * eager) / 0.25, 0, 1));
  // un porteur qui garde trop longtemps le ballon finit toujours par être attaqué
  const gap = lerp(wait, 1.7, clamp((b.touchAge - 1.5) / 2, 0, 1)) * M;
  const [nx, ny] = norm(W / 2 - b.x, t.ownGoalY - b.y);
  moveTo(p, b.x + nx * gap + b.vx * 0.25, b.y + ny * gap + b.vy * 0.25, dt, (depthOf(t, p.y) > depth ? 1.05 : t.hunt > 0.35 ? 1.04 : d > 8 * M ? 0.92 : 0.98) * TUNING.aiSpeed);
  if (d < 6 * M) p.face(b.x - p.x, b.y - p.y);
}

/** Deuxième défenseur : en retrait du premier, dans l'axe du but. */
function coverBall(m: Match, p: Player, dt: number) {
  const b = m.ball;
  const t = p.team;
  const [nx, ny] = norm(W / 2 - b.x, t.ownGoalY - b.y);
  // une équipe qui presse vient à deux sur le porteur
  const hunt = Math.max(t.hunt, Math.max(0, eagerness(t)) * clamp((depthOf(t, b.y) - 0.4) / 0.15, 0, 1));
  const gap = Math.min((6.5 - 3.2 * hunt) * M, dist(b.x, b.y, W / 2, t.ownGoalY) * 0.5);
  const [fx, fy] = formationTarget(m, p);
  // s'il est loin du ballon, il garde plutôt sa place dans le bloc
  const k = clamp(1.4 - dist(p.x, p.y, b.x, b.y) / (16 * M), 0, 1);
  jogTo(m, p, lerp(fx, b.x + nx * gap, k), lerp(fy, b.y + ny * gap, k), dt, 0.6 + 0.3 * hunt);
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
  const ballD = depthOf(t, m.ball.y);
  // dépassé par le ballon, on court vers son but pour se replacer entre les deux
  if (!r && p.role !== 'FWD' && ballD < 0.6 && depthOf(t, p.y) > Math.max(ballD - 0.02, p.role === 'DEF' ? 0 : 0.16)) {
    const k = p.role === 'DEF' ? 0.6 : 0.4;
    // les milieux s'arrêtent à l'entrée de la surface
    const back = p.role === 'DEF' ? Math.max(ballD - 0.09, 0.05) : Math.max(ballD - 0.05, 0.13);
    moveTo(p, lerp(tx, lerp(m.ball.x, W / 2, 0.45), k), yOfDepth(t, back), dt, RECOVERY * TUNING.aiSpeed);
    return;
  }
  let urgency = 0.32;
  if (q) {
    const depth = depthOf(t, q.y);
    const danger = clamp(1.1 - depth / 0.5, 0, 1);
    // dans la surface, on colle son adversaire, surtout l'avant-centre
    const tight = clamp((0.24 - depth) / 0.08, 0, 1) * (p.role === 'DEF' ? 1 : 0.6);
    const gap = lerp(lerp(lerp(3, 2.6, danger), 1.5, t.hunt), q.role === 'FWD' ? 1.4 : 2.8, tight) * (1.35 - 0.6 * p.stat('tck')) * M;
    const [nx, ny] = norm(W / 2 - q.x, t.ownGoalY - q.y);
    const k = lerp(lerp(lerp(0.5, 0.58, danger), 0.8, t.hunt), 0.35, tight);
    tx = lerp(tx, q.x + nx * gap, k);
    ty = lerp(ty, q.y + ny * gap, k);
    urgency = lerp(lerp(lerp(0.32, 0.62, danger), 0.88, t.hunt), 0.75, tight);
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
  // un tir part : les joueurs offensifs suivent pour reprendre le ballon s'il est repoussé
  if (m.shotBy?.team === t && !b.holder && b.touchAge < 1.6 && !m.isFlagged(p) && (p.role !== 'DEF' || p === t.raider) && dist(p.x, p.y, W / 2, t.targetGoalY) < 32 * M) {
    p.runT = 0;
    moveTo(p, W / 2 + clamp(p.x - W / 2, -9 * M, 9 * M), t.targetGoalY - t.forward * (p.role === 'FWD' ? 8 : 12) * M, dt, 1, b);
    return;
  }
  p.runT -= dt;
  p.boxRun -= dt;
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
  // l'équipe monte vite accompagner l'attaque, surtout le latéral qui part dans le couloir
  const ballD = depthOf(t, m.ball.y);
  const late = depthOf(t, p.y) < depthOf(t, p.spotY) - 0.03;
  const flank = p.role === 'DEF' && Math.abs(p.base.x - 0.5) > 0.3 && (p.base.x - 0.5) * (m.ball.x - W / 2) > 0;
  const join = late && (p.role === 'DEF' ? flank && ballD > 0.3 : ballD > 0.5);
  // ailiers et milieux offensifs accompagnent l'attaque à pleine vitesse, pour ne pas laisser l'avant-centre seul
  const far = p.role === 'MID' && ballD > 0.52 && p.base.push >= 0.03;
  // en contre, tous les joueurs offensifs se projettent à fond
  const dash = t.breakT > 0 && late && p.role !== 'DEF' && p.base.push > -0.02;
  const min = dash ? 1 : (join && (p.role === 'DEF' || far)) || (late && p === t.raider) ? 0.95 : hot || isOffside(m, p) || join ? 0.72 : 0.34;
  jogTo(m, p, p.spotX, onside(p, p.spotY), dt, min);
}

/** Cherche autour de son poste un endroit libre où la passe peut arriver. */
function findSpace(m: Match, p: Player) {
  const t = p.team;
  // l'ailier opposé et le latéral lancé suivent leur course, sans chercher à décrocher
  const depth = depthOf(t, m.ball.y);
  const across = (p.base.x - 0.5) * (m.ball.x - W / 2);
  if (p === t.raider && depth > 0.52) {
    [p.spotX, p.spotY] = formationTarget(m, p);
    return;
  }
  if (Math.abs(p.base.x - 0.5) > 0.3 && Math.abs(m.ball.x - W / 2) > 0.14 * W && ((p.role === 'MID' && across < 0 && depth > 0.66) || (p.role === 'DEF' && across > 0 && depth > 0.4))) {
    [p.spotX, p.spotY] = formationTarget(m, p);
    return;
  }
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
  // une équipe de possession serre ses appuis autour du porteur, une équipe directe étire le jeu
  const reach = (14 - 3 * t.tactics.poss) * M;
  if (rank < 3 && d0 > reach) {
    const k = reach / d0;
    bx = lerp(fx, src.x + (fx - src.x) * k, 0.75);
    by = lerp(fy, src.y + (fy - src.y) * k, 0.75);
  }
  // un emplacement déjà choisi se garde tant qu'il reste bon : pas de va-et-vient
  const [ox, oy] = [p.spotX || p.x, p.spotY || p.y];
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
    s -= STEADY * Math.min(1, dist(x, y, ox, oy) / (8 * M));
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
  const rush = t.breakT > 0;
  if (depthOf(t, c.y) < (rush ? 0.22 : 0.35) || depth < 0.42 || depth > 0.88) return;
  if (dist(p.x, p.y, c.x, c.y) > 32 * M || space(t, c.x, c.y) < (rush ? 1.6 : 2.5) * M) return;
  if (t.players.filter((q) => q.runT > 0).length > 1) return;
  if (Math.random() > (rush ? 0.8 : p.role === 'FWD' ? 0.45 : Math.abs(p.base.x - 0.5) > 0.3 ? 0.6 : 0.35)) return;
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
    if (c < 1.3 * M) v *= SCREEN;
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
  // sur l'aile avec du champ devant lui, il déborde vers la ligne de but
  const flank = depth > 0.58 && Math.abs(p.x - W / 2) > 0.24 * W && space(t, p.x, p.y + t.forward * 5 * M) > 3.5 * M;
  const rush = t.breakT > 0;
  // rien à se mettre sous la dent depuis un moment : on prend plus de risques
  const itch = clamp((m.sinceShot - 28) / 25, 0, 1);
  const siege = away || flank || rush ? 0 : patience(t, depth) * (1 - 0.5 * itch);
  // attaque posée : la défense est en place, on fait circuler avant d'accélérer
  const calm = rush ? 0 : buildUp(t, depth) * (1 - 0.6 * pressure) * (1 - itch);
  const gd = dist(p.x, p.y, gx, gy) / M;

  p.aiTimer -= dt;
  if (p.aiTimer <= 0) {
    p.aiTimer = TUNING.aiReaction * t.level.reaction * rand(0.7, 1.3) * (1.25 - 0.5 * p.stat('dec')) * (rush ? 0.7 : 1);

    const v = shotValue(t, p.x, p.y);
    // gardien resté devant après un corner : le but est vide
    if (t.opponent.keeper.up && gd < 36 && depthOf(t, t.opponent.keeper.y) < depth && clearPath(t, p)) {
      m.shoot(p, ...norm(gx - b.x, gy - b.y), 0.7);
      return;
    }
    // gardien avancé : le lob, plus tentant pour un joueur technique
    const k = t.opponent.keeper;
    if (gd > 10 && gd < 32 && Math.abs(k.y - gy) > 3.6 * M && Math.abs(p.x - gx) < 13 * M && Math.random() < LOB * p.stat('tec') && m.lob(p)) return;
    // feinte de frappe : un défenseur se dresse devant lui à portée de tir, il l'efface d'un crochet
    if (gd < 21 && !away && near < 3 * M && p.feintT <= 0) {
      p.aiDir = norm(gx - p.x, gy - p.y);
      if (takeOn(m, p)) {
        p.aiTimer = 0.28;
        return;
      }
    }
    // seul face au gardien, il s'approche avant de frapper
    const wait = away && gd > 13 ? 0.3 : 0;
    // un bon frappeur tente sa chance de plus loin, jamais au-delà d'une trentaine de mètres
    const reach = 22 + 9 * p.stat('lon');
    const bar = gd > reach ? 1 : Math.max(0.035, SHOT_BAR - 0.05 * t.urge - 0.05 * itch - 0.12 * p.stat('lon') - (gd < 13 ? 0.08 * pressure : 0) - (p.ownT > 2 ? 0.05 : 0) - (near > 2.2 * M ? 0.04 : 0) - (p.cutIn && gd < 23 ? 0.04 : 0)) + FAR_SHOT * clamp((gd - 18) / 7, 0, 1);
    if (v > bar + wait) {
      // décalé et libre de son geste, un joueur technique enroule vers le poteau opposé
      const off = Math.abs(p.x - gx) / M;
      if (gd > 13 && gd < 27 && off > 4 && off < 14 && pressure < 0.45 && Math.random() < CURL * clamp((p.stat('tec') - 0.35) / 0.45, 0, 1)) {
        m.curl(p, CURL_MISS + 0.8 * pressure);
        return;
      }
      // plutôt du côté que le gardien laisse ouvert
      const open = Math.sign(gx - t.opponent.keeper.x) || 1;
      const side = Math.random() < 0.5 + 0.35 * p.stat('fin') ? open : -open;
      const [nx, ny] = norm(gx + side * (GOAL_W / 2 - 22) - b.x, gy - b.y);
      m.shoot(p, nx, ny, rand(0.55, 0.8 + 0.2 * p.stat('fin')), rand(-0.15, 0.15), 1 + 0.8 * pressure);
      return;
    }

    // un dribbleur provoque le défenseur qui lui fait face
    if (depth > 0.45 && p.feintT <= 0 && takeOn(m, p)) {
      p.aiTimer = 0.4;
      return;
    }

    // garder le ballon a de la valeur tant qu'on a du temps et de l'espace devant soi
    p.aiDir = driveDir(t, p, siege);
    const ahead = clamp(space(t, p.x + p.aiDir[0] * 6 * M, p.y + p.aiDir[1] * 6 * M) / (8 * M), 0, 1);
    // devant, on joue plus vite
    const patience = TUNING.aiPatience * (depthOf(t, p.y) > 0.66 ? 0.65 : 1);
    // lancé dans le couloir, il va chercher la ligne de but, d'où partent les meilleurs centres
    const keep = 1.02 + (away ? 0.35 : flank && !p.cutIn && depth < 0.88 ? BYLINE : 0) + 0.22 * ahead + 0.12 * p.stat('dri') * pressure - 0.6 * pressure - (0.16 / patience) * Math.max(0, p.ownT - patience) - 0.15 * siege;
    // le temps de contrôler et de lever la tête : avant cela, seule une occasion nette part tout de suite
    const settle = 0.6 * clamp(1 - p.ownT / (0.9 * patience), 0, 1) * (1 - pressure) * (1 - 0.5 * siege) * (p.gotFrom && p.gotFrom.runT > 0 ? 0.3 : 1) * (rush ? 0.25 : 1 + 1.2 * calm);
    const pass = choosePass(m, p, siege, calm);
    if (pass && pass.score > keep + settle) {
      m.passTo(p, pass.mate, 0, 0, pass.loft, pass.at, pass.tense);
      return;
    }
  }

  // conduite tranquille quand rien ne presse, accélération dans l'espace ou près du but
  // en échappée, il pousse son ballon et court presque à pleine vitesse
  const sp = p.topSpeed * TUNING.aiSpeed * (away ? 1.02 : TUNING.dribbleSlow) * (near > 4.5 * M ? lerp(1, 0.5, calm) : 1) * (1 - 0.4 * siege);
  p.steer(p.aiDir[0] * sp, p.aiDir[1] * sp, dt);
  p.face(p.aiDir[0], p.aiDir[1]);
}

/** Un contre un : le porteur tente un crochet sur le défenseur devant lui, du côté le plus libre. Rend vrai s'il passe. */
function takeOn(m: Match, p: Player) {
  const t = p.team;
  const [dx, dy] = p.aiDir;
  for (const q of t.opponent.players) {
    if (q.role === 'GK' || q.state !== 'run' || q.beatT > 0) continue;
    const d = dist(p.x, p.y, q.x, q.y);
    if (d > 3 * M || d < 0.8 * M || (q.x - p.x) * dx + (q.y - p.y) * dy < 0.35 * d) continue;
    if (Math.random() > TAKE_ON * (0.6 + 1.2 * clamp((depthOf(t, p.y) - 0.55) / 0.2, 0, 1)) * clamp(1.6 * p.stat('dri') - 0.45, 0.04, 1)) return false;
    const go = [-1, 1].map((side) => {
      const a = side * 0.95;
      const [gx, gy] = norm(W / 2 - p.x, t.targetGoalY - p.y);
      const ux = dx * Math.cos(a) - dy * Math.sin(a);
      const uy = dx * Math.sin(a) + dy * Math.cos(a);
      const x = p.x + ux * 5 * M;
      const y = p.y + uy * 5 * M;
      const inside = x > 2 * M && x < W - 2 * M && y > 2 * M && y < H - 2 * M;
      return { side, ux, uy, s: Math.min(1, space(t, x, y) / (5 * M)) + 0.6 * (ux * gx + uy * gy) - (inside ? 0 : 2) };
    });
    const best = go[0].s > go[1].s ? go[0] : go[1];
    if (!m.feint(p, q, best.side)) return false;
    p.aiDir = [best.ux, best.uy];
    return true;
  }
  return false;
}

/**
 * Attaque placée, de 0 à 1 : la défense est regroupée et les partenaires ne sont pas encore montés. On garde alors
 * le ballon au lieu de foncer ; en contre, face à peu de défenseurs, on joue vite.
 */
function patience(t: Team, depth: number) {
  if (depth < 0.45) return 0;
  const behind = t.opponent.players.filter((q) => q.role !== 'GK' && depthOf(t, q.y) > depth).length;
  const up = t.players.filter((q) => q.role !== 'GK' && depthOf(t, q.y) > depth - 0.13).length - 1;
  return clamp((behind - 2.5) / 2, 0, 1) * clamp((8 - up) / 3, 0, 1) * clamp(0.75 + 0.5 * t.tactics.poss - 0.35 * t.urge, 0, 1);
}

/** Construction posée dans son camp, de 0 à 1 : l'adversaire est regroupé et rien n'oblige à se presser. */
function buildUp(t: Team, depth: number) {
  const facing = t.opponent.players.filter((q) => q.role !== 'GK' && depthOf(t, q.y) > depth).length;
  return clamp(0.6 + 0.6 * t.tactics.poss - 0.7 * t.urge, 0, 1) * clamp((0.64 - depth) / 0.1, 0, 1) * clamp((facing - 5) / 3, 0, 1);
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
function driveDir(t: Team, p: Player, siege = 0): [number, number] {
  const here = worth(t, p.x, p.y);
  // l'ailier qui repique vise l'entrée de la surface, d'où il pourra frapper
  const [cx, cy] = norm(W / 2 + Math.sign(p.x - W / 2) * 4 * M - p.x, t.targetGoalY - t.forward * 13 * M - p.y);
  const inward = p.cutIn && depthOf(t, p.y) > 0.62 && Math.abs(p.x - W / 2) > 7 * M ? 1.1 : 0;
  let best = -Infinity;
  let dir: [number, number] = [0, t.forward];
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const x = p.x + ux * 5 * M;
    const y = p.y + uy * 5 * M;
    let s = (worth(t, x, y) - here) * 7 * (1 - 0.7 * siege);
    s += 0.9 * Math.min(1, space(t, x, y) / (6 * M)) + 0.5 * Math.min(1, space(t, p.x + ux * 2 * M, p.y + uy * 2 * M) / (3 * M));
    if (x < 2 * M || x > W - 2 * M || y < 2 * M || y > H - 2 * M) s -= 1;
    // évite de changer de cap à chaque décision
    s += 0.25 * (ux * p.fx + uy * p.fy) + inward * (ux * cx + uy * cy);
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
  /** centre à ras de terre appuyé, devant le but */
  tense?: boolean;
}

/** Meilleure passe pour l'ordinateur : sûreté, progression, espace du receveur, profondeur et côté libre. */
function choosePass(m: Match, p: Player, siege = 0, calm = 0): PassChoice | null {
  const t = p.team;
  const b = m.ball;
  const here = worth(t, p.x, p.y);
  const depth = depthOf(t, p.y);
  // une perte près de son but coûte cher
  const cost = 0.3 + 1.35 * (1 - depth) + 0.4 * siege;
  const ahead = (1.6 - 0.65 * t.tactics.poss + 0.25 * t.urge) * (1 - 0.55 * siege) * (1 - 0.8 * calm) * (t.breakT > 0 ? 1.3 : 1);
  // côté bouché : adversaires massés autour du ballon, ou trop de touches de suite dans le même couloir
  let around = 0;
  for (const q of t.opponent.players) if (dist(q.x, q.y, b.x, b.y) < 15 * M) around++;
  const stale = clamp((t.flankRun - 2) / 3, 0, 1);
  const crowd = Math.max(clamp((around - 2) / 3, 0, 1), stale);

  const packed = depth > 0.5 ? clamp((t.opponent.players.filter((q) => q.role !== 'GK' && depthOf(t, q.y) > depth).length - 4) / 3, 0, 1) : 0;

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
      const odds = passOdds(t, b.x, b.y, x, y);
      // en attaque placée, une passe sûre vers un joueur libre vaut mieux qu'une passe forcée
      let s = 0.88 + 0.8 * siege * (odds - 0.75) - (1 - odds) * cost + (gain > 0 ? ahead : 1.9 * (1 - 0.6 * siege)) * gain + 0.22 * Math.min(1, open / (7 * M));
      s -= Math.max(0, d / M - 20) * (0.013 + 0.012 * t.tactics.poss) * (1 - 0.8 * crowd);
      // en construction, on enchaîne les passes courtes plutôt que d'allonger tout de suite
      s -= 0.03 * calm * Math.max(0, d / M - 15);
      // le jeu de possession soigne chaque passe, le jeu direct accepte d'en perdre
      s += 0.6 * t.tactics.poss * (odds - 0.8);
      // renversement : on cherche le côté libre quand le nôtre est bouché
      s += (0.12 + 0.4 * crowd) * clamp((across - 0.22) / 0.3, 0, 1) * clamp((open - 5 * M) / (7 * M), 0, 1);
      if (across < 0.2 && gain < 0.05) s -= 0.16 * stale;
      // défense regroupée dans l'axe : on écarte vers l'aile, d'où part le centre
      if (depthOf(t, y) > 0.55) s += WING_PLAY * packed * clamp((Math.abs(x - W / 2) / W - 0.22) / 0.12, 0, 1) * clamp((open - 3 * M) / (4 * M), 0, 1);
      // redoublements : rendre le ballon n'a d'intérêt que pour avancer
      const again = t.recent.filter((q) => q === mate).length;
      s -= (gain > 0.06 ? 0.04 : 0.1) * again;
      // le une-deux : le passeur est déjà reparti, on lui rend
      if (mate === p.gotFrom) s += mate.runT > 0 ? 0.16 : gain > 0.06 ? -0.05 : -0.2;
      if (mate.role === 'GK') s -= 0.3;
      // on cherche le meilleur joueur, surtout quand il est démarqué
      if (mate === t.star) s += STAR * t.starK * clamp(open / (4 * M), 0.3, 1);
      // près du but, on cherche aussi ceux qui arrivent de derrière ; l'avant-centre dos au but leur remet le ballon
      const md = dist(x, y, W / 2, t.targetGoalY) / M;
      if (mate.role !== 'FWD' && md < 27) {
        const shot = clamp(open / (4 * M), 0, 1) * clamp((27 - md) / 8, 0, 1) * clamp(1.4 - Math.abs(x - W / 2) / (15 * M), 0, 1);
        s += (p.role === 'FWD' ? LAY_OFF : SECOND_LINE) * shot + (mate === t.raider ? RAIDER * shot : 0);
      } else if (mate.role === 'FWD' && depthOf(t, y) > 0.7) s -= OBVIOUS;
      consider({ mate, score: s });
    }
    if (mate.role !== 'GK') {
      const deep = throughBall(m, p, mate);
      // centre vers un partenaire dans la surface, repris de la tête ou du pied
      const wideX = Math.abs(p.x - W / 2) / W;
      const gd = Math.abs(mate.y - t.targetGoalY);
      const byLine = Math.abs(p.y - t.targetGoalY);
      if (depth > 0.8 && wideX > 0.11) {
        // près de la ligne de but : en retrait vers un partenaire qui arrive face au jeu…
        const back = Math.abs(y - t.targetGoalY);
        if (back > 7 * M && back < 21 * M && back > byLine + 2 * M && Math.abs(x - W / 2) < 0.2 * W) {
          const odds = passOdds(t, b.x, b.y, x, y);
          consider({ mate, score: 1 + CUT_BACK * (0.55 + 0.65 * mate.stat('fin')) * shotValue(t, x, y) + (mate.role === 'FWD' ? 0 : 0.16) + (mate === t.raider ? RAIDER : 0) - (1 - odds) * cost * 0.7 });
        }
        // … ou tendu devant le but, pour qui coupe au premier ou au second poteau
        const tx = W / 2 - Math.sign(p.x - W / 2) * 2 * M;
        const ty = t.targetGoalY - t.forward * 5 * M;
        const dm = dist(mate.x, mate.y, tx, ty);
        if (byLine < 18 * M && dm < 11 * M) consider({ mate, score: TENSE - 0.3 * (dm / (11 * M)) + rand(-0.25, 0.25), at: [tx, ty], tense: true });
      }
      if (wideX > 0.19 && depth > 0.7 && Math.abs(mate.x - W / 2) < 0.2 * W && gd < 23 * M) {
        // le ballon tombe dans sa course, devant le but, ou au poteau vers lequel il s'est lancé
        const post = mate.boxRun > 0;
        // chemin qu'il aura fait vers ce poteau quand le ballon retombera
        const go = post ? Math.min(1, (mate.topSpeed * 0.9 * passTime(dist(b.x, b.y, mate.spotX, mate.spotY), LOFT_D + 1)) / Math.max(1, dist(mate.x, mate.y, mate.spotX, mate.spotY))) : 0;
        const cx = post ? lerp(mate.x, mate.spotX, go) : lerp(mate.x, W / 2, 0.25);
        const cy = post ? lerp(mate.y, mate.spotY, go) : t.targetGoalY - t.forward * clamp(gd - 5.5 * M, 7.5 * M, 15 * M);
        const room = space(t, cx, cy);
        const odds = clamp(0.45 + (room - M) / (6 * M), 0.35, 0.8);
        // au second poteau, un joueur venu de derrière surprend la défense
        const late = (mate.role === 'FWD' ? 0 : LATE) + (mate === t.raider ? RAIDER : 0) + (post ? WHIP : 0);
        // de loin, mieux vaut déborder d'abord, sauf si le partenaire est seul
        const early = EARLY * clamp((0.9 - depth) / 0.12, 0, 1) * clamp(1.6 - room / (5 * M), 0.35, 1);
        consider({ mate, score: 1.18 + late - early - (1 - odds) * cost * 0.6 + 1.1 * (worth(t, cx, cy) - here), at: [cx, cy], loft: true });
      }
      if (deep && deep.odds > 0.5 + 0.25 * siege) consider({ mate, score: 1.02 + (mate.role === 'FWD' ? 0 : 0.1) - 0.12 * siege - 0.2 * t.tactics.poss + (mate.runT > 0 ? 0.12 : 0) - (1 - deep.odds) * cost + 1.6 * (worth(t, deep.x, deep.y) - here), at: [deep.x, deep.y] });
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
  return best && best.odds > 0.5 ? best : null;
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

  if (p.up) {
    keeperUpAI(m, p, dt);
    return;
  }

  if (b.holder === p) {
    p.holdT += dt;
    p.vx = p.vy = 0;
    if (p.state === 'run') p.setState('hold');
    p.face(0, t.forward);
    // il attend que ses défenseurs s'écartent, puis relance court si c'est possible
    if (p.holdT > 1.4 - 0.6 * t.urge && m.state === 'play') {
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
  const free = !b.holder && !b.dribbler;
  const coming = free && !dead && b.lastTouch !== p ? goalCrossing(b, gy) : null;
  // un coéquipier peut aussi le tromper : seul compte un ballon qui va au but
  const danger = m.control !== t || !!coming;
  if (!b.holder && toward > 220 && danger && b.touchAge > REFLEX - 0.22 * p.stat('ref')) {
    const tHit = (p.y - b.y) / b.vy;
    if (tHit > 0 && tHit < 0.55) {
      const px = b.x + b.vx * tHit;
      const pz = b.z + b.vz * tHit - 0.5 * TUNING.gravity * tHit * tHit;
      const off = px - p.x;
      if (Math.abs(off) > 14 && Math.abs(off) < 80 + 40 * p.stat('ref') && pz < BAR_Z + 14 && Math.abs(px - W / 2) < GOAL_W / 2 + 26) {
        p.setState('dive');
        // lecture imparfaite : plus la frappe est proche, plus il se trompe ; un bon gardien se trompe moins.
        // de loin, il a le temps de prendre ses appuis et va chercher le ballon plus près du poteau
        const from = b.lastTouch ? dist(p.x, p.y, b.lastTouch.x, b.lastTouch.y) / M : 0;
        // derrière un mur, il voit partir le ballon trop tard pour en profiter
        const set = clamp((from - 13.5) / 4.5, 0, 1) * (m.masked ? 0.3 : 1);
        const reach = (NEAR_REACH + FAR_REACH * set) * TUNING.keeperReach * (0.5 + 0.66 * p.stat('ref'));
        const misread = rand(-1, 1) * 125 * (1.9 - 1.3 * p.stat('ref')) * lerp(1, 0.14, set);
        // de loin, il dose son plongeon pour arriver sur le ballon malgré le frottement
        const push = lerp(1, (2.5 * tHit) / (1 - Math.exp(-2.5 * tHit)), set);
        p.vx = clamp(((off + misread) / Math.max(tHit, 0.2)) * push, -reach, reach);
        p.vy = 0;
        return;
      }
    }
  }

  // placement : sur la ligne ballon-but, sort un peu quand le ballon approche
  const bd = Math.abs(b.y - gy);
  const k = clamp(bd / (44 * M), 0, 1);
  let tx = W / 2 + clamp((b.x - W / 2) * 0.3, -GOAL_W / 2 + 8, GOAL_W / 2 - 8);
  // loin du jeu, il quitte sa ligne pour couvrir le dos de sa défense, et recule à mesure que le ballon approche
  const high = m.control === t ? 12.5 : 9;
  let ty = gy + t.forward * (16 + 30 * (1 - k) + clamp((bd / M - 36) / 32, 0, 1) * high * M);
  // il ne sort pas sur un ballon que son équipe maîtrise
  const ownPass = m.passTarget?.team === t && m.passTarget !== p;
  // ballon qui file vers le but : il se décale tout de suite sur sa trajectoire, sans attendre pour plonger
  if (coming && !ownPass && b.touchAge > REFLEX - 0.22 * p.stat('ref')) {
    const tall = b.z > 0 || b.vz > 0 ? claimPoint(b, p) : null;
    // lobé, il recule sans quitter le ballon des yeux : moins vite qu'il ne court
    const back = m.lobbed ? BACKPEDAL : 1;
    if (tall && coming.t > 0.7) moveTo(p, tall.x, tall.y, dt, back, b);
    else moveTo(p, clamp(coming.x, W / 2 - GOAL_W / 2, W / 2 + GOAL_W / 2), gy + t.forward * 9, dt, back, b);
    return;
  }
  const inBox = bd < PEN_D && Math.abs(b.x - W / 2) < PEN_W / 2;
  if ((inBox && b.z < 30 && dist(p.x, p.y, b.x, b.y) < 8.5 * M && !b.dribbler && !ownPass && b.speed < 380) || (m.passTarget === p && !b.dribbler)) {
    const at = intercept(b, p);
    tx = at.x;
    ty = at.y;
  }
  const c = b.dribbler;
  if (c && c.team !== t && bd < 26 * M && Math.abs(b.x - W / 2) < 17 * M && clearPath(c.team, c)) {
    // face à un attaquant seul, il sort fermer l'angle
    const out = Math.min(7.5 * M, dist(b.x, b.y, W / 2, gy) * 0.42);
    const [ux, uy] = norm(b.x - W / 2, b.y - gy);
    tx = W / 2 + ux * out;
    ty = gy + uy * out;
  } else if (!c && !b.holder && !dead && m.control !== t && b.z < 14 && b.touchAge > 0.25 && bd < 24 * M) {
    // ballon dans le dos de la défense : il sort s'il est sûr d'arriver le premier
    const me = intercept(b, p);
    if (Math.abs(me.y - gy) < PEN_D && Math.abs(me.x - W / 2) < PEN_W / 2 && t.opponent.players.every((q) => intercept(b, q).t > me.t + 0.2)) {
      tx = me.x;
      ty = me.y;
    }
  } else if (free && !dead && !ownPass && b.z > 14 && b.touchAge > 0.25 && bd < 45 * M) {
    // ballon aérien : il sort le cueillir s'il y arrive avant les têtes ; un gardien autoritaire tente aussi les duels
    const at = claimPoint(b, p);
    if (at) {
      const rival = Math.min(...t.opponent.players.map((q) => dist(q.x, q.y, at.x, at.y) / q.topSpeed));
      if (rival > at.t + 0.1 || (Math.abs(at.y - gy) < 5.5 * M && p.stat('one') + 0.5 * p.stat('han') > 1)) {
        tx = at.x;
        ty = at.y;
      }
    }
  }
  moveTo(p, tx, ty, dt, 0.95, b);
  if (p.speed < 30) p.face(b.x - p.x, b.y - p.y);
}

/** Gardien monté sur un corner : il joue le ballon comme un attaquant, puis rentre dès que l'action est finie. */
function keeperUpAI(m: Match, p: Player, dt: number) {
  const t = p.team;
  const b = m.ball;
  if (p.state !== 'run') return;
  if (b.dribbler === p) return carrierAI(m, p, dt);
  const r = m.restart ?? m.dead;
  const spot = r?.team === t ? setPieceSpot(m, p) : null;
  if (spot) {
    // il arrive en sprint, avant que le tireur ne s'impatiente
    if (dist(p.x, p.y, spot[0], spot[1]) > 4 * M) moveTo(p, spot[0], spot[1], dt, 1.3, b);
    else jogTo(m, p, spot[0], spot[1], dt, 0.85);
    return;
  }
  if (!r && m.control === t && !b.holder && depthOf(t, b.y) > 0.76) {
    if (!b.dribbler && (m.passTarget === p || dist(p.x, p.y, b.x, b.y) < 6 * M)) goIntercept(m, p, dt);
    else moveTo(p, W / 2, t.targetGoalY - t.forward * 9 * M, dt, 0.8, b);
    return;
  }
  const home = t.ownGoalY + t.forward * M;
  moveTo(p, W / 2, home, dt, 1.1, b);
  // revenu devant sa surface, il reprend ses gants
  if (Math.abs(p.y - t.ownGoalY) < PEN_D) p.up = false;
}

/** Relance du gardien : au plus libre des joueurs proches, sinon un long ballon devant. */
function keeperRelease(m: Match, p: Player) {
  const t = p.team;
  const pass = choosePass(m, p);
  // long devant : pour lancer un contre, pour sauter un pressing, ou par goût du jeu direct
  const high = t.opponent.players.filter((q) => q.role !== 'GK' && depthOf(t, q.y) < 0.36).length;
  const odds = 0.08 + 0.25 * Math.max(0, -t.tactics.poss) + 0.09 * Math.max(0, high - 2) + (t.breakT > 0 ? 0.35 : 0) - 0.12 * Math.max(0, t.tactics.poss);
  if (Math.random() < odds * (0.6 + 0.7 * p.stat('kic'))) {
    let to: Player | null = null;
    let best = -Infinity;
    for (const q of t.players) {
      if (q.role === 'GK' || q.role === 'DEF' || q.state !== 'run' || depthOf(t, q.y) > offsideDepth(m, t)) continue;
      const s = Math.min(1, space(t, q.x, q.y) / (6 * M)) + depthOf(t, q.y) + (q.role === 'FWD' ? 0.3 + 0.3 * q.stat('str') : 0) + rand(0, 0.4);
      if (s > best) [best, to] = [s, q];
    }
    if (to) {
      const miss = (1.3 - p.stat('kic')) * 5 * M;
      m.passTo(p, to, 0, 0, true, [clamp(to.x + rand(-miss, miss), 2 * M, W - 2 * M), to.y + t.forward * rand(1, 5) * M]);
      return;
    }
  }
  if (pass && pass.score > 0.75 - 0.15 * p.team.tactics.poss) {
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
  if (r.kind === 'corner') {
    takeCorner(m, r);
    return;
  }
  if (r.kind === 'freekick' && range < 38) {
    const c = crossPoint(r);
    if (c.mate) {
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
