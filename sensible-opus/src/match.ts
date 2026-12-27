import { openCross, aiTakeRestart, bestPassTarget, crossPoint, freeKickRange, goIntercept, groundPassSpeed, humanPassPoint, isOffside, kickoffSpot, leadPoint, LOFT_D, offsideLineY, setPieceReady, startOneTwo, updateTeamAI } from './ai';
import { BALL_R, BAR_Z, BOX_D, BOX_W, GOAL_W, M, PEN_D, PEN_W, PITCH_H, PITCH_W, SPOT_D, TUNING } from './config';
import { penaltyOrder, type Shootout } from './competition';
import type { Club, PlayerInfo } from './data';
import { Ball, Player, Role, Team } from './entities';
import { Input } from './input';
import { pickAwayKit, pickKeeperColor } from './kits';
import { PenaltyScene } from './penalties';
import { clamp, dist, lerp, norm, rand } from './math';
import { SHAPES } from './tactics';

export type MatchState = 'play' | 'restart' | 'goal' | 'pens' | 'end';

export interface MatchOptions {
  /** match de compétition : l'écran de fin propose de continuer plutôt que de rejouer */
  competition?: boolean;
  /** nom de la compétition et du tour, sous le tableau d'affichage */
  label?: string;
  /** élimination directe : prolongation puis tirs au but en cas d'égalité */
  knockout?: boolean;
  /** l'équipe du joueur se déplace : l'adversaire garde sa tenue domicile */
  humanAway?: boolean;
  /** les deux équipes sont jouées par l'ordinateur : on regarde */
  spectator?: boolean;
}

/** Fait de jeu, pour les statistiques des matchs simulés. */
export type MatchEvent = 'shot' | 'goal' | 'pass' | 'received' | 'foul' | 'card' | 'keeperUp' | RestartKind;
export type RestartKind = 'kickoff' | 'throw' | 'corner' | 'goalkick' | 'offside' | 'freekick' | 'penalty';

/** risque qu'un défenseur débordé accroche le porteur qui vient de l'éliminer */
const TRIP = 0.45;
/** risque qu'un défenseur qui coupe un centre tendu devant son but trompe son gardien */
const OWN_GOAL = 0.2;
/** distance à laquelle un défenseur peut contrer un tir */
const BLOCK_R = 18;
/** adresse d'un tireur seul, et ce qu'un défenseur sur le dos lui fait perdre */
const CALM_SHOT = 0.85;
const RUSHED_SHOT = 1.9;
/** avantage de l'attaquant dans les duels aériens devant le but */
const AERIAL = 0.2;
/** imprécision des têtes au but, à neuf mètres : elle grandit avec la distance */
const HEAD_SPREAD = 62;
/** temps additionnel maximal pour laisser finir une action, en secondes */
const ADDED = 9;
/** au clavier : charge sous laquelle un tir peut devenir un lob, et distance de la ligne de but d'où l'on peut centrer */
const LOB_POWER = 0.65;
const CROSS_D = 32 * M;
/** risque de carton jaune : tacle glissé en retard, joueur accroché */
const BOOK_SLIDE = 0.36;
const BOOK_TRIP = 0.18;

/** temps restant, en part de la durée du match, sous lequel un gardien mené d'un but monte sur corner */
const LAST_CHANCE = 0.06;
/** distance du but adverse, en mètres, d'où on le voit arriver */
const KEEPER_FROM = 48;

/** remplacements : nombre permis, et moment à partir duquel on y pense */
const MAX_SUBS = 3;
const SUB_FROM = 0.6;

/** Aisance d'un remplaçant à un poste du dispositif, de 0 à 1. */
function postFit(pos: string, base: Player['base']) {
  const wide = Math.abs(base.x - 0.5) > 0.3;
  const post = base.role === 'DEF' ? (wide ? 'back' : 'stopper') : base.role === 'MID' ? (wide ? 'wing' : 'middle') : 'striker';
  const from = pos === 'DL' || pos === 'DR' ? 'back' : pos === 'DC' ? 'stopper' : pos === 'ML' || pos === 'MR' ? 'wing' : pos === 'MC' ? 'middle' : 'striker';
  if (from === post) return 1;
  const near = [from, post].sort().join(' ');
  return near === 'back stopper' || near === 'striker wing' || near === 'middle wing' || near === 'back wing' ? 0.88 : near === 'middle stopper' ? 0.82 : 0.5;
}

function rotate([x, y]: [number, number], a: number): [number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}

export interface Restart {
  kind: RestartKind;
  team: Team;
  x: number;
  y: number;
  /** direction vers l'intérieur du terrain */
  ix: number;
  iy: number;
  taker: Player;
  /** joueurs du mur sur un coup franc à portée de but, de gauche à droite */
  wall?: Player[];
  /** corner : place de chacun, en mètres depuis l'axe (vers le côté du ballon) et la ligne de but */
  plan?: Map<Player, [number, number]>;
  /** corner de la dernière chance : le gardien de l'équipe qui tire monte */
  keeperUp?: boolean;
  /** corner de l'ordinateur : premier poteau, second poteau, point de penalty ou à deux */
  variant?: 'near' | 'far' | 'spot' | 'short';
}

// 4-4-2 vu depuis son propre but : x de gauche à droite, d = profondeur (0 = sa ligne de but)
const RESTART_LABEL: Record<RestartKind, string> = {
  kickoff: "Coup d'envoi",
  throw: 'Touche',
  corner: 'Corner',
  goalkick: 'Six mètres',
  offside: 'Hors-jeu',
  freekick: 'Coup franc',
  penalty: 'Penalty !',
};

/** Nombre stable tiré du nom d'un joueur : il fixe son apparence d'un match à l'autre. */
function lookOf(name: string) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return h >>> 0;
}

export class Match {
  state: MatchState = 'restart';
  stateT = 0;
  clock = 0;
  ball = new Ball();
  teamA: Team;
  teamB: Team;
  all: Player[] = [];
  /** joueur contrôlé au clavier, null quand on regarde un match entre ordinateurs */
  human: Player | null = null;
  /** observateur facultatif des faits de jeu */
  onEvent: ((kind: MatchEvent, team: Team, detail: string) => void) | null = null;
  message = '';
  messageT = 0;
  charging = false;
  chargeT = 0;
  aftertouch: { p: Player; dx: number; dy: number; t: number } | null = null;
  trail: { x: number; y: number; z: number }[] = [];
  trailOn = false;
  restart: Restart | null = null;
  lastScorer: Team | null = null;
  /** receveur de la dernière passe, qui va au-devant du ballon */
  passTarget: Player | null = null;
  /** équipe qui a la maîtrise du jeu : elle la garde pendant ses passes, jusqu'à ce que l'autre prenne le ballon */
  control: Team | null = null;
  /** flèche tenue au moment de la passe : tant qu'elle ne change pas, le receveur va seul au ballon */
  private passDir: [number, number] | null = null;
  /** buteur du dernier but (vide sur but contre son camp) */
  scorerName = '';
  /** défenseur malheureux du dernier but contre son camp, et manière dont le but a été marqué */
  ownGoalBy = '';
  scoredHow = '';
  /** liste des buts, pour l'écran de fin */
  goals: { team: Team; name: string; minute: number }[] = [];
  /** expulsions, pour l'écran de fin */
  sentOff: { team: Team; name: string; minute: number }[] = [];
  /** joueur qui vient de recevoir un carton rouge : il sort pendant l'arrêt de jeu */
  private leaving: Player | null = null;
  /** les onze de départ de chaque équipe, avec leur poste */
  private squads: { team: Team; list: { p: Player; role: Role; base: Player['base'] }[] }[] = [];
  /** remplacements, pour l'écran et les statistiques */
  changes: { team: Team; on: string; off: string; minute: number }[] = [];
  /** prolongation en cours ou jouée */
  extraTime = false;
  /** séance de tirs au but, après une prolongation sans vainqueur : en cours, puis son résultat */
  penalty: PenaltyScene | null = null;
  pens: Shootout | null = null;
  /** hors-jeu signalé : ligne et position du joueur au départ du ballon, à montrer pendant l'arrêt de jeu */
  offsideCall: { x: number; y: number; lineY: number } | null = null;
  /** attaquants en position de hors-jeu quand un coéquipier a joué le ballon : ils ne peuvent plus y toucher */
  private flagged: { p: Player; x: number; y: number }[] = [];
  private flagLineY = 0;
  /** touche, corner ou six mètres en cours : pas de hors-jeu sur ce premier ballon */
  private exempt: Restart | null = null;
  /** ballon posé, le jeu attend la frappe du tireur (touche, corner, coup franc, penalty) */
  dead: Restart | null = null;
  /** auteur du dernier tir, crédité du but même si le ballon est dévié */
  shotBy: Player | null = null;
  /** nature du dernier tir : volée, lob, tête plongeante… */
  private shotHow = '';
  /** coup franc tiré par-dessus un mur : le gardien est masqué */
  masked = false;
  /** deuxième ballon : temps pendant lequel une parade, un contre ou un poteau laisse le ballon à qui le veut */
  loose = 0;
  /** temps de jeu écoulé depuis le dernier tir : quand rien ne se passe, les équipes se découvrent */
  sinceShot = 0;
  /** numéro de la touche en cours, pour qu'un joueur ne tente sa chance qu'une fois sur un même ballon */
  private touchId = 0;
  private switchCooldown = 0;

  /** l'équipe qui reçoit garde sa tenue domicile, l'autre prend celle qui se distingue le mieux */
  constructor(
    private input: Input,
    clubA: Club,
    clubB: Club,
    readonly opts: MatchOptions = {},
  ) {
    const kitA = opts.humanAway ? pickAwayKit(clubB.home, clubA) : clubA.home;
    const kitB = opts.humanAway ? clubB.home : pickAwayKit(kitA, clubB);
    const gkA = pickKeeperColor([kitA.colors[0], kitB.colors[0], kitA.shorts]);
    const gkB = pickKeeperColor([kitA.colors[0], kitB.colors[0], kitB.shorts, gkA]);
    this.teamA = new Team('A', clubA, kitA, gkA, true, !opts.spectator);
    this.teamB = new Team('B', clubB, kitB, gkB, false, false);
    this.teamA.opponent = this.teamB;
    this.teamB.opponent = this.teamA;
    for (const team of [this.teamA, this.teamB]) {
      SHAPES[team.tactics.shape].forEach((f, i) => {
        const info = team.club.players[i];
        // la formation est donnée vu de son propre but : on la retourne pour l'équipe du haut
        const x = team.up ? f.x : 1 - f.x;
        team.players.push(new Player(team, i, f.role, lookOf(info.name), { ...f, x }, info));
      });
    }
    this.squads = [this.teamA, this.teamB].map((team) => ({ team, list: team.players.map((p) => ({ p, role: p.role, base: p.base })) }));
    this.startMatch();
  }

  /** Vedette de l'équipe : le meilleur milieu ou attaquant, d'autant plus recherché qu'il dépasse les autres. */
  private chooseStar(t: Team) {
    const field = t.players.filter((p) => p.role !== 'GK');
    const mean = field.reduce((s, p) => s + p.info.ca, 0) / field.length;
    t.star = field.filter((p) => p.role !== 'DEF').reduce<Player | null>((a, p) => (!a || p.info.ca > a.info.ca ? p : a), null);
    t.starK = t.star ? clamp((t.star.info.ca - mean) / 22, 0, 1) : 0;
  }

  // ————— états —————

  update(dt: number) {
    this.stateT += dt;
    this.messageT -= dt;
    this.switchCooldown -= dt;
    const inp = this.input;

    switch (this.state) {
      case 'end':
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
      case 'pens':
        this.penalty!.update(dt, inp);
        if (this.penalty!.done) {
          this.pens = this.penalty!.res;
          this.setState('end');
          this.say('Fin du match', 99);
        }
        break;
      case 'play':
        this.updatePlay(dt);
        break;
    }
  }

  startMatch() {
    this.teamA.score = 0;
    this.teamB.score = 0;
    this.clock = 0;
    this.goals = [];
    this.extraTime = false;
    this.penalty = null;
    this.pens = null;
    this.sentOff = [];
    this.leaving = null;
    this.sinceShot = 0;
    this.changes = [];
    for (const { team, list } of this.squads) {
      team.reds = team.subs = 0;
      team.bench = [...(team.club.bench ?? [])];
      team.players = list.map(({ p, role, base }) => Object.assign(p, { role, base, yellow: 0, cardT: 0, energy: 1 }));
      this.chooseStar(team);
    }
    this.all = [...this.teamA.players, ...this.teamB.players];
    this.human = this.opts.spectator ? null : this.teamA.players[9];
    this.kickoff(Math.random() < 0.5 ? this.teamA : this.teamB);
  }

  private setState(s: MatchState) {
    this.state = s;
    this.stateT = 0;
  }

  say(text: string, t = 1.4) {
    this.message = text;
    this.messageT = t;
  }

  private updatePlay(dt: number) {
    if (!this.dead) {
      this.clock += dt;
      this.sinceShot += dt;
    }
    const over = this.clock - TUNING.matchSeconds * (this.extraTime ? 4 / 3 : 1);
    if (over >= 0 && (over > ADDED || !this.lively)) {
      const level = this.teamA.score === this.teamB.score;
      if (this.opts.knockout && level && !this.extraTime) {
        // prolongation : deux fois quinze minutes, ramenées au tiers de la durée du match
        this.extraTime = true;
        this.kickoff(Math.random() < 0.5 ? this.teamA : this.teamB);
        this.say('Prolongation', 2.2);
        return;
      }
      if (this.opts.knockout && level) {
        this.charging = false;
        this.aftertouch = null;
        this.penalty = new PenaltyScene(this);
        this.setState('pens');
        this.say('Tirs au but', 2);
        return;
      }
      this.setState('end');
      this.say('Fin du match', 99);
      return;
    }
    this.updateHuman(dt);
    updateTeamAI(this, this.teamA, dt);
    updateTeamAI(this, this.teamB, dt);
    for (const p of this.all) {
      p.update(dt);
      p.tire(dt);
    }
    this.separate();
    const prevY = this.ball.y;
    this.loose -= dt;
    this.ball.update(dt);
    if (this.ball.hitPost) {
      this.ball.hitPost = false;
      this.secondBall();
      this.say('Sur le montant !', 0.9);
    }
    this.resolveTouches();
    this.updateTrail();
    this.checkBall(prevY);
    this.updateSwitch();
  }

  /** Action chaude : l'arbitre attend qu'elle se termine avant de siffler la fin. */
  private get lively() {
    const b = this.ball;
    if (this.dead) return this.dead.kind === 'penalty' || (this.dead.kind === 'freekick' && freeKickRange(this.dead));
    if (b.holder || !this.control) return false;
    if (this.shotBy || this.loose > 0) return true;
    return Math.abs(b.y - this.control.targetGoalY) < 32 * M;
  }

  // ————— joueur humain —————

  private updateHuman(dt: number) {
    const p = this.human;
    if (!p) return;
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

    if (this.dead?.taker === p) {
      this.humanSetPiece(this.dead, dt);
      return;
    }

    const owns = b.dribbler === p;
    const slow = this.charging ? 0.8 : owns ? TUNING.dribbleSlow : 1;
    const sp = p.topSpeed * slow;
    if (this.receiving(p)) {
      goIntercept(this, p, dt);
    } else {
      if (owns && inp.moving && !this.charging) this.humanFeint(p, inp.dx, inp.dy);
      if (p.state !== 'run') return;
      p.steer(inp.dx * sp, inp.dy * sp, dt);
      if (inp.moving) p.face(inp.dx, inp.dy);
    }

    const [ax, ay] = inp.moving ? norm(inp.dx, inp.dy) : [p.fx, p.fy];
    const d = dist(p.x, p.y, b.x, b.y);

    if (inp.firePressed) {
      if (owns || (d < 26 && b.z < 22 && !b.holder)) {
        this.charging = true;
        this.chargeT = 0;
      } else if (d < 36 && b.z >= 22 && b.z < 75) {
        const goal = Math.abs(p.y - p.team.targetGoalY);
        if (goal < PEN_D && Math.abs(p.x - PITCH_W / 2) < PEN_W / 2) this.header(p);
        else this.kick(p, ax * 320, ay * 320, 70);
      } else {
        this.startSlide(p);
        return;
      }
    }

    if (this.charging) {
      this.chargeT += dt;
      if (!owns && d > 34) {
        this.charging = false;
      } else if (inp.fireReleased || this.chargeT >= TUNING.chargeTime) {
        this.charging = false;
        if (this.chargeT < TUNING.tapTime) {
          const mate = bestPassTarget(this, p, [ax, ay]);
          this.passTo(p, mate, ax, ay, false, humanPassPoint(this, p, mate, [ax, ay]));
        } else {
          const power = clamp((this.chargeT - TUNING.tapTime) / (TUNING.chargeTime - TUNING.tapTime), 0.15, 1);
          const cross = this.canCross(p, ax, ay) ? openCross(this, p, power) : null;
          if (cross) this.passTo(p, cross.mate, 0, 0, true, cross.at);
          else if (!(power < LOB_POWER && this.canLob(p, ax, ay) && this.lob(p))) {
            const [sx, sy] = this.aimAssist(p, ax, ay);
            this.shoot(p, sx, sy, power, 0, 0.35);
            this.aftertouch = { p, dx: sx, dy: sy, t: 0 };
          }
        }
      }
    }
  }

  /** Sur l'aile, hors de la largeur de la surface : un appui long centre, sauf flèche vers l'arrière ou vers la touche. */
  private canCross(p: Player, ax: number, ay: number) {
    const off = p.x - PITCH_W / 2;
    const depth = Math.abs(p.y - p.team.targetGoalY);
    return Math.abs(off) > PEN_W / 2 && depth < CROSS_D && ay * p.team.forward > -0.5 && ax * Math.sign(off) < 0.9;
  }

  /** Gardien sorti de son but, et flèche vers le cadre : un tir dosé le lobe. */
  private canLob(p: Player, ax: number, ay: number) {
    const k = p.team.opponent.keeper;
    const gy = p.team.targetGoalY;
    const [nx, ny] = norm(PITCH_W / 2 - p.x, gy - p.y);
    const d = dist(p.x, p.y, PITCH_W / 2, gy) / M;
    return d > 9 && d < 34 && Math.abs(k.y - gy) > 6 * M && ax * nx + ay * ny > 0.6;
  }

  /**
   * Coup de pied arrêté du joueur : la flèche oriente, un appui bref joue court sur un coéquipier, un appui long
   * tire (penalty, coup franc à portée), centre (corner) ou allonge le jeu.
   */
  private humanSetPiece(r: Restart, dt: number) {
    const p = r.taker;
    const inp = this.input;
    p.vx = p.vy = 0;
    const [ax, ay] = inp.moving ? norm(inp.dx, inp.dy) : [r.ix, r.iy];
    p.face(ax, ay);
    if (inp.firePressed) {
      this.charging = true;
      this.chargeT = 0;
    }
    if (!this.charging) {
      // trop d'attente : le tireur joue tout seul
      if (this.stateT > 12) aiTakeRestart(this, r);
      return;
    }
    this.chargeT += dt;
    if (!inp.fireReleased && this.chargeT < TUNING.chargeTime) return;
    this.charging = false;
    const long = this.chargeT >= TUNING.tapTime;
    const power = clamp((this.chargeT - TUNING.tapTime) / (TUNING.chargeTime - TUNING.tapTime), 0.15, 1);
    const atGoal = ay * p.team.forward > -0.3;
    if (r.kind === 'penalty' || (long && atGoal && r.kind === 'freekick' && freeKickRange(r))) {
      this.setPieceShot(p, inp.dx, power, 0, 0.35);
      const [sx, sy] = norm(this.ball.vx, this.ball.vy);
      this.aftertouch = { p, dx: sx, dy: sy, t: 0 };
      return;
    }
    if (long && r.kind === 'corner') {
      const c = crossPoint(r, inp.dx);
      this.passTo(p, c.mate, 0, 0, true, c.at);
      return;
    }
    const mate = bestPassTarget(this, p, [ax, ay]);
    this.passTo(p, mate, ax, ay, long, long ? undefined : humanPassPoint(this, p, mate, [ax, ay]));
  }

  /** Frappe sur ballon arrêté : lateral de -1 (poteau gauche) à 1 (poteau droit). */
  setPieceShot(p: Player, lateral: number, power: number, spin = 0, errScale = 1) {
    const b = this.ball;
    const tx = PITCH_W / 2 + clamp(lateral * 1.5, -1, 1) * (GOAL_W / 2 - 20);
    const [nx, ny] = norm(tx - b.x, p.team.targetGoalY - b.y);
    this.shoot(p, nx, ny, power, spin, errScale);
  }

  /** Le receveur contrôlé va de lui-même au ballon tant que le joueur ne donne pas une nouvelle direction. */
  private receiving(p: Player) {
    const b = this.ball;
    if (p !== this.passTarget || b.dribbler || b.holder || b.lastTouch?.team !== p.team) {
      this.passDir = null;
      return false;
    }
    const inp = this.input;
    if (!inp.moving) {
      // flèche relâchée : le prochain appui sera une vraie consigne
      this.passDir = null;
      return true;
    }
    const [dx, dy] = norm(inp.dx, inp.dy);
    return !!this.passDir && dx * this.passDir[0] + dy * this.passDir[1] > 0.9;
  }

  /** Coéquipier que servirait une passe maintenant, pour l'indiquer à l'écran. */
  get aimedMate(): Player | null {
    const p = this.human;
    const dead = this.dead?.taker === p;
    if (!p || this.state !== 'play' || (this.ball.dribbler !== p && !dead) || this.dead?.kind === 'penalty') return null;
    const inp = this.input;
    const [ax, ay] = inp.moving ? norm(inp.dx, inp.dy) : [p.fx, p.fy];
    // appui long : le receveur du centre, ou personne si c'est un tir
    if (!dead && this.charging && this.chargeT > TUNING.tapTime) return this.canCross(p, ax, ay) ? openCross(this, p, this.chargePower).mate : null;
    return bestPassTarget(this, p, inp.moving ? norm(inp.dx, inp.dy) : [p.fx, p.fy]);
  }

  /** Tir vers le but adverse : la direction est ramenée vers le cadre si elle en est proche. */
  private aimAssist(p: Player, dx: number, dy: number): [number, number] {
    const t = p.team;
    const gx = PITCH_W / 2;
    const gy = t.targetGoalY;
    const [nx, ny] = norm(gx - p.x, gy - p.y);
    const along = dx * nx + dy * ny;
    if (along < 0.6 || dist(p.x, p.y, gx, gy) > 35 * M) return [dx, dy];
    // point visé sur la ligne de but, gardé à l'intérieur des poteaux
    const ty = gy - p.y;
    if (Math.abs(dy) < 0.05) return [dx, dy];
    const tHit = ty / dy;
    const hx = p.x + dx * tHit;
    const inside = clamp(hx, gx - GOAL_W / 2 + 14, gx + GOAL_W / 2 - 14);
    const k = 0.65;
    return norm(lerp(hx, inside, k) - p.x, gy - p.y);
  }

  /** minute de jeu affichée, de 1 à 90, puis jusqu'à 120 en prolongation */
  get minute() {
    return Math.min(this.extraTime ? 120 : 90, Math.floor((this.clock / TUNING.matchSeconds) * 90) + 1);
  }

  /** l'écran de fin est complet (séance de tirs au but déroulée) et attend le joueur */
  get endReady() {
    return this.state === 'end' && this.stateT > 1;
  }

  /** Consigne du coup de pied arrêté en cours pour le joueur, ou null. */
  get setPieceHelp(): string | null {
    const r = this.restart ?? this.dead;
    if (!r || !this.human || r.kind === 'kickoff' || r.kind === 'goalkick') return null;
    if (!r.team.human) return r.kind === 'penalty' ? 'Penalty contre toi · tiens ← ou → au moment de la frappe : ton gardien plonge de ce côté' : null;
    if (r.kind === 'penalty') return '←/→ : choisir le côté · Espace maintenu puis relâché : frapper';
    if (r.kind === 'corner') return 'Espace maintenu : centrer (←/→ : côté) · Espace bref + flèche : jouer court';
    if (r.kind === 'freekick' && freeKickRange(r)) return 'Espace maintenu : tirer (←/→ : côté) · Espace bref + flèche : passe';
    return 'Flèches : orienter · Espace bref : passe · Espace maintenu : ballon long';
  }

  get chargePower() {
    return this.charging ? clamp((this.chargeT - TUNING.tapTime) / (TUNING.chargeTime - TUNING.tapTime), 0, 1) : 0;
  }

  /** un lob est en l'air, vers le but */
  get lobbed() {
    return !!this.shotBy && this.shotHow === 'd’un lob' && this.ball.z > 0;
  }

  hasBall(p: Player) {
    return this.ball.dribbler === p;
  }

  /** Passe le contrôle au coéquipier le mieux placé pour aller chercher le ballon. */
  private updateSwitch() {
    if (this.dead || !this.human) return;
    // un coéquipier qui a le ballon passe aussitôt sous contrôle
    const c = this.ball.dribbler ?? this.ball.holder;
    if (c && c.team === this.teamA && c.role !== 'GK' && c !== this.human && !this.charging) {
      this.human = c;
      this.switchCooldown = 0.3;
      return;
    }
    if (this.charging || this.switchCooldown > 0 || this.human.state === 'slide') return;
    if (this.hasBall(this.human)) return;
    // passe en route : le contrôle reste sur le receveur
    if (this.passTarget && this.passTarget === this.human) return;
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

  /** deflect : ballon seulement dévié (parade), les hors-jeu en cours restent signalés */
  kick(p: Player, vx: number, vy: number, vz: number, spin = 0, deflect = false) {
    if (this.callOffside(p)) return;
    if (!deflect) {
      this.flagOffside(p);
      this.shotBy = null;
    }
    const penalty = this.dead?.kind === 'penalty';
    const b = this.ball;
    b.holder = null;
    b.dribbler = null;
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.spin = spin;
    if (vz > 0) b.z = Math.max(b.z, 1);
    this.touch(p);
    p.touchCooldown = 0.3;
    this.trail = [];
    if (penalty) this.penaltyDive(p.team.opponent.keeper);
  }

  /** at : point visé, pour une passe dans l'espace plutôt que dans les pieds ; tense : centre à ras de terre appuyé */
  passTo(p: Player, target: Player | null, dx: number, dy: number, lofted = false, at?: [number, number], tense = false) {
    const b = this.ball;
    this.onEvent?.('pass', p.team, lofted ? 'levée' : '');
    this.passTarget = target;
    if (target && b.dribbler === p && !at && !lofted) startOneTwo(this, p, target);
    // sur une passe de l'humain, le contrôle passe au receveur
    if (target && p.team.human && target.role !== 'GK') {
      this.human = target;
      this.switchCooldown = 0.6;
      this.passDir = this.input.moving ? norm(this.input.dx, this.input.dy) : null;
    }
    let tx = b.x + dx * 16 * M;
    let ty = b.y + dy * 16 * M;
    if (at) [tx, ty] = at;
    else if (target) [tx, ty] = leadPoint(b.x, b.y, target);
    const d = dist(b.x, b.y, tx, ty);
    // une touche se joue à la main
    const byFoot = this.dead?.kind !== 'throw';
    // précision selon la passe : jusqu'à ±6° pour un piètre passeur
    const err = (1 - p.stat('pas')) * 0.1 * (Math.random() - 0.5);
    const [nx, ny] = rotate(norm(tx - b.x, ty - b.y), err);
    if (lofted || d > LOFT_D) {
      const sp = clamp(d * 0.95, 300, 640);
      const flight = d / sp;
      if (byFoot) p.strike(nx, ny, sp);
      this.kick(p, nx * sp, ny * sp, (TUNING.gravity * flight) / 2);
      if (byFoot) this.blockCross(p, nx, ny);
    } else {
      // dans le dernier tiers, les passes sont plus appuyées pour prendre la défense de vitesse
      const third = !at && Math.abs(p.y - p.team.targetGoalY) < 0.34 * PITCH_H;
      const sp = tense ? 620 : groundPassSpeed(d) * (third ? 1.12 : 1);
      if (byFoot) p.strike(nx, ny, sp);
      this.kick(p, nx * sp, ny * sp, 0);
    }
  }

  /** Gêne au moment de frapper, de 0 (seul) à 1 : adversaires au contact, moins quand ils sont dans son dos. */
  private heat(p: Player) {
    const [gx, gy] = norm(PITCH_W / 2 - p.x, p.team.targetGoalY - p.y);
    let h = 0;
    for (const q of p.team.opponent.players) {
      if (q.role === 'GK' || q.state === 'down' || q.beatT > 0) continue;
      const d = dist(p.x, p.y, q.x, q.y);
      const front = ((q.x - p.x) * gx + (q.y - p.y) * gy) / Math.max(d, 1);
      h += clamp((2.8 * M - d) / (1.6 * M), 0, 1) * (0.8 + 0.2 * front);
    }
    return Math.min(1, h);
  }

  /** Tir : puissance selon la frappe de loin, précision selon la finition. errScale < 1 pour l'humain. */
  shoot(p: Player, dx: number, dy: number, power: number, spin = 0, errScale = 1, manner = '') {
    const how = manner ? manner : this.dead?.kind === 'penalty' ? 'sur penalty' : this.dead?.kind === 'freekick' ? 'sur coup franc direct' : this.loose > 0 ? 'en suivant bien' : '';
    const sp = lerp(TUNING.shotMin, TUNING.shotMax, power) * (0.9 + 0.15 * p.stat('lon'));
    // seul, on s'applique ; bousculé, on dévisse, un peu moins quand on a du sang-froid
    // (le joueur au clavier, qui vise lui-même, est moins pénalisé)
    errScale *= p.team.level.aim;
    if (!this.dead) errScale *= CALM_SHOT + RUSHED_SHOT * (p === this.human ? 0.4 : 1) * this.heat(p) * (1.4 - 0.6 * p.stat('dec'));
    // la plupart des frappes sont proches du point visé, quelques-unes s'en écartent nettement
    const err = (0.045 + 0.21 * (1 - p.stat('fin'))) * (Math.random() + Math.random() - 1) * errScale * (0.6 + 0.6 * power);
    const [sx, sy] = rotate([dx, dy], err);
    // de près, on ne lève pas autant : la hauteur au passage de la ligne reste sous la barre, à la maladresse près
    const time = Math.abs((p.team.targetGoalY - this.ball.y) / (sy * sp || 1));
    const height = BAR_Z * (0.4 + 0.35 * Math.random() + 0.7 * (1.6 - p.stat('fin')) * errScale * Math.random() ** 3);
    // un coup franc doit passer par-dessus le mur
    const lift = this.dead?.kind === 'freekick' ? Infinity : 60 + power * TUNING.shotLift;
    const under = (height - this.ball.z + 0.5 * TUNING.gravity * time * time) / Math.max(time, 0.05);
    p.strike(sx, sy, sp);
    this.kick(p, sx * sp, sy * sp, Math.min(lift, under), spin);
    this.shotOff(p, how);
  }

  /** Le ballon part au but, sauf si le hors-jeu vient d'être sifflé. */
  private shotOff(p: Player, how: string) {
    if (this.state !== 'play') return;
    this.onEvent?.('shot', p.team, how);
    this.trailOn = true;
    this.shotBy = p;
    this.shotHow = how;
    this.sinceShot = 0;
    this.masked = how === 'sur coup franc direct';
  }

  /** Frappe enroulée : le ballon part au large du poteau opposé et revient vers le cadre. */
  curl(p: Player, errScale = 1) {
    const b = this.ball;
    const gy = p.team.targetGoalY;
    const far = Math.sign(PITCH_W / 2 - p.x) || 1;
    const tx = PITCH_W / 2 + far * (GOAL_W / 2 - 17);
    const power = rand(0.4, 0.65);
    // l'effet ramène le ballon de bend pixels pendant son vol
    const bend = rand(24, 38);
    const time = dist(b.x, b.y, tx, gy) / (lerp(TUNING.shotMin, TUNING.shotMax, power) * (0.9 + 0.15 * p.stat('lon')));
    const spin = clamp((2 * bend) / (TUNING.curve * time * time), 0, 0.9);
    const [nx, ny] = norm(tx + far * bend - b.x, gy - b.y);
    // effet positif : vers la droite de la trajectoire
    this.shoot(p, nx, ny, power, spin * far * Math.sign(ny), errScale, 'd’une frappe enroulée');
  }

  /** Lob par-dessus un gardien avancé. Rend faux si la trajectoire est impossible d'ici. */
  lob(p: Player) {
    const b = this.ball;
    const k = p.team.opponent.keeper;
    const gy = p.team.targetGoalY;
    const tx = PITCH_W / 2 + (Math.sign(PITCH_W / 2 - k.x) || 1) * GOAL_W * 0.18;
    const d = dist(b.x, b.y, tx, gy);
    // part du trajet faite quand le ballon passe au-dessus du gardien, et hauteur à la ligne
    const r = dist(b.x, b.y, k.x, k.y) / d;
    const h = BAR_Z * 0.45;
    if (r < 0.2 || r > 0.8) return false;
    const t = Math.sqrt((68 - h * r) / (0.5 * TUNING.gravity * r * (1 - r)));
    if (t > 1.6) return false;
    const miss = (1.25 - 0.6 * p.stat('tec')) * p.team.level.aim;
    const [nx, ny] = rotate(norm(tx - b.x, gy - b.y), rand(-0.09, 0.09) * miss);
    const sp = ((d / t) * (1 + 0.06 * t)) * (1 + rand(-0.09, 0.09) * miss);
    p.strike(nx, ny, sp);
    this.kick(p, nx * sp, ny * sp, (h / t + 0.5 * TUNING.gravity * t) * (1 + rand(-0.05, 0.07) * miss));
    this.shotOff(p, 'd’un lob');
    return true;
  }

  // ————— crochets —————

  /**
   * Crochet devant un défenseur, de son côté gauche (-1) ou droit (1). Réussi, le défenseur est pris à contre-pied ;
   * en retard, il accroche parfois le porteur. Rend vrai si le porteur est passé.
   */
  feint(p: Player, q: Player, side: number) {
    p.feintT = rand(1.3, 2.4);
    p.trickT = 0;
    p.trickSide = side;
    const odds = clamp(0.5 + 0.9 * (p.stat('dri') - q.stat('tck')) + 0.25 * (p.stat('agi') - q.stat('agi')), 0.2, 0.85);
    if (Math.random() > odds) {
      // le défenseur ne mord pas : il peut tenter sa chance tout de suite
      q.stealT = 0;
      return false;
    }
    p.burstT = 0.65;
    q.beatT = rand(0.45, 0.75);
    q.stealT = 0.9;
    q.vx *= 0.2;
    q.vy *= 0.2;
    if (Math.random() < TRIP * (1.4 - 0.8 * q.stat('tck'))) {
      p.setState('down');
      this.loseBall(p);
      this.foul(q, p, BOOK_TRIP);
    }
    return true;
  }

  /** Le joueur change nettement de direction devant un défenseur : c'est un crochet. */
  private humanFeint(p: Player, dx: number, dy: number) {
    if (p.feintT > 0 || p.speed < 45) return;
    const cos = dx * p.fx + dy * p.fy;
    if (cos > 0.8 || cos < -0.5) return;
    for (const q of p.team.opponent.players) {
      const d = dist(p.x, p.y, q.x, q.y);
      if (q.role === 'GK' || q.state !== 'run' || d > 2.8 * M || (q.x - p.x) * p.fx + (q.y - p.y) * p.fy < 0.3 * d) continue;
      this.feint(p, q, Math.sign(p.fx * dy - p.fy * dx) || 1);
      return;
    }
  }

  /** Penalty : le gardien choisit son côté à la frappe. Celui du joueur suit la flèche tenue à cet instant. */
  private penaltyDive(k: Player) {
    const b = this.ball;
    const hx = b.x + (b.vx * (k.y - b.y)) / (b.vy || 1) - PITCH_W / 2;
    const side = Math.abs(hx) < 14 ? 0 : Math.sign(hx);
    let dir = k.team.human ? Math.sign(this.input.dx) : 0;
    if (!dir) {
      if (Math.random() < 0.12 + 0.1 * k.stat('ref')) dir = side;
      else dir = side === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.random() < 0.25 ? 0 : -side;
    }
    if (!dir) return;
    k.setState('dive');
    k.face(dir, k.team.forward * 0.6);
    k.vx = dir * (150 + 80 * Math.random());
    k.vy = 0;
  }

  startSlide(p: Player) {
    p.setState('slide');
    p.slideWon = false;
    p.vx = p.fx * TUNING.tackleSpeed;
    p.vy = p.fy * TUNING.tackleSpeed;
  }

  /** Le ballon part : on relève les coéquipiers en position de hors-jeu à cet instant. */
  private flagOffside(p: Player) {
    this.flagged = [];
    if (this.state !== 'play') return;
    const r = this.exempt;
    this.exempt = null;
    if (r && p === r.taker && dist(p.x, p.y, r.x, r.y) < 3 * M) return;
    this.flagLineY = offsideLineY(this, p.team);
    for (const q of p.team.players) {
      if (q !== p && isOffside(this, q)) this.flagged.push({ p: q, x: q.x, y: q.y });
    }
  }

  /** Ce joueur était-il hors-jeu au départ du ballon ? */
  isFlagged(p: Player) {
    return this.flagged.some((f) => f.p === p);
  }

  /** Un joueur signalé touche le ballon : coup franc pour l'adversaire. */
  private callOffside(p: Player) {
    const f = this.state === 'play' ? this.flagged.find((o) => o.p === p) : undefined;
    if (!f) return false;
    const call = { x: f.x, y: f.y, lineY: this.flagLineY };
    this.startRestart('offside', p.team.opponent, clamp(p.x, 20, PITCH_W - 20), clamp(p.y, BOX_D, PITCH_H - BOX_D));
    this.offsideCall = call;
    return true;
  }

  private touch(p: Player) {
    const b = this.ball;
    b.lastTouch = p;
    b.touchAge = 0;
    this.touchId++;
    this.dead = null;
    this.control = p.team;
    if (this.passTarget && this.passTarget.team !== p.team) this.passTarget = null;
    if (this.aftertouch && this.aftertouch.p !== p) this.aftertouch = null;
  }

  /** Le ballon n'est à personne : ceux qui ont suivi le tir réagissent aussitôt, les défenseurs un rien plus tard. */
  private secondBall(attackers?: Team) {
    this.loose = 2.2;
    for (const t of [this.teamA, this.teamB]) t.planTimer = !attackers || t === attackers ? 0 : rand(0.1, 0.35);
  }

  private resolveTouches() {
    const b = this.ball;
    if (b.holder || this.dead) return;

    // tacles glissés : le ballon part, l'adversaire touché tombe ; sans le ballon, il y a faute
    for (const p of this.all) {
      if (p.state !== 'slide' || p.stateT > 0.42) continue;
      if (dist(p.x, p.y, b.x, b.y) < 20 && b.z < 16 && p.touchCooldown <= 0 && b.dribbler?.team !== p.team) {
        const sp = 230 + Math.random() * 90;
        const loser = b.dribbler;
        p.slideWon = true;
        this.kick(p, p.fx * sp + (Math.random() - 0.5) * 80, p.fy * sp + (Math.random() - 0.5) * 80, 40);
        if (this.state !== 'play') return;
        if (loser) loser.touchCooldown = 0.5;
        this.trailOn = false;
      }
      for (const q of p.team.opponent.players) {
        if (q.state === 'run' && q.role !== 'GK' && dist(p.x, p.y, q.x, q.y) < 20) {
          q.setState('down');
          q.vx = p.vx * 0.4;
          q.vy = p.vy * 0.4;
          if (b.dribbler === q) this.loseBall(q);
          if (q === this.human) this.charging = false;
          if (!p.slideWon && this.foul(p, q, BOOK_SLIDE)) return;
        }
      }
    }
    if (b.dribbler && b.dribbler.state !== 'run') this.loseBall(b.dribbler);

    // gardiens : arrêt ou parade dans leur surface
    for (const k of [this.teamA.keeper, this.teamB.keeper]) {
      if ((k.state !== 'run' && k.state !== 'dive') || k.touchCooldown > 0 || b.dribbler?.team === k.team) continue;
      // une passe entre ses défenseurs n'est pas pour lui
      if (this.passTarget?.team === k.team && this.passTarget !== k && b.lastTouch?.team === k.team) continue;
      const reach = k.state === 'dive' ? 17 + 5 * k.stat('ref') : 14 + 6 * k.stat('one');
      const depth = Math.abs(b.y - k.team.ownGoalY);
      if (depth > PEN_D || Math.abs(b.x - PITCH_W / 2) > PEN_W / 2) continue;
      if (dist(k.x, k.y - (k.state === 'dive' ? 10 : 0), b.x, b.y) < reach && b.z < BAR_Z + 8) {
        if (b.dribbler) this.loseBall(b.dribbler);
        // un tir appuyé est parfois repoussé plutôt que capté, moins souvent par un gardien sûr
        const stretched = k.state === 'dive';
        if (b.speed > 480 && Math.random() < (stretched ? 1.25 : 0.88) - 0.5 * k.stat('han')) {
          const off = b.x - PITCH_W / 2;
          if (stretched && b.z > BAR_Z * 0.55 && Math.random() < 0.6) {
            // claquette par-dessus la barre
            b.z = Math.max(b.z, BAR_Z + 9);
            this.kick(k, b.vx * 0.3, -k.team.forward * 210, 90, 0, true);
          } else if (stretched && Math.random() < 0.78) {
            // du bout des gants, il détourne le ballon à côté de son but
            const out = Math.sign(k.vx || off) || 1;
            const away = Math.max(20, GOAL_W / 2 + 22 - off * out);
            const vx = 260 + 140 * Math.random();
            this.kick(k, out * vx, (-k.team.forward * 0.75 * depth * vx) / away, 60, 0, true);
          } else {
            // repoussé devant lui, entre les six mètres et l'entrée de la surface : à qui sera le plus prompt
            const sp = rand(230, 340);
            this.kick(k, ...this.towards(clamp(b.x + rand(-9, 9) * M, PITCH_W / 2 - 13 * M, PITCH_W / 2 + 13 * M), k.team.ownGoalY + k.team.forward * rand(8, 16) * M, sp), rand(70, 130), 0, true);
          }
          k.touchCooldown = 0.5;
          this.trailOn = false;
          this.secondBall(k.team.opponent);
        } else {
          b.holder = k;
          this.flagged = [];
          this.shotBy = null;
          this.loose = 0;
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

    if (b.dribbler) {
      this.contestBall();
      return;
    }

    if (b.z > 14 && b.vz < 0 && this.headBall()) return;
    if (!this.trailOn && b.z > 8 && b.z < 28 && this.divingHeader()) return;

    // un tir peut être contré par le corps d'un défenseur
    if (this.trailOn && b.z < 36 && b.speed > 300 && this.blockShot()) return;
    if (!this.trailOn && b.z < 34 && (this.firstTimeShot() || this.cutOut())) return;

    // ballon libre : le joueur le plus proche le contrôle s'il n'arrive pas trop vite
    if (b.z > 14) return;
    let best: Player | null = null;
    let bd = Infinity;
    for (const p of this.all) {
      if (p.state !== 'run' || p.touchCooldown > 0) continue;
      const d = dist(p.x, p.y, b.x, b.y);
      // un bon défenseur coupe les passes adverses de plus loin
      const reach = b.lastTouch && b.lastTouch.team !== p.team ? 11.5 + 9 * p.stat('tck') : 13 + 5 * p.stat('fir');
      if (d < reach && d < bd) {
        bd = d;
        best = p;
      }
    }
    if (!best) return;
    const p = best;
    const rel = Math.hypot(b.vx - p.vx, b.vy - p.vy);
    const control = TUNING.controlSpeed * (0.8 + 0.45 * p.stat('fir') + 0.15 * p.stat('tec'));
    if (rel < control || (p === this.human && this.charging)) {
      this.takeBall(p);
    } else {
      // trop vite : le ballon rebondit sur le joueur et repart amorti
      if (this.callOffside(p)) return;
      if (this.control === p.team) this.flagOffside(p);
      const [nx, ny] = norm(b.x - p.x, b.y - p.y);
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= 1.5 * vn * nx;
        b.vy -= 1.5 * vn * ny;
      }
      b.vx = b.vx * 0.45 + p.vx * 0.5;
      b.vy = b.vy * 0.45 + p.vy * 0.5;
      b.vz = Math.max(b.vz, 40);
      b.spin = 0;
      p.touchCooldown = 0.25;
      this.trailOn = false;
      this.touch(p);
    }
  }

  /** Défenseur sur la trajectoire d'un tir : le ballon est dévié, le plus souvent vers la ligne de but. */
  private blockShot() {
    const b = this.ball;
    const by = b.lastTouch;
    if (!by) return false;
    for (const q of by.team.opponent.players) {
      if (q.role === 'GK' || q.state === 'down' || q.touchCooldown > 0 || q.triedOn === this.touchId || dist(q.x, q.y, b.x, b.y) > BLOCK_R) continue;
      // il se jette une fois : presque sûr s'il est sur la trajectoire, plus rare s'il doit tendre la jambe
      q.triedOn = this.touchId;
      const off = Math.abs((q.x - b.x) * b.vy - (q.y - b.y) * b.vx) / b.speed;
      if (Math.random() > (off < 9 ? 0.85 : 0.22 + 0.5 * q.stat('tck'))) continue;
      const side = Math.random() < 0.5 ? -1 : 1;
      const turn = side * (Math.random() < 0.75 ? 0.3 + 0.6 * Math.random() : 1.8 + Math.random());
      const [vx, vy] = rotate([b.vx, b.vy], turn);
      const keep = 0.55 + 0.35 * Math.random();
      this.kick(q, vx * keep, vy * keep, 60 + 110 * Math.random(), 0, true);
      this.trailOn = false;
      this.secondBall(by.team);
      return true;
    }
    return false;
  }

  /** Reprise sans contrôle devant le but : ballon qui traîne, centre tendu, volée. */
  private firstTimeShot() {
    const b = this.ball;
    for (const p of this.all) {
      if (!p.outfield || p.state !== 'run' || p === this.human || p.touchCooldown > 0 || p.triedOn === this.touchId) continue;
      if (dist(p.x, p.y, b.x, b.y) > 17 || (p === b.lastTouch && b.touchAge < 0.4)) continue;
      const gy = p.team.targetGoalY;
      const d = dist(p.x, p.y, PITCH_W / 2, gy) / M;
      if (d > 22 || Math.abs(p.y - gy) / M < 0.42 * d) continue;
      p.triedOn = this.touchId;
      const volley = b.z > 10;
      const room = Math.min(...p.team.opponent.players.map((q) => (q.role === 'GK' ? Infinity : dist(q.x, q.y, p.x, p.y)))) / M;
      const hurried = volley || this.loose > 0 || room < 2.4 || b.speed > 320;
      if (d < 14 ? !hurried : !(volley || this.loose > 0) || Math.random() > 0.1 + 0.4 * p.stat('lon')) continue;
      const k = p.team.opponent.keeper;
      const side = Math.sign(PITCH_W / 2 - k.x) || 1;
      const [nx, ny] = norm(PITCH_W / 2 + side * (GOAL_W / 2 - 22) - b.x, gy - b.y);
      this.shoot(p, nx, ny, d < 8 ? rand(0.1, 0.45) : rand(0.35, 0.75), 0, 1.2 + (volley ? 0.5 : 0));
      if (volley) this.shotHow = 'd’une volée';
      return true;
    }
    return false;
  }

  /** Centre contré : le défenseur tout proche, sur la trajectoire, le dévie derrière sa ligne de but. */
  private blockCross(p: Player, nx: number, ny: number) {
    const gy = p.team.targetGoalY;
    if (this.state !== 'play' || Math.abs(p.y - gy) > 24 * M || Math.abs(p.x - PITCH_W / 2) < 0.18 * PITCH_W) return;
    for (const q of p.team.opponent.players) {
      const d = dist(q.x, q.y, p.x, p.y);
      if (q.role === 'GK' || q.state !== 'run' || q === this.human || d > 3 * M || (q.x - p.x) * nx + (q.y - p.y) * ny < 0.3 * d) continue;
      if (Math.random() > 0.3 + 0.5 * q.stat('tck')) return;
      const out = Math.sign(p.x - PITCH_W / 2) || 1;
      this.kick(q, ...this.towards(p.x + out * rand(-3, 3) * M, gy + p.team.forward * 3 * M, rand(300, 380)), rand(40, 110), 0, true);
      return;
    }
  }

  /** Tête plongeante : un centre bas passe juste devant l'attaquant, qui se jette. */
  private divingHeader() {
    const b = this.ball;
    const by = b.lastTouch;
    if (!by || b.speed < 180) return false;
    for (const p of by.team.players) {
      if (p === by || !p.outfield || p === this.human || p.state !== 'run' || p.touchCooldown > 0 || p.triedOn === this.touchId) continue;
      const gy = p.team.targetGoalY;
      const d = dist(p.x, p.y, b.x, b.y);
      if (d < 14 || d > 38 || dist(p.x, p.y, PITCH_W / 2, gy) > 12 * M || Math.abs(p.y - gy) < 2 * M) continue;
      // le ballon doit être devant lui, vers le but
      if ((b.y - p.y) * p.team.forward < 0.1 * d) continue;
      p.triedOn = this.touchId;
      if (Math.random() > 0.35 + 0.5 * p.stat('agi')) continue;
      const [nx, ny] = norm(b.x - p.x, b.y - p.y);
      this.header(p, 'd’une tête plongeante');
      if (this.state !== 'play') return true;
      p.setState('plunge');
      p.vx = nx * 190;
      p.vy = ny * 190;
      return true;
    }
    return false;
  }

  /** Un défenseur coupe un centre tendu devant son but : il dégage, concède le corner, ou trompe son gardien. */
  private cutOut() {
    const b = this.ball;
    const by = b.lastTouch;
    if (!by || b.speed < 290) return false;
    for (const q of by.team.opponent.players) {
      if (q.role === 'GK' || q.state !== 'run' || q === this.human || q.touchCooldown > 0 || q.triedOn === this.touchId) continue;
      const gy = q.team.ownGoalY;
      const line = Math.abs(q.y - gy);
      if (line > 11 * M || Math.abs(q.x - PITCH_W / 2) > 11 * M || dist(q.x, q.y, b.x, b.y) > 17) continue;
      q.triedOn = this.touchId;
      const roll = Math.random();
      if (roll < OWN_GOAL) this.kick(q, ...this.towards(PITCH_W / 2 + rand(-0.6, 0.6) * GOAL_W, gy, 340), rand(0, 60));
      else if (roll < 0.45) this.kick(q, ...this.towards(PITCH_W / 2 + (Math.sign(b.vx) || 1) * rand(0.75, 1.8) * GOAL_W, gy, 330), rand(20, 110));
      else if (roll < 0.8) this.kick(q, rand(-1, 1) * 260, q.team.forward * rand(150, 330), rand(40, 140));
      else continue;
      this.secondBall();
      return true;
    }
    return false;
  }

  /** Vitesse qui envoie le ballon vers un point. */
  private towards(x: number, y: number, speed: number): [number, number] {
    const [nx, ny] = norm(x - this.ball.x, y - this.ball.y);
    return [nx * speed, ny * speed];
  }

  /** Faute de p sur q. Rend vrai si le jeu s'arrête : coup franc, ou penalty dans la surface. */
  private foul(p: Player, q: Player, book: number) {
    this.onEvent?.('foul', p.team, '');
    const b = this.ball;
    const inBox = Math.abs(q.y - p.team.ownGoalY) < PEN_D && Math.abs(q.x - PITCH_W / 2) < PEN_W / 2;
    const c = b.dribbler ?? b.holder;
    if (c && c !== q && c.team === q.team && !inBox) {
      this.say('Avantage', 0.9);
      return false;
    }
    if (inBox) this.startRestart('penalty', q.team, PITCH_W / 2, p.team.ownGoalY + p.team.forward * SPOT_D);
    else this.startRestart('freekick', q.team, clamp(q.x, 20, PITCH_W - 20), clamp(q.y, BOX_D, PITCH_H - BOX_D));
    this.punish(p, q, book, inBox);
    return true;
  }

  /** Carton éventuel : jaune selon le geste, rouge pour qui prive l'adversaire d'une occasion nette hors de la surface. */
  private punish(p: Player, q: Player, book: number, inBox: boolean) {
    const gy = p.team.ownGoalY;
    const last = dist(q.x, q.y, PITCH_W / 2, gy) < 38 * M && !p.team.players.some((o) => o !== p && o.role !== 'GK' && Math.abs(o.y - gy) < Math.abs(q.y - gy) + M);
    const straight = last && !inBox && Math.random() < 0.4;
    if (!straight && !last && Math.random() > book) return;
    p.yellow++;
    p.cardRed = straight || p.yellow > 1;
    p.cardT = 2.6;
    const name = p.info.name;
    this.onEvent?.('card', p.team, p.cardRed ? 'rouge' : 'jaune');
    if (!p.cardRed) return this.say(`Carton jaune : ${name}`, 1.8);
    this.say(straight ? `Carton rouge : ${name}` : `Deuxième jaune : ${name}`, 2.6);
    // une équipe ne descend pas sous huit joueurs
    if (p.team.players.length > 8) this.leaving = p;
  }

  /** L'expulsé quitte le terrain ; un milieu ou un attaquant prend sa place s'il était défenseur. */
  private sendOff(p: Player) {
    const t = p.team;
    t.players = t.players.filter((q) => q !== p);
    this.all = this.all.filter((q) => q !== p);
    t.reds++;
    this.sentOff.push({ team: t, name: p.info.name, minute: this.minute });
    t.chaser = t.cover = t.raider = null;
    for (const q of this.all) if (q.mark === p) q.mark = null;
    if (t.star === p) t.star = null;
    if (p.role === 'DEF') {
      const spare = t.players.filter((q) => q.role === 'MID' || (q.role === 'FWD' && !q.base.tip));
      const fill = spare.sort((a, b) => b.stat('tck') - a.stat('tck'))[0];
      if (fill) [fill.role, fill.base] = [p.role, p.base];
    }
    if (this.human === p) this.human = t.players.find((q) => q.role !== 'GK' && q !== this.restart?.taker) ?? this.human;
  }

  /**
   * Remplacement à l'arrêt de jeu, un seul à la fois : l'équipe qui y gagne le plus fait entrer un joueur frais à la
   * place d'un joueur fatigué, au même poste ou à un poste voisin.
   */
  private substitute(taker: Player | null) {
    if (this.clock < SUB_FROM * TUNING.matchSeconds) return;
    let best: { p: Player; info: PlayerInfo; gain: number } | null = null;
    for (const t of [this.teamA, this.teamB]) {
      if (t.subs >= MAX_SUBS) continue;
      for (const p of t.players) {
        if (p.role === 'GK' || p === taker || p === this.leaving || p.state === 'down') continue;
        const worn = p.info.ca * (0.72 + 0.28 * clamp(p.energy / 0.6, 0, 1)) - (p.yellow && p.role === 'DEF' ? 8 : 0);
        for (const info of t.bench) {
          const gain = info.ca * postFit(info.pos, p.base) - worn;
          if (gain > 0 && (!best || gain > best.gain)) best = { p, info, gain };
        }
      }
    }
    if (!best) return;
    const { p, info } = best;
    const t = p.team;
    const q = new Player(t, p.index, p.role, lookOf(info.name), p.base, info);
    Object.assign(q, { x: p.x, y: p.y, fx: p.fx, fy: p.fy, freshT: 2.6 });
    t.players = t.players.map((o) => (o === p ? q : o));
    this.all = this.all.map((o) => (o === p ? q : o));
    t.bench = t.bench.filter((o) => o !== info);
    t.subs++;
    t.chaser = t.cover = t.raider = null;
    for (const o of this.all) if (o.mark === p) o.mark = null;
    if (this.human === p) this.human = q;
    this.chooseStar(t);
    this.changes.push({ team: t, on: info.name, off: p.info.name, minute: this.minute });
    this.say(`${t.short} : ${info.name} remplace ${p.info.name}`, 2.2);
  }

  /** Jeu de tête dans les surfaces : l'attaquant place sa tête, le défenseur dégage. */
  private headBall() {
    const b = this.ball;
    if (b.z < 20 || b.z > 50 || b.touchAge < 0.3) return false;
    let who: Player | null = null;
    let best = -Infinity;
    for (const p of this.all) {
      if (!p.outfield || p.state !== 'run' || p.touchCooldown > 0 || p === b.lastTouch) continue;
      const d = dist(p.x, p.y, b.x, b.y);
      if (d > 22) continue;
      const inBox = (goalY: number) => Math.abs(p.y - goalY) < PEN_D && Math.abs(p.x - PITCH_W / 2) < PEN_W / 2;
      const attacks = inBox(p.team.targetGoalY);
      // au duel : placement, taille, puissance, et un peu de réussite
      // l'attaquant lancé saute mieux qu'un défenseur qui recule
      const s = -d / 22 + (p.info.h - 180) / 20 + 0.6 * p.stat('str') + Math.random() * 1.3 + (attacks ? AERIAL : 0);
      if (s > best) {
        best = s;
        who = p;
      }
    }
    if (!who) return false;
    const own = Math.abs(who.y - who.team.ownGoalY);
    const wide = Math.abs(who.x - PITCH_W / 2) > PEN_W / 2;
    if (wide || (own > PEN_D && Math.abs(who.y - who.team.targetGoalY) > PEN_D)) return this.midfieldHeader(who);
    if (Math.abs(who.y - who.team.targetGoalY) < PEN_D) {
      if (!this.flickOn(who)) this.header(who);
    } else if (own < 10 * M && Math.abs(who.x - PITCH_W / 2) < 9 * M && Math.random() < 0.35 * OWN_GOAL * clamp(b.speed / 330, 0.4, 1.5)) {
      // tête mal ajustée : le ballon file vers son propre but
      this.kick(who, ...this.towards(PITCH_W / 2 + rand(-0.55, 0.55) * GOAL_W, who.team.ownGoalY, 330), rand(-60, 30));
    } else {
      const side = Math.sign(who.x - PITCH_W / 2) || 1;
      // tout près de sa ligne, il concède parfois le corner plutôt que de remettre dans l'axe
      const behind = Math.abs(who.y - who.team.ownGoalY) < 9 * M && Math.abs(who.x - PITCH_W / 2) > GOAL_W / 2 && Math.random() < 0.5;
      const [nx, ny] = norm(side * 0.7 + (Math.random() - 0.5), who.team.forward * (behind ? -1.2 : 1));
      this.kick(who, nx * 330, ny * 330, 150);
    }
    return true;
  }

  /** Ballon long disputé loin des buts : le vainqueur du duel remise de la tête vers un partenaire. Seul, il laisse tomber le ballon. */
  private midfieldHeader(p: Player) {
    const b = this.ball;
    if (p === this.human || !p.team.opponent.players.some((q) => q.state === 'run' && dist(q.x, q.y, b.x, b.y) < 30)) return false;
    let mate: Player | null = null;
    let best = -Infinity;
    for (const q of p.team.players) {
      const d = dist(q.x, q.y, p.x, p.y) / M;
      if (q === p || q.role === 'GK' || d < 4 || d > 18) continue;
      const s = ((q.y - p.y) * p.team.forward) / (12 * M) - d / 14 + rand(0, 0.8);
      if (s > best) [best, mate] = [s, q];
    }
    const to = mate ? this.towards(mate.x + rand(-2.5, 2.5) * M, mate.y + rand(-2.5, 2.5) * M, 250) : ([rand(-90, 90), p.team.forward * 230] as [number, number]);
    this.kick(p, to[0], to[1], 60);
    if (this.state !== 'play') return true;
    this.secondBall();
    return true;
  }

  /** Premier poteau : plutôt que de tenter une tête sans angle, il prolonge vers un partenaire au second. */
  private flickOn(p: Player) {
    const b = this.ball;
    const gy = p.team.targetGoalY;
    const off = p.x - PITCH_W / 2;
    if (Math.abs(off) < 3 * M || Math.abs(p.y - gy) > 9 * M || Math.random() < 0.45) return false;
    const mate = p.team.players.find(
      (q) => q !== p && q.role !== 'GK' && q.state === 'run' && (q.x - PITCH_W / 2) * off < 0 && Math.abs(q.x - PITCH_W / 2) < 9 * M && Math.abs(q.y - gy) < 11 * M,
    );
    if (!mate) return false;
    this.passTarget = mate;
    const d = dist(b.x, b.y, mate.x, mate.y);
    this.kick(p, ...this.towards(mate.x + rand(-1, 1) * M, mate.y + rand(-1, 1) * M, clamp(d * 1.5, 220, 400)), 110);
    return true;
  }

  /** Tête au but, vers le côté que le gardien laisse ouvert. */
  private header(p: Player, how = 'de la tête') {
    const t = p.team;
    const cx = PITCH_W / 2;
    const side = Math.sign(cx - t.opponent.keeper.x) || 1;
    // dans la mêlée, il ajuste moins bien
    const crowd = p.team.opponent.players.filter((q) => q.role !== 'GK' && dist(q.x, q.y, p.x, p.y) < 1.8 * M).length;
    const spread = (1.15 - 0.6 * p.stat('fin')) * HEAD_SPREAD * (1 + 0.2 * Math.min(crowd, 3)) * clamp((dist(p.x, p.y, cx, t.targetGoalY) / (9 * M)) ** 1.5, 0.7, 3.5);
    const tx = cx + side * (GOAL_W / 2 - 18) + (Math.random() - 0.5) * 2 * spread;
    const [nx, ny] = norm(tx - this.ball.x, t.targetGoalY - this.ball.y);
    p.face(nx, ny);
    // de loin, une tête manque de puissance
    const sp = lerp(470, 330, clamp((dist(p.x, p.y, cx, t.targetGoalY) / M - 9) / 8, 0, 1));
    this.kick(p, nx * sp, ny * sp, Math.random() * (70 + 25 * Math.min(crowd, 3)) - 20);
    this.shotOff(p, how);
  }

  private takeBall(p: Player) {
    if (this.callOffside(p)) return;
    this.flagged = [];
    this.shotBy = null;
    if (this.exempt && p !== this.exempt.taker) this.exempt = null;
    this.followMove(p);
    const b = this.ball;
    this.passTarget = null;
    p.gotFrom = b.lastTouch?.team === p.team && b.lastTouch !== p ? b.lastTouch : null;
    if (p.gotFrom) this.onEvent?.('received', p.team, '');
    p.ownT = 0;
    p.cutIn = p.role !== 'FWD' && Math.abs(p.base.x - 0.5) > 0.3 && Math.random() < 0.2 + 0.35 * p.stat('dri') + 0.35 * Math.max(p.stat('fin'), p.stat('lon'));
    // un temps d'arrêt pour contrôler et lever la tête, sauf sur un ballon qui traîne
    p.aiTimer = this.loose > 0 ? 0.08 : TUNING.aiReaction * p.team.level.reaction;
    this.loose = 0;
    b.dribbler = p;
    b.z = 0;
    b.vz = 0;
    b.spin = 0;
    this.trailOn = false;
    this.touch(p);
  }

  /** Mémoire de la possession : derniers receveurs et insistance dans un même couloir. */
  private followMove(p: Player) {
    const t = p.team;
    if (this.control !== t) {
      t.recent = [];
      t.flankRun = 0;
    }
    t.recent.push(p);
    if (t.recent.length > 7) t.recent.shift();
    const side = p.x < PITCH_W * 0.36 ? -1 : p.x > PITCH_W * 0.64 ? 1 : 0;
    t.flankRun = side !== 0 && side === t.flank ? t.flankRun + 1 : side !== 0 ? 1 : Math.max(0, t.flankRun - 1);
    if (side !== 0) t.flank = side;
  }

  /** Le porteur perd le ballon : il roule un peu dans sa direction. */
  private loseBall(p: Player) {
    const b = this.ball;
    if (b.dribbler !== p) return;
    b.dribbler = null;
    b.vx = p.vx * 0.6 + p.fx * 30;
    b.vy = p.vy * 0.6 + p.fy * 30;
    p.touchCooldown = 0.45;
    if (p === this.human) this.charging = false;
  }

  /** Récupération au contact : un adversaire qui arrive sur le ballon tente de le prendre. */
  private contestBall() {
    const b = this.ball;
    const owner = b.dribbler!;
    for (const q of owner.team.opponent.players) {
      if (q.state !== 'run' || q.touchCooldown > 0 || q.stealT > 0) continue;
      if (dist(q.x, q.y, b.x, b.y) > 11 + 7 * q.stat('tck') && dist(q.x, q.y, owner.x, owner.y) > 13) continue;
      q.stealT = 0.45;
      // tacle et force du défenseur contre dribble, agilité et force du porteur
      const odds =
        (0.42 + 0.6 * (q.stat('tck') - owner.stat('dri')) + 0.22 * (q.stat('str') - owner.stat('str')) - 0.12 * owner.stat('agi')) *
        TUNING.standTackle;
      // le joueur humain qui protège le ballon (immobile ou en charge) est un peu plus dur à déposséder
      const shield = owner === this.human ? 0.85 : 1;
      if (Math.random() < clamp((odds * shield * q.team.level.duel) / owner.team.level.duel, 0.06, 0.85)) {
        owner.touchCooldown = 0.55;
        if (owner === this.human) this.charging = false;
        // près de sa ligne de but, le défenseur pousse souvent le ballon en corner
        if (Math.abs(q.y - q.team.ownGoalY) < 14 * M && Math.abs(b.x - PITCH_W / 2) > GOAL_W && Math.random() < 0.7) {
          const [cx, cy] = this.towards(b.x + Math.sign(b.x - PITCH_W / 2) * 4 * M, q.team.ownGoalY, 340);
          this.kick(q, cx, cy, 30);
        } else this.takeBall(q);
        // petit coup d'épaule : le porteur dépossédé est ralenti
        owner.vx *= 0.3;
        owner.vy *= 0.3;
        return;
      }
      q.touchCooldown = 0.3;
      q.vx *= 0.4;
      q.vy *= 0.4;
    }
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
    if (b.dribbler && (b.x < -BALL_R || b.x > PITCH_W + BALL_R || b.y < -BALL_R || b.y > PITCH_H + BALL_R)) b.dribbler = null;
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
    this.ball.dribbler = null;
    this.charging = false;
    this.aftertouch = null;
    this.setState('goal');
    this.say('But !', 2.6);
    for (const p of scorer.players) if (p.role !== 'GK' && p.state === 'run') p.setState('celebrate');
    // un tir dévié par un défenseur ou le gardien reste au compte du tireur
    const by = this.shotBy?.team === scorer ? this.shotBy : this.ball.lastTouch;
    this.scorerName = by?.team === scorer ? by.info.name : '';
    this.ownGoalBy = this.scorerName ? '' : (by?.info.name ?? '');
    this.scoredHow = by && by === this.shotBy ? this.shotHow : '';
    this.onEvent?.('goal', scorer, this.scorerName ? this.scoredHow : 'contre son camp');
    this.goals.push({ team: scorer, name: this.scorerName || `${this.ownGoalBy} (c.s.c.)`, minute: this.minute });
  }

  kickoff(team: Team) {
    const swaps = this.changes.length;
    this.substitute(null);
    for (const t of [this.teamA, this.teamB]) {
      for (const p of t.players) {
        const [x, y] = kickoffSpot(p, t === team);
        p.x = x;
        p.y = y;
        p.vx = p.vy = 0;
        p.setState('run');
        p.face(0, t.forward);
        p.up = false;
      }
    }
    const said = this.message;
    this.startRestart('kickoff', team, PITCH_W / 2, PITCH_H / 2);
    if (this.changes.length > swaps) this.say(said, 2.2);
  }

  startRestart(kind: RestartKind, team: Team, x: number, y: number) {
    this.ball.place(x, y);
    if (this.control !== team) {
      team.recent = [];
      team.flankRun = 0;
    }
    this.control = team;
    this.flagged = [];
    this.exempt = null;
    this.dead = null;
    this.shotBy = null;
    this.loose = 0;
    this.offsideCall = null;
    this.passTarget = null;
    this.charging = false;
    this.aftertouch = null;
    this.trailOn = false;
    let taker = team.keeper;
    if (kind !== 'goalkick') {
      let bd = Infinity;
      for (const p of team.players) {
        if (p.role === 'GK' || p.state === 'down') continue;
        const d = dist(p.x, p.y, x, y);
        if (d < bd) {
          bd = d;
          taker = p;
        }
      }
    }
    let [ix, iy] = norm(PITCH_W / 2 - x, PITCH_H / 2 - y);
    if (kind === 'throw') [ix, iy] = [x < PITCH_W / 2 ? 1 : -1, 0];
    if (kind === 'kickoff' || kind === 'offside') [ix, iy] = [0, team.forward];
    if (kind === 'corner') [ix, iy] = norm(PITCH_W / 2 - x, team.targetGoalY - y + team.forward * 160);
    if (kind === 'freekick' || kind === 'penalty') [ix, iy] = norm(PITCH_W / 2 - x, team.targetGoalY - y);
    this.restart = { kind, team, x, y, ix, iy, taker };
    // penalty et coup franc à portée : un spécialiste s'en charge
    if (kind === 'penalty') {
      const first = penaltyOrder(team.players.map((p) => p.info))[0];
      this.restart.taker = taker = team.players.find((p) => p.info === first) ?? taker;
    } else if (kind === 'freekick' && freeKickRange(this.restart)) {
      const skill = (p: Player) => p.stat('lon') + p.stat('tec') + 0.5 * p.stat('fin') - dist(p.x, p.y, x, y) / (40 * M);
      for (const p of team.players) if (p.role !== 'GK' && p.state !== 'down' && skill(p) > skill(taker)) this.restart.taker = taker = p;
    } else if (kind === 'corner') {
      // un bon centreur, pas trop loin ; les grands gabarits restent devant le but
      const skill = (p: Player) => p.stat('pas') + p.stat('tec') - (p.role === 'MID' ? 0 : Math.abs(p.base.x - 0.5) > 0.3 ? 0.2 : 2) - dist(p.x, p.y, x, y) / (35 * M);
      for (const p of team.players) if (p.role !== 'GK' && p.state !== 'down' && (taker.role === 'GK' || skill(p) > skill(taker))) this.restart.taker = taker = p;
    }
    if (team.human && taker.role !== 'GK') this.human = taker;
    this.keepersOnRestart(this.restart);
    this.setState('restart');
    this.onEvent?.(kind, team, '');
    this.say(this.restart.keeperUp ? `Corner : ${team.keeper.info.name} monte !` : RESTART_LABEL[kind], this.restart.keeperUp ? 2.4 : 1.4);
    if (kind === 'throw' || kind === 'goalkick' || kind === 'offside') this.substitute(taker);
  }

  /** Dernier corner d'une équipe menée d'un but : son gardien monte. Les autres arrêts de jeu ramènent chacun à sa place. */
  private keepersOnRestart(r: Restart) {
    const k = r.team.keeper;
    const left = TUNING.matchSeconds * (this.extraTime ? 4 / 3 : 1) - this.clock;
    if (r.kind === 'corner' && r.team.opponent.score - r.team.score === 1 && left < LAST_CHANCE * TUNING.matchSeconds) {
      r.keeperUp = k.up = true;
      k.setState('run');
      // il entre dans l'image en courant : son but est trop loin pour qu'on attende toute la traversée
      const gy = r.team.targetGoalY;
      if (Math.abs(k.y - gy) > KEEPER_FROM * M) k.y = gy - r.team.forward * KEEPER_FROM * M;
      this.onEvent?.('keeperUp', r.team, '');
      return;
    }
    // six mètres ou penalty à subir : le jeu ne reprend pas sans lui
    const own = r.kind === 'goalkick' ? k : r.kind === 'penalty' ? r.team.opponent.keeper : null;
    if (!own?.up) return;
    own.up = false;
    own.x = PITCH_W / 2;
    own.y = own.team.ownGoalY + own.team.forward * 8;
  }

  private updateRestart(dt: number) {
    const r = this.restart!;
    const t = r.taker;
    const sx = r.x - r.ix * 12;
    const sy = r.y - r.iy * 10;
    const d = dist(t.x, t.y, sx, sy);
    // le temps de former le mur, de vider la surface ou de monter pour un corner
    const slow = r.kind === 'penalty' || (r.kind === 'freekick' && freeKickRange(r));
    const wait = slow ? 2.4 : r.kind === 'corner' ? 1.8 : 0.9;
    if (this.stateT > (slow || r.kind === 'corner' ? 4.5 : 3)) {
      t.x = sx;
      t.y = sy;
    }
    if (this.leaving && this.stateT > 1.8) {
      this.sendOff(this.leaving);
      this.leaving = null;
    }
    const [nx, ny] = norm(sx - t.x, sy - t.y);
    const sp = Math.min(t.topSpeed * 1.2, d * 6);
    t.steer(nx * sp, ny * sp, dt);
    t.face(r.ix, r.iy);
    updateTeamAI(this, this.teamA, dt);
    updateTeamAI(this, this.teamB, dt);
    for (const p of this.all) p.update(dt);
    this.separate();

    if (this.stateT > (this.leaving ? 2.4 : wait) && d < 8 && ((!slow && r.kind !== 'corner') || this.stateT > (r.keeperUp ? 9 : 6) || setPieceReady(this, r))) {
      t.vx = t.vy = 0;
      t.face(r.ix, r.iy);
      this.restart = null;
      this.offsideCall = null;
      this.exempt = r.kind === 'throw' || r.kind === 'corner' || r.kind === 'goalkick' ? r : null;
      this.setState('play');
      this.dead = r;
      if (r.team.human && t.role !== 'GK') {
        this.human = t;
        this.switchCooldown = 0.8;
        // au coup d'envoi, on part balle au pied
        if (r.kind === 'kickoff') this.dead = null;
      } else {
        aiTakeRestart(this, r);
      }
    }
  }
}
