import { aiTakeRestart, bestPassTarget, kickoffSpot, updateTeamAI } from './ai';
import { BALL_R, BAR_Z, BOX_D, BOX_W, GOAL_W, PITCH_H, PITCH_W, TUNING } from './config';
import { Ball, Player, Role, Team } from './entities';
import { Input } from './input';
import { clamp, dist, lerp, norm } from './math';

export type MatchState = 'title' | 'play' | 'restart' | 'goal' | 'end';
export type RestartKind = 'kickoff' | 'throw' | 'corner' | 'goalkick';

export interface Restart {
  kind: RestartKind;
  team: Team;
  x: number;
  y: number;
  /** direction vers l'intérieur du terrain */
  ix: number;
  iy: number;
  taker: Player;
}

// 4-4-2 vu depuis son propre but : x de gauche à droite, d = profondeur (0 = sa ligne de but)
const FORMATION: { role: Role; x: number; d: number }[] = [
  { role: 'GK', x: 0.5, d: 0.02 },
  { role: 'DEF', x: 0.14, d: 0.2 },
  { role: 'DEF', x: 0.38, d: 0.16 },
  { role: 'DEF', x: 0.62, d: 0.16 },
  { role: 'DEF', x: 0.86, d: 0.2 },
  { role: 'MID', x: 0.14, d: 0.42 },
  { role: 'MID', x: 0.38, d: 0.37 },
  { role: 'MID', x: 0.62, d: 0.37 },
  { role: 'MID', x: 0.86, d: 0.42 },
  { role: 'FWD', x: 0.4, d: 0.6 },
  { role: 'FWD', x: 0.6, d: 0.62 },
];

const RESTART_LABEL: Record<RestartKind, string> = {
  kickoff: "Coup d'envoi",
  throw: 'Touche',
  corner: 'Corner',
  goalkick: 'Six mètres',
};

export class Match {
  state: MatchState = 'title';
  stateT = 0;
  clock = 0;
  ball = new Ball();
  teamA = new Team('A', 'AS Tomate', 'ATO', '#E2362F', true, true);
  teamB = new Team('B', 'Stade Marinière', 'SMA', '#2E6CD6', false, false);
  all: Player[] = [];
  human: Player;
  message = '';
  messageT = 0;
  charging = false;
  chargeT = 0;
  aftertouch: { p: Player; dx: number; dy: number; t: number } | null = null;
  trail: { x: number; y: number; z: number }[] = [];
  trailOn = false;
  restart: Restart | null = null;
  lastScorer: Team | null = null;
  private switchCooldown = 0;

  constructor(private input: Input) {
    this.teamA.opponent = this.teamB;
    this.teamB.opponent = this.teamA;
    for (const team of [this.teamA, this.teamB]) {
      FORMATION.forEach((f, i) => {
        const variant = (i * (team.side === 'A' ? 3 : 1) + (team.side === 'A' ? 1 : 2)) % 4;
        team.players.push(new Player(team, i, f.role, variant, { x: f.x, d: f.d }));
      });
    }
    this.all = [...this.teamA.players, ...this.teamB.players];
    this.human = this.teamA.players[9];
    this.kickoff(this.teamA);
    this.state = 'title';
  }

  // ————— états —————

  update(dt: number) {
    this.stateT += dt;
    this.messageT -= dt;
    this.switchCooldown -= dt;
    const inp = this.input;

    switch (this.state) {
      case 'title':
        if (inp.firePressed) this.startMatch();
        break;
      case 'end':
        if (inp.firePressed && this.stateT > 1) this.startMatch();
        break;
      case 'goal':
        for (const p of this.all) {
          if (p.state === 'run') p.steer(0, 0, dt);
          p.update(dt);
        }
        this.ball.update(dt);
        if (this.stateT > 2.6) this.kickoff(this.lastScorer!.opponent);
        break;
      case 'restart':
        this.updateRestart(dt);
        break;
      case 'play':
        this.updatePlay(dt);
        break;
    }
  }

  private startMatch() {
    this.teamA.score = 0;
    this.teamB.score = 0;
    this.clock = 0;
    this.kickoff(Math.random() < 0.5 ? this.teamA : this.teamB);
  }

  private setState(s: MatchState) {
    this.state = s;
    this.stateT = 0;
  }

  private say(text: string, t = 1.4) {
    this.message = text;
    this.messageT = t;
  }

  private updatePlay(dt: number) {
    this.clock += dt;
    if (this.clock >= TUNING.matchSeconds) {
      this.setState('end');
      this.say('Fin du match', 99);
      return;
    }
    this.updateHuman(dt);
    updateTeamAI(this, this.teamA, dt);
    updateTeamAI(this, this.teamB, dt);
    for (const p of this.all) p.update(dt);
    this.separate();
    const prevY = this.ball.y;
    this.ball.update(dt);
    this.resolveTouches();
    this.updateTrail();
    this.checkBall(prevY);
    this.updateSwitch();
  }

  // ————— possession —————

  possession(): Team | null {
    const b = this.ball;
    if (b.holder) return b.holder.team;
    const lt = b.lastTouch;
    if (lt && b.touchAge < 0.7 && dist(lt.x, lt.y, b.x, b.y) < 45) return lt.team;
    return null;
  }

  carrier(): Player | null {
    const b = this.ball;
    if (b.holder) return b.holder;
    return this.possession() ? b.lastTouch : null;
  }

  // ————— joueur humain —————

  private updateHuman(dt: number) {
    const p = this.human;
    const inp = this.input;
    const b = this.ball;

    if (this.aftertouch) {
      const a = this.aftertouch;
      a.t += dt;
      if (a.t > TUNING.aftertouchTime || b.lastTouch !== a.p) {
        this.aftertouch = null;
      } else if (inp.moving) {
        // composante latérale : effet ; composante dans l'axe : tir plongeant ou relevé
        const lat = inp.dx * -a.dy + inp.dy * a.dx;
        const lon = inp.dx * a.dx + inp.dy * a.dy;
        b.spin = clamp(b.spin + lat * 2.6 * dt, -1, 1);
        if (b.z > 0 || b.vz > 0) b.vz -= lon * TUNING.liftControl * dt;
      }
    }

    if (p.state !== 'run') {
      this.charging = false;
      return;
    }

    const slow = this.charging ? 0.8 : this.hasBall(p) ? TUNING.dribbleSlow : 1;
    const sp = TUNING.playerSpeed * slow;
    p.steer(inp.dx * sp, inp.dy * sp, dt);
    if (inp.moving) p.face(inp.dx, inp.dy);

    const [ax, ay] = inp.moving ? norm(inp.dx, inp.dy) : [p.fx, p.fy];
    const d = dist(p.x, p.y, b.x, b.y);

    if (inp.firePressed) {
      if (d < 26 && b.z < 22) {
        this.charging = true;
        this.chargeT = 0;
      } else if (d < 36 && b.z >= 22 && b.z < 75) {
        this.kick(p, ax * 320, ay * 320, 70);
      } else {
        this.startSlide(p);
        return;
      }
    }

    if (this.charging) {
      this.chargeT += dt;
      if (d > 34) {
        this.charging = false;
      } else if (inp.fireReleased || this.chargeT >= TUNING.chargeTime) {
        this.charging = false;
        if (this.chargeT < TUNING.tapTime) {
          this.passTo(p, bestPassTarget(this, p, [ax, ay]), ax, ay);
        } else {
          const power = clamp((this.chargeT - TUNING.tapTime) / (TUNING.chargeTime - TUNING.tapTime), 0.15, 1);
          this.shoot(p, ax, ay, power);
          this.aftertouch = { p, dx: ax, dy: ay, t: 0 };
        }
      }
    }
  }

  get chargePower() {
    return this.charging ? clamp((this.chargeT - TUNING.tapTime) / (TUNING.chargeTime - TUNING.tapTime), 0, 1) : 0;
  }

  hasBall(p: Player) {
    const b = this.ball;
    return b.lastTouch === p && b.touchAge < 0.5 && dist(p.x, p.y, b.x, b.y) < 40;
  }

  /** Passe le contrôle au coéquipier le mieux placé pour aller chercher le ballon. */
  private updateSwitch() {
    // un coéquipier qui a le ballon passe aussitôt sous contrôle
    const c = this.carrier();
    if (c && c.team === this.teamA && c.role !== 'GK' && c !== this.human && !this.charging) {
      this.human = c;
      this.switchCooldown = 0.3;
      return;
    }
    if (this.charging || this.switchCooldown > 0 || this.human.state === 'slide') return;
    if (this.hasBall(this.human)) return;
    const b = this.ball;
    const px = b.x + b.vx * 0.35;
    const py = b.y + b.vy * 0.35;
    let best = this.human;
    let bd = dist(best.x, best.y, px, py);
    for (const p of this.teamA.players) {
      if (p.role === 'GK' || p.state !== 'run') continue;
      const d = dist(p.x, p.y, px, py);
      if (d + 28 < bd) {
        best = p;
        bd = d;
      }
    }
    if (best !== this.human) {
      this.human = best;
      this.switchCooldown = 0.3;
    }
  }

  // ————— actions sur le ballon —————

  kick(p: Player, vx: number, vy: number, vz: number, spin = 0) {
    const b = this.ball;
    b.holder = null;
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.spin = spin;
    if (vz > 0) b.z = Math.max(b.z, 1);
    this.touch(p);
    p.touchCooldown = 0.3;
    this.trail = [];
  }

  passTo(p: Player, target: Player | null, dx: number, dy: number, lofted = false) {
    const b = this.ball;
    let tx = b.x + dx * 260;
    let ty = b.y + dy * 260;
    if (target) {
      const t = dist(b.x, b.y, target.x, target.y) / TUNING.passSpeed;
      tx = target.x + target.vx * t * 0.8;
      ty = target.y + target.vy * t * 0.8;
    }
    const d = dist(b.x, b.y, tx, ty);
    const [nx, ny] = norm(tx - b.x, ty - b.y);
    if (lofted || d > 380) {
      const sp = clamp(d * 0.95, 300, 600);
      const flight = d / sp;
      this.kick(p, nx * sp, ny * sp, (TUNING.gravity * flight) / 2);
    } else {
      const sp = clamp(d * TUNING.groundFriction + 150, 220, TUNING.passSpeed * 1.4);
      this.kick(p, nx * sp, ny * sp, 0);
    }
  }

  shoot(p: Player, dx: number, dy: number, power: number, spin = 0) {
    const sp = lerp(TUNING.shotMin, TUNING.shotMax, power);
    this.kick(p, dx * sp, dy * sp, 60 + power * TUNING.shotLift, spin);
    this.trailOn = true;
  }

  startSlide(p: Player) {
    p.setState('slide');
    p.vx = p.fx * TUNING.tackleSpeed;
    p.vy = p.fy * TUNING.tackleSpeed;
  }

  private touch(p: Player) {
    const b = this.ball;
    b.lastTouch = p;
    b.touchAge = 0;
    if (this.aftertouch && this.aftertouch.p !== p) this.aftertouch = null;
  }

  private resolveTouches() {
    const b = this.ball;
    if (b.holder) return;

    // tacles glissés : le ballon part, l'adversaire touché tombe
    for (const p of this.all) {
      if (p.state !== 'slide' || p.stateT > 0.42) continue;
      if (dist(p.x, p.y, b.x, b.y) < 20 && b.z < 16 && p.touchCooldown <= 0) {
        const sp = 230 + Math.random() * 90;
        this.kick(p, p.fx * sp + (Math.random() - 0.5) * 80, p.fy * sp + (Math.random() - 0.5) * 80, 40);
        this.trailOn = false;
      }
      for (const q of p.team.opponent.players) {
        if (q.state === 'run' && q.role !== 'GK' && dist(p.x, p.y, q.x, q.y) < 20) {
          q.setState('down');
          q.vx = p.vx * 0.4;
          q.vy = p.vy * 0.4;
          if (q === this.human) this.charging = false;
        }
      }
    }

    // gardiens : arrêt ou parade dans leur surface
    for (const k of [this.teamA.keeper, this.teamB.keeper]) {
      if ((k.state !== 'run' && k.state !== 'dive') || k.touchCooldown > 0) continue;
      const reach = k.state === 'dive' ? 26 : 18;
      const depth = Math.abs(b.y - k.team.ownGoalY);
      if (depth > 270 || Math.abs(b.x - PITCH_W / 2) > 330) continue;
      if (dist(k.x, k.y - (k.state === 'dive' ? 10 : 0), b.x, b.y) < reach && b.z < BAR_Z + 8) {
        if (b.speed > 560 && Math.random() < 0.4) {
          this.kick(k, -b.vx * 0.25 + (Math.random() - 0.5) * 360, -b.vy * 0.35, 70);
          k.touchCooldown = 0.5;
          this.trailOn = false;
        } else {
          b.holder = k;
          b.spin = 0;
          k.holdT = 0;
          this.touch(k);
          this.trailOn = false;
          this.aftertouch = null;
          if (k.state !== 'dive') k.setState('hold');
        }
        return;
      }
    }

    // au pied : seul le joueur le plus proche touche le ballon
    if (b.z > 14) return;
    let best: Player | null = null;
    let bd = 15;
    for (const p of this.all) {
      if (p.state !== 'run' || p.touchCooldown > 0) continue;
      const d = dist(p.x, p.y, b.x, b.y);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    if (!best) return;
    const p = best;
    if (p === this.human && this.charging) {
      // pendant la charge du tir, le ballon reste au pied
      b.x = p.x + p.fx * 10;
      b.y = p.y + p.fy * 8;
      b.vx = p.vx;
      b.vy = p.vy;
    } else {
      b.vx = p.vx * TUNING.touchPush + p.fx * 25;
      b.vy = p.vy * TUNING.touchPush + p.fy * 25;
      b.x = p.x + p.fx * 11;
      b.y = p.y + p.fy * 9;
      p.touchCooldown = 0.14;
    }
    b.z = 0;
    b.vz = 0;
    b.spin = 0;
    this.trailOn = false;
    this.touch(p);
  }

  private separate() {
    const ps = this.all;
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i];
        const c = ps[j];
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d < 15 && d > 0.01) {
          const push = (15 - d) / 2;
          a.x -= (dx / d) * push;
          a.y -= (dy / d) * push;
          c.x += (dx / d) * push;
          c.y += (dy / d) * push;
        }
      }
    }
  }

  private updateTrail() {
    const b = this.ball;
    if (!this.trailOn) {
      if (this.trail.length) this.trail.shift();
      return;
    }
    this.trail.push({ x: b.x, y: b.y, z: b.z });
    if (this.trail.length > 40) this.trail.shift();
    if (b.z === 0 && b.speed < 250) this.trailOn = false;
  }

  // ————— règles —————

  private checkBall(prevY: number) {
    const b = this.ball;
    if (b.holder) return;
    const cx = PITCH_W / 2;
    const inMouth = Math.abs(b.x - cx) < GOAL_W / 2 && b.z < BAR_Z;

    if (prevY >= 0 && b.y < 0 && inMouth) return this.goal(this.teamA, -1);
    if (prevY <= PITCH_H && b.y > PITCH_H && inMouth) return this.goal(this.teamB, 1);

    const lt = b.lastTouch;
    if (b.x < -BALL_R || b.x > PITCH_W + BALL_R) {
      const team = lt ? lt.team.opponent : this.teamA;
      this.startRestart('throw', team, clamp(b.x, 0, PITCH_W), clamp(b.y, 30, PITCH_H - 30));
    } else if (b.y < -BALL_R) {
      this.goalLineOut(this.teamB, 0, b.x < cx);
    } else if (b.y > PITCH_H + BALL_R) {
      this.goalLineOut(this.teamA, PITCH_H, b.x < cx);
    }
  }

  private goalLineOut(defending: Team, lineY: number, leftSide: boolean) {
    const into = lineY === 0 ? 1 : -1;
    const lt = this.ball.lastTouch;
    if (lt && lt.team === defending) {
      this.startRestart('corner', defending.opponent, leftSide ? 4 : PITCH_W - 4, lineY + into * 4);
    } else {
      const x = PITCH_W / 2 + (leftSide ? -1 : 1) * (BOX_W / 2 - 14);
      this.startRestart('goalkick', defending, x, lineY + into * (BOX_D - 6));
    }
  }

  private goal(scorer: Team, side: number) {
    scorer.score++;
    this.lastScorer = scorer;
    this.ball.inNet = side;
    this.charging = false;
    this.aftertouch = null;
    this.setState('goal');
    this.say('BUT !', 2.6);
    for (const p of scorer.players) if (p.role !== 'GK' && p.state === 'run') p.setState('celebrate');
  }

  kickoff(team: Team) {
    for (const t of [this.teamA, this.teamB]) {
      for (const p of t.players) {
        const [x, y] = kickoffSpot(p, t === team);
        p.x = x;
        p.y = y;
        p.vx = p.vy = 0;
        p.setState('run');
        p.face(0, t.forward);
      }
    }
    this.startRestart('kickoff', team, PITCH_W / 2, PITCH_H / 2);
  }

  startRestart(kind: RestartKind, team: Team, x: number, y: number) {
    this.ball.place(x, y);
    this.charging = false;
    this.aftertouch = null;
    this.trailOn = false;
    let taker = team.keeper;
    if (kind !== 'goalkick') {
      let bd = Infinity;
      for (const p of team.players) {
        if (p.role === 'GK') continue;
        const d = dist(p.x, p.y, x, y);
        if (d < bd) {
          bd = d;
          taker = p;
        }
      }
    }
    let [ix, iy] = norm(PITCH_W / 2 - x, PITCH_H / 2 - y);
    if (kind === 'throw') [ix, iy] = [x < PITCH_W / 2 ? 1 : -1, 0];
    if (kind === 'kickoff') [ix, iy] = [0, team.forward];
    if (kind === 'corner') [ix, iy] = norm(PITCH_W / 2 - x, team.targetGoalY - y + team.forward * 160);
    this.restart = { kind, team, x, y, ix, iy, taker };
    if (team.human && taker.role !== 'GK') this.human = taker;
    this.setState('restart');
    this.say(RESTART_LABEL[kind]);
  }

  private updateRestart(dt: number) {
    const r = this.restart!;
    const t = r.taker;
    const sx = r.x - r.ix * 12;
    const sy = r.y - r.iy * 10;
    const d = dist(t.x, t.y, sx, sy);
    if (this.stateT > 3) {
      t.x = sx;
      t.y = sy;
    }
    const [nx, ny] = norm(sx - t.x, sy - t.y);
    const sp = Math.min(TUNING.playerSpeed * 1.2, d * 6);
    t.steer(nx * sp, ny * sp, dt);
    t.face(r.ix, r.iy);
    updateTeamAI(this, this.teamA, dt);
    updateTeamAI(this, this.teamB, dt);
    for (const p of this.all) p.update(dt);
    this.separate();

    if (this.stateT > 0.9 && d < 8) {
      t.vx = t.vy = 0;
      t.face(r.ix, r.iy);
      this.restart = null;
      this.setState('play');
      if (r.team.human && t.role !== 'GK') {
        this.human = t;
        this.switchCooldown = 0.8;
      } else {
        aiTakeRestart(this, r);
      }
    }
  }
}
