/**
 * Séance de tirs au but jouée, après une prolongation sans vainqueur.
 *
 * Tous les tirs vont vers le but du haut. Quand ton équipe tire, tu vises avec ←/→ (↑ : en lucarne, ↓ : à ras de
 * terre) et tu frappes en relâchant Espace : plus la frappe est appuyée, plus elle est rapide mais imprécise.
 * Quand l'adversaire tire, tu es le gardien : ←/→ pour te décaler sur ta ligne, Espace avec une direction pour
 * plonger de ce côté, une seule fois. Plonger avant l'élan du tireur, c'est lui montrer le côté à éviter ; pendant
 * l'élan, c'est un pari. L'ordinateur, lui, devine un côté selon ses réflexes.
 */
import { BAR_Z, GOAL_W, PITCH_H, PITCH_W, SPOT_D, TUNING } from './config';
import { penaltyOrder, Shootout, shootoutDecided } from './competition';
import type { Player, Team } from './entities';
import type { Input } from './input';
import type { Match } from './match';
import { clamp, dist, lerp, norm } from './math';

const W = PITCH_W;
const H = PITCH_H;

export type PenaltyPhase = 'setup' | 'aim' | 'runup' | 'flight' | 'result';
export type PenaltyOutcome = 'goal' | 'save' | 'miss';

/** hauteur visée au passage de la ligne : à ras de terre ou en lucarne */
export const LOW_Z = 8;
export const HIGH_Z = BAR_Z * 0.66;
/** longueur d'un plongeon : du centre, il couvre jusqu'aux abords du poteau */
const DIVE_SPAN = 35;

export class PenaltyScene {
  res: Shootout = { a: [], b: [], takersA: [], takersB: [] };
  phase: PenaltyPhase = 'setup';
  t = 0;
  shooter!: Team;
  kicker!: Player;
  keeper!: Player;
  /** visée de -1 (poteau gauche) à 1 (poteau droit) */
  aimX = 0;
  aimHigh = false;
  outcome: PenaltyOutcome | null = null;
  done = false;
  private power = 0.6;
  private order: Record<'A' | 'B', Player[]>;
  /** plan de l'ordinateur pour le tir à venir */
  private plan = { x: 0, high: false, power: 0.7, wait: 1 };
  /** plongeon du gardien de l'ordinateur, décidé à la frappe */
  private dive: { dir: number; at: number } | null = null;
  /** le gardien du joueur a déjà plongé sur ce tir */
  private dived = 0;
  /** point où le plongeon amène le gardien */
  private diveTo: number | null = null;

  constructor(private m: Match) {
    this.order = { A: penaltyOrder(m.teamA.players.map((p) => p.info)).map((i) => m.teamA.players.find((p) => p.info === i)!), B: [] };
    this.order.B = penaltyOrder(m.teamB.players.map((p) => p.info)).map((i) => m.teamB.players.find((p) => p.info === i)!);
    this.next();
  }

  /** L'équipe du joueur tire-t-elle ? */
  get humanShoots() {
    return this.shooter.human;
  }

  /** Point visé dans le but, en coordonnées du terrain (x) et hauteur (z). */
  get aimPoint(): [number, number] {
    return [W / 2 + this.aimX * (GOAL_W / 2 - 10), this.aimHigh ? HIGH_Z : LOW_Z];
  }

  /** Prochain tir, ou fin de la séance. */
  private next() {
    const r = this.res;
    if (shootoutDecided(r.a, r.b) || r.a.length + r.b.length >= 60) {
      this.done = true;
      return;
    }
    const aTurn = r.a.length === r.b.length;
    const m = this.m;
    this.shooter = aTurn ? m.teamA : m.teamB;
    const list = this.order[aTurn ? 'A' : 'B'];
    this.kicker = list[(aTurn ? r.a.length : r.b.length) % list.length];
    this.keeper = this.shooter.opponent.keeper;
    this.lineUp();
    if (m.human) m.human = aTurn ? this.kicker : this.keeper;
    m.charging = false;
    this.aimX = 0;
    this.aimHigh = false;
    this.power = 0.6;
    this.outcome = null;
    this.dive = null;
    this.dived = 0;
    this.diveTo = null;
    // l'ordinateur : un côté, rarement plein centre, parfois en lucarne
    const side = Math.random() < 0.5 ? -1 : 1;
    this.plan = {
      x: Math.random() < 0.12 ? 0 : side * lerp(0.35, 0.85, Math.random()),
      high: Math.random() < 0.25,
      power: lerp(0.5, 0.85, Math.random()),
      wait: lerp(0.9, 2, Math.random()),
    };
    this.phase = 'setup';
    this.t = 0;
  }

  /** Les autres attendent dans le rond central, le tireur derrière le point, le gardien sur sa ligne. */
  private lineUp() {
    const m = this.m;
    for (const team of [m.teamA, m.teamB]) {
      const mates = team.players.filter((p) => p !== this.kicker && p !== this.keeper && p.role !== 'GK');
      mates.forEach((p, i) => {
        const row = team === m.teamA ? -1 : 1;
        p.x = W / 2 + (i - (mates.length - 1) / 2) * 26;
        p.y = H / 2 + row * 16;
        this.still(p, 0, -1);
      });
    }
    // le gardien qui ne joue pas attend au bord de la surface
    const idle = this.shooter.keeper;
    idle.x = W / 2 + 230;
    idle.y = SPOT_D + 90;
    this.still(idle, -0.4, -1);
    this.kicker.x = W / 2 + 6;
    this.kicker.y = SPOT_D + 44;
    this.still(this.kicker, 0, -1);
    this.keeper.x = W / 2;
    this.keeper.y = 8;
    this.still(this.keeper, 0, 1);
    const b = this.m.ball;
    b.place(W / 2, SPOT_D);
    b.lastTouch = null;
    this.m.trail = [];
    this.m.trailOn = false;
  }

  private still(p: Player, fx: number, fy: number) {
    p.vx = p.vy = 0;
    p.setState('run');
    p.face(fx, fy);
  }

  update(dt: number, inp: Input) {
    this.t += dt;
    const m = this.m;
    const b = m.ball;
    const k = this.kicker;
    const gk = this.keeper;

    // le gardien du joueur se décale sur sa ligne puis plonge
    if (gk.team.human && gk.state === 'run' && this.phase !== 'result' && this.phase !== 'setup') {
      // une flèche tapée en même temps qu'Espace compte aussi
      const dir = Math.sign(inp.dx || inp.navX);
      if (inp.firePressed && dir && !this.dived) {
        this.dived = dir;
        // plongeon avant l'élan : le tireur le voit et ouvre son pied de l'autre côté
        if (this.phase === 'aim') this.plan.x = -this.dived * lerp(0.5, 0.85, Math.random());
        this.startDive(this.dived);
      } else if (b.holder !== gk && !this.dived) {
        gk.steer(inp.dx * 110, 0, dt, 900);
        gk.x = clamp(gk.x, W / 2 - GOAL_W / 2 + 6, W / 2 + GOAL_W / 2 - 6);
        gk.face(0, 1);
      }
    }

    switch (this.phase) {
      case 'setup':
        if (this.t > 0.8) this.setPhase('aim');
        break;
      case 'aim':
        if (this.humanShoots) this.aim(dt, inp);
        else if (this.t > this.plan.wait) {
          this.aimHigh = this.plan.high;
          this.power = this.plan.power;
          this.setPhase('runup');
        }
        break;
      case 'runup': {
        // élan : le tireur vient au ballon
        const [nx, ny] = norm(b.x - k.x, b.y + 6 - k.y);
        const sp = k.topSpeed * 0.75;
        k.steer(nx * sp, ny * sp, dt);
        k.face(0, -1);
        if (dist(k.x, k.y, b.x, b.y) < 14 || this.t > 1) this.strike();
        break;
      }
      case 'flight':
        if (this.dive && this.t >= this.dive.at && gk.state === 'run') this.startDive(this.dive.dir);
        break;
      case 'result':
        if (this.t > 1.9) {
          this.next();
          return;
        }
        break;
    }

    for (const p of m.all) p.update(dt);
    // le plongeon s'arrête entre le centre et le poteau ; le gardien ne sort jamais de son but
    if (this.diveTo !== null && (gk.x - this.diveTo) * Math.sign(gk.vx) >= 0) {
      gk.x = this.diveTo;
      gk.vx = 0;
    }
    gk.x = clamp(gk.x, W / 2 - GOAL_W / 2 + 2, W / 2 + GOAL_W / 2 - 2);
    if (this.phase === 'flight' || this.phase === 'result') {
      const prevY = b.y;
      b.update(dt);
      if (this.phase === 'flight') this.watchBall(prevY);
    }
  }

  private setPhase(p: PenaltyPhase) {
    this.phase = p;
    this.t = 0;
  }

  /** Visée et charge du joueur : la frappe part au relâchement d'Espace (ou à la charge pleine). */
  private aim(dt: number, inp: Input) {
    const m = this.m;
    this.aimX = clamp(this.aimX + inp.dx * 1.5 * dt, -1, 1);
    if (inp.dy < -0.5) this.aimHigh = true;
    if (inp.dy > 0.5) this.aimHigh = false;
    if (inp.firePressed && !m.charging) {
      m.charging = true;
      m.chargeT = 0;
    }
    if (m.charging) {
      m.chargeT += dt;
      if (inp.fireReleased || m.chargeT >= TUNING.chargeTime) {
        this.power = clamp(m.chargeT / TUNING.chargeTime, 0.15, 1);
        m.charging = false;
        this.setPhase('runup');
      }
    } else if (this.t > 10) {
      // trop d'hésitation : il frappe quand même, sans conviction
      this.power = 0.4;
      this.setPhase('runup');
    }
  }

  /** Frappe : direction et hauteur visées, avec une erreur qui croît avec la puissance et baisse avec la finition. */
  private strike() {
    const m = this.m;
    if (!this.humanShoots) this.aimX = this.plan.x;
    const b = m.ball;
    const k = this.kicker;
    const pw = this.power;
    const gkHuman = this.keeper.team.human;
    const err = (1 - k.stat('fin')) * 0.45 + 0.12;
    const x = this.aimX + (Math.random() - 0.5) * err * (0.4 + pw);
    const tx = W / 2 + x * (GOAL_W / 2 - 10);
    let tz = (this.aimHigh ? HIGH_Z : LOW_Z) + (Math.random() - 0.5) * (this.aimHigh ? 12 : 8) * (0.4 + pw);
    // en lucarne et à pleine puissance, le ballon peut passer au-dessus
    if (this.aimHigh) tz += Math.max(0, pw - 0.85) * 80 * Math.random();
    const speed = lerp(TUNING.shotMin, TUNING.shotMax, pw) * (0.9 + 0.15 * k.stat('lon'));
    const [nx, ny] = norm(tx - b.x, -b.y);
    const time = dist(b.x, b.y, tx, 0) / speed;
    const vz = (Math.max(0, tz) + 0.5 * TUNING.gravity * time * time) / time;
    k.strike(nx, ny, speed);
    m.kick(k, nx * speed, ny * speed, vz);
    m.trailOn = true;
    k.vx *= 0.3;
    k.vy *= 0.3;
    if (!gkHuman) this.cpuKeeperGuess(x, pw);
    this.setPhase('flight');
  }

  /** Le gardien de l'ordinateur devine un côté ; un bon gardien devine plus souvent, un tir mou se lit mieux. */
  private cpuKeeperGuess(x: number, pw: number) {
    const gk = this.keeper;
    const side = Math.abs(x) < 0.25 ? 0 : Math.sign(x);
    const read = 0.15 + 0.15 * gk.stat('ref') + 0.1 * gk.stat('one') + (pw < 0.45 ? 0.3 : 0);
    let dir: number;
    if (Math.random() < read) dir = side;
    else dir = side === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.random() < 0.3 ? 0 : -side;
    this.dive = { dir, at: lerp(0.06, 0.16, Math.random()) };
  }

  private startDive(dir: number) {
    const gk = this.keeper;
    if (!dir) return;
    gk.setState('dive');
    this.diveTo = clamp(gk.x + dir * DIVE_SPAN, W / 2 - GOAL_W / 2 + 6, W / 2 + GOAL_W / 2 - 6);
    gk.vx = dir * TUNING.keeperReach * (0.8 + 0.35 * gk.stat('ref'));
    gk.vy = 0;
    gk.face(dir, 0.6);
  }

  /** Arrêt, but ou tir à côté. */
  private watchBall(prevY: number) {
    const m = this.m;
    const b = m.ball;
    const gk = this.keeper;
    const diving = gk.state === 'dive';
    // allongé, le gardien couvre moins bien les tirs en hauteur
    const reach = (diving ? 12 + 5 * gk.stat('ref') : 14 + 6 * gk.stat('one')) * (diving && b.z > 26 ? 0.6 : 1);
    if (b.inNet === 0 && b.y > -2 && dist(gk.x, gk.y - (diving ? 10 : 0), b.x, b.y) < reach && b.z < BAR_Z + 8) {
      // un tir appuyé est parfois repoussé, sinon capté
      if (b.speed > 560 && Math.random() < 0.65 - 0.4 * gk.stat('han')) {
        m.kick(gk, -b.vx * 0.3 + (Math.random() - 0.5) * 300, Math.abs(b.vy) * 0.35, 80);
      } else {
        b.holder = gk;
        if (!diving) gk.setState('hold');
      }
      m.trailOn = false;
      return this.conclude('save');
    }
    if (prevY >= 0 && b.y < 0) {
      if (Math.abs(b.x - W / 2) < GOAL_W / 2 && b.z < BAR_Z) {
        b.inNet = -1;
        return this.conclude('goal');
      }
      return this.conclude('miss');
    }
    // poteau ou transversale qui renvoie le ballon, ou ballon arrêté
    if ((this.t > 0.25 && b.vy > 0) || this.t > 2.5) this.conclude('miss');
  }

  private conclude(o: PenaltyOutcome) {
    this.outcome = o;
    this.record();
    this.setPhase('result');
    const m = this.m;
    if (o === 'goal') {
      this.kicker.setState('celebrate');
      m.say('But !', 1.8);
    } else {
      m.say(o === 'save' ? 'Arrêt !' : 'À côté !', 1.8);
      if (o === 'save' && this.keeper.state === 'run') this.keeper.setState('celebrate');
    }
  }

  private record() {
    const r = this.res;
    const a = this.shooter === this.m.teamA;
    (a ? r.a : r.b).push(this.outcome === 'goal');
    (a ? r.takersA : r.takersB).push(this.kicker.info.name);
  }
}
