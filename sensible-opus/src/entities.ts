import { BALL_R, BAR_Z, GOAL_DEPTH, GOAL_W, LEVELS, NORMAL, difficulty, PITCH_H, PITCH_W, POST_R, TUNING } from './config';
import type { Club, Kit, PlayerInfo } from './data';
import { FigurePaint, makeFigurePaint, STRIDE } from './figure';
import { clamp } from './math';
import { clubTactics, type Slot, type Tactics } from './tactics';

export type Role = 'GK' | 'DEF' | 'MID' | 'FWD';
export type PlayerState = 'run' | 'slide' | 'down' | 'dive' | 'plunge' | 'hold' | 'celebrate';

/** les écarts de niveau sont creusés autour d'un joueur moyen (0,65), pour qu'un grand joueur se remarque */
const CONTRAST = 1.35;
/** fatigue en plus pour chaque joueur de moins que l'adversaire */
const SHORT_TIRED = 0.35;

export class Team {
  /** joueurs sur le terrain : le gardien d'abord, sans les expulsés */
  players: Player[] = [];
  score = 0;
  chaser: Player | null = null;
  /** deuxième défenseur sur le ballon */
  cover: Player | null = null;
  planTimer = 0;
  /** déploiement du bloc : 0 replié en défense, 1 déployé avec le ballon */
  attack = 0.5;
  /** possession en cours : derniers receveurs, et touches consécutives dans le même couloir */
  recent: Player[] = [];
  flank = 0;
  flankRun = 0;
  /** dispositif et style de jeu du club */
  readonly tactics: Tactics;
  /** urgence selon le score et la minute : de -1 (gérer son avance) à 1 (tout pour marquer) */
  urge = 0;
  /** en défense : liberté du porteur adverse, de 0 (pressé) à 1 (il peut lancer dans le dos) */
  threat = 0;
  /** joueur de la deuxième ligne qui monte dans la surface sur cette attaque, tiré au sort une fois par possession */
  raider: Player | null = null;
  raidSet = false;
  /** meneur de jeu ou buteur vedette, que l'équipe cherche en priorité, et son écart avec les autres, de 0 à 1 */
  star: Player | null = null;
  starK = 0;
  /** chasse au ballon, de 0 à 1 : pressing haut ou harcèlement juste après une perte */
  hunt = 0;
  /** temps écoulé depuis la perte du ballon, et contre-attaque en cours (> 0) */
  lostT = 9;
  breakT = 0;
  had = false;
  /** joueurs expulsés */
  reds = 0;
  /** remplaçants encore sur le banc, et changements déjà faits */
  bench: PlayerInfo[] = [];
  subs = 0;
  /** attaque sur l'aile : les appels aux deux poteaux sont partis pour ce débordement */
  boxRuns = false;
  opponent!: Team;

  /** tenues prêtes à dessiner : joueurs de champ et gardien */
  readonly paint: FigurePaint;
  readonly keeperPaint: FigurePaint;

  constructor(
    readonly side: 'A' | 'B',
    readonly club: Club,
    readonly kit: Kit,
    readonly keeperColor: string,
    /** true : attaque vers le haut de l'écran (y = 0) */
    readonly up: boolean,
    readonly human: boolean,
  ) {
    this.tactics = clubTactics(club);
    this.paint = makeFigurePaint(kit);
    this.keeperPaint = makeFigurePaint(kit, keeperColor);
  }

  /** réglages de difficulté : seul l'adversaire du joueur s'écarte de la normale */
  get level() {
    return LEVELS[this.opponent.human ? difficulty.rank : NORMAL];
  }

  get name() {
    return this.club.name;
  }

  get short() {
    return this.club.code;
  }

  /** couleur du club dans l'interface (tableau d'affichage, mini-carte) */
  get color() {
    return this.kit.colors[0];
  }

  /** joueurs de moins que l'adversaire, négatif quand on est en supériorité */
  get missing() {
    return this.opponent.players.length - this.players.length;
  }

  get ownGoalY() {
    return this.up ? PITCH_H : 0;
  }

  get targetGoalY() {
    return this.up ? 0 : PITCH_H;
  }

  /** Sens d'attaque en y : -1 vers le haut, +1 vers le bas. */
  get forward() {
    return this.up ? -1 : 1;
  }

  get keeper() {
    return this.players[0];
  }
}

export class Player {
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  fx = 0;
  fy = -1;
  state: PlayerState = 'run';
  stateT = 0;
  animT = 0;
  /** geste de frappe : temps depuis le contact, ampleur (passe courte à tir) et direction du ballon */
  kickT = 9;
  kickPow = 0;
  kickDir: [number, number] = [0, -1];
  touchCooldown = 0;
  aiTimer = 0;
  aiDir: [number, number] = [0, 0];
  holdT = 0;
  /** délai avant une nouvelle tentative de récupération au contact */
  stealT = 0;
  /** défense : adversaire à surveiller, et rythme des tentatives au contact */
  mark: Player | null = null;
  lungeT = 0.5;
  /** attaque sans ballon : endroit où se démarquer, prochaine réflexion, appel en cours (> 0) */
  spotX = 0;
  spotY = 0;
  offT = 0;
  runT = 0;
  /** course vers un poteau sur un centre à venir (> 0) */
  boxRun = 0;
  /** marge gardée sur la ligne de hors-jeu, en mètres (négative : il se laisse prendre) */
  runLead = 1;
  /** profondeur à ne pas dépasser, telle qu'il l'a vue au dernier coup d'œil */
  lineSeen = 0.5;
  /** porteur : temps passé avec le ballon et auteur de la passe reçue */
  ownT = 0;
  /** tacle glissé en cours : le ballon a été touché, ce n'est plus une faute de toucher l'homme */
  slideWon = false;
  gotFrom: Player | null = null;
  /** porteur sur l'aile : il repique vers l'axe pour frapper au lieu de déborder */
  cutIn = false;
  /** crochet : délai avant le prochain, élan de celui qui passe, contre-pied de celui qui est passé */
  feintT = 0;
  burstT = 0;
  beatT = 0;
  /** geste du crochet, pour l'affichage : temps écoulé et côté, -1 ou 1 */
  trickT = 9;
  trickSide = 1;
  /** ballon sur lequel il a déjà tenté sa chance (contre, volée, tête plongeante) : numéro de la touche */
  triedOn = -1;
  /** cartons : jaunes reçus, puis carton montré à l'écran (temps restant, couleur) */
  yellow = 0;
  cardT = 0;
  cardRed = false;
  /** gardien monté dans la surface adverse pour un dernier corner : il joue comme les autres jusqu'à son retour */
  up = false;
  /** il vient d'entrer en jeu : temps restant pour le signaler à l'écran */
  freshT = 0;
  /** destination lissée du replacement, pour courir en courbe plutôt que par à-coups */
  goX = NaN;
  goY = NaN;
  /** fraîcheur : 1 au coup d'envoi, baisse avec les courses selon l'endurance */
  energy = 1;

  constructor(
    readonly team: Team,
    readonly index: number,
    public role: Role,
    /** apparence : nombre stable d'où sont tirés peau, cheveux et chaussures */
    readonly variant: number,
    /** poste dans la formation : x de 0 à 1 à l'écran, profondeur d depuis son propre but */
    public base: Slot,
    readonly info: PlayerInfo,
  ) {}

  /** il joue le ballon au pied et de la tête, comme un joueur de champ */
  get outfield() {
    return this.role !== 'GK' || this.up;
  }

  get speed() {
    return Math.hypot(this.vx, this.vy);
  }

  /** note de 1 à 20 ramenée entre 0 et 1 ; hors qualités physiques, les écarts sont accentués */
  stat(k: keyof PlayerInfo) {
    const v = ((this.info[k] as number) - 1) / 19;
    return clamp(k === 'pac' || k === 'acc' || k === 'sta' ? v : 0.65 + (v - 0.65) * CONTRAST, 0, 1);
  }

  /** vitesse de pointe : de 88 % (pointe à 1) à 114 % (pointe à 20) du réglage, moins la fatigue */
  get topSpeed() {
    return TUNING.playerSpeed * this.team.level.speed * (0.88 + 0.26 * this.stat('pac')) * this.freshness * (this.beatT > 0 ? 0.4 : this.burstT > 0 ? 1.12 : 1);
  }

  /** la fatigue se sent quand il reste moins de 65 % d'énergie : jusqu'à 22 % de vitesse en moins */
  get freshness() {
    return 0.78 + 0.22 * clamp(this.energy / 0.65, 0, 1);
  }

  /** Dépense d'énergie : elle croît vite avec l'allure, et un joueur endurant tient mieux. */
  tire(dt: number) {
    const effort = this.speed / TUNING.playerSpeed;
    this.energy = Math.max(0, this.energy - (dt / TUNING.matchSeconds) * effort * effort * (2 - 1.4 * this.stat('sta')) * (1 + SHORT_TIRED * Math.max(0, this.team.missing)));
  }

  get accel() {
    return TUNING.playerAccel * (0.75 + 0.5 * this.stat('acc'));
  }

  setState(s: PlayerState) {
    this.state = s;
    this.stateT = 0;
  }

  /** Le pied frappe le ballon, qui part dans cette direction (unitaire) à cette vitesse. */
  strike(dx: number, dy: number, speed: number) {
    this.kickDir = [dx, dy];
    this.kickT = 0;
    this.kickPow = clamp(speed / 620, 0.6, 1);
  }

  face(x: number, y: number) {
    const l = Math.hypot(x, y);
    if (l > 0.01) {
      this.fx = x / l;
      this.fy = y / l;
    }
  }

  /** Rapproche la vitesse de la vitesse voulue, accélération bornée. */
  steer(tvx: number, tvy: number, dt: number, accel = this.accel) {
    const dvx = tvx - this.vx;
    const dvy = tvy - this.vy;
    const d = Math.hypot(dvx, dvy);
    const m = accel * dt;
    if (d <= m) {
      this.vx = tvx;
      this.vy = tvy;
    } else {
      this.vx += (dvx / d) * m;
      this.vy += (dvy / d) * m;
    }
  }

  update(dt: number) {
    this.stateT += dt;
    this.kickT += dt;
    this.touchCooldown -= dt;
    this.stealT -= dt;
    this.feintT -= dt;
    this.burstT -= dt;
    this.beatT -= dt;
    this.trickT += dt;
    this.cardT -= dt;
    this.freshT -= dt;
    const damp = (k: number) => {
      const f = Math.exp(-k * dt);
      this.vx *= f;
      this.vy *= f;
    };
    switch (this.state) {
      case 'slide':
        damp(2.2);
        if (this.stateT > 0.55) this.setState('run');
        break;
      case 'down':
        damp(7);
        if (this.stateT > 0.9) this.setState('run');
        break;
      case 'dive':
        damp(2.5);
        if (this.stateT > 0.75) this.setState('run');
        break;
      case 'plunge':
        damp(this.stateT > 0.3 ? 6 : 1);
        if (this.stateT > 0.85) this.setState('run');
        break;
      case 'hold':
      case 'celebrate':
        this.vx = 0;
        this.vy = 0;
        break;
    }
    this.x = clamp(this.x + this.vx * dt, -70, PITCH_W + 70);
    this.y = clamp(this.y + this.vy * dt, -60, PITCH_H + 60);
    this.animT += (this.speed * dt) / STRIDE;
  }
}

export class Ball {
  x = PITCH_W / 2;
  y = PITCH_H / 2;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  /** effet latéral : > 0 courbe vers la droite de la trajectoire */
  spin = 0;
  roll = 0;
  lastTouch: Player | null = null;
  touchAge = 99;
  holder: Player | null = null;
  /** joueur qui a le ballon collé au pied */
  dribbler: Player | null = null;
  /** dans les filets : 0 non, -1 but du haut, +1 but du bas */
  inNet = 0;
  /** il vient de toucher un poteau ou la barre ; remis à faux par le match */
  hitPost = false;

  get speed() {
    return Math.hypot(this.vx, this.vy);
  }

  place(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.z = 0;
    this.vx = this.vy = this.vz = 0;
    this.spin = 0;
    this.holder = null;
    this.dribbler = null;
    this.inNet = 0;
  }

  /** Ballon au pied : il suit un point devant le joueur, avec un peu de retard dans les virages. */
  private followDribbler(dt: number) {
    const p = this.dribbler!;
    const reach = 9 + p.speed * 0.02;
    const tx = p.x + p.fx * reach;
    const ty = p.y + p.fy * reach * 0.8 + 1;
    // adhérence : de 70 % à 130 % du réglage selon le dribble et la technique
    const grip = TUNING.magnet * (0.7 + 0.35 * p.stat('dri') + 0.25 * p.stat('tec'));
    const k = 1 - Math.exp(-grip * dt);
    const ox = this.x;
    const oy = this.y;
    this.x += (tx - this.x) * k;
    this.y += (ty - this.y) * k;
    // jamais plus loin que la portée du pied
    const dx = this.x - p.x;
    const dy = this.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d > 16) {
      this.x = p.x + (dx / d) * 16;
      this.y = p.y + (dy / d) * 16;
    }
    this.vx = (this.x - ox) / dt;
    this.vy = (this.y - oy) / dt;
    this.z = 0;
    this.vz = 0;
    this.spin = 0;
    this.roll += this.speed * dt;
  }

  update(dt: number) {
    this.touchAge += dt;
    if (this.holder) {
      const h = this.holder;
      this.x = h.x + h.fx * 4;
      this.y = h.y + h.fy * 3 + 1;
      this.z = 16;
      this.vx = this.vy = this.vz = 0;
      return;
    }
    if (this.dribbler) {
      this.followDribbler(dt);
      return;
    }

    const sp = this.speed;
    if (Math.abs(this.spin) > 0.01 && sp > 30) {
      // force perpendiculaire à la vitesse, bien plus forte en l'air
      const k = ((this.z > 1 ? 1 : 0.3) * TUNING.curve * this.spin * dt) / sp;
      const vx = this.vx;
      this.vx += -this.vy * k;
      this.vy += vx * k;
      this.spin *= Math.exp(-0.8 * dt);
    }

    if (this.z > 0 || this.vz > 0) {
      this.vz -= TUNING.gravity * dt;
      const f = Math.exp(-TUNING.airDrag * dt);
      this.vx *= f;
      this.vy *= f;
    } else {
      const f = Math.exp(-TUNING.groundFriction * dt);
      this.vx *= f;
      this.vy *= f;
      // petit freinage constant pour que le ballon finisse par s'arrêter
      const s = this.speed;
      if (s < 10) {
        this.vx = this.vy = 0;
      } else {
        const k = Math.max(0, s - 32 * dt) / s;
        this.vx *= k;
        this.vy *= k;
      }
      this.spin *= Math.exp(-4 * dt);
    }

    const prevY = this.y;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;
    if (this.z < 0) {
      this.z = 0;
      if (this.vz < -70) {
        this.vz = -this.vz * TUNING.bounce;
        this.vx *= 0.9;
        this.vy *= 0.9;
      } else {
        this.vz = 0;
      }
    }
    this.roll += this.speed * dt;
    this.collideGoal(0, -1, prevY);
    this.collideGoal(PITCH_H, 1, prevY);
  }

  /** Poteaux, transversale et filets d'un but. out : côté du filet (-1 haut, +1 bas). */
  private collideGoal(lineY: number, out: number, prevY: number) {
    const cx = PITCH_W / 2;
    const half = GOAL_W / 2;

    if (this.z < BAR_Z) {
      for (const px of [cx - half, cx + half]) {
        const dx = this.x - px;
        const dy = this.y - lineY;
        const d = Math.hypot(dx, dy);
        const min = POST_R + BALL_R;
        if (d < min && d > 0) {
          const nx = dx / d;
          const ny = dy / d;
          const vn = this.vx * nx + this.vy * ny;
          if (vn < 0) {
            this.vx -= 1.6 * vn * nx;
            this.vy -= 1.6 * vn * ny;
            if (vn < -150) this.hitPost = true;
          }
          this.x = px + nx * min;
          this.y = lineY + ny * min;
        }
      }
    }

    const crossing = (prevY - lineY) * out <= 0 && (this.y - lineY) * out > 0;
    if (crossing && Math.abs(this.x - cx) < half && Math.abs(this.z - BAR_Z) < BALL_R + 2) {
      this.vy = -this.vy * 0.5;
      this.y = lineY - out;
      this.vz = Math.abs(this.vz) * 0.4 + 40;
      this.hitPost = true;
    }

    if (this.inNet === out) {
      const minX = cx - half + BALL_R;
      const maxX = cx + half - BALL_R;
      if (this.x < minX || this.x > maxX) {
        this.x = clamp(this.x, minX, maxX);
        this.vx *= -0.2;
      }
      const depth = (this.y - lineY) * out;
      if (depth > GOAL_DEPTH - BALL_R) {
        this.y = lineY + out * (GOAL_DEPTH - BALL_R);
        this.vy *= -0.15;
        this.vx *= 0.5;
      }
      if (this.z > BAR_Z - BALL_R) {
        this.z = BAR_Z - BALL_R;
        this.vz = Math.min(this.vz, 0);
      }
    }
  }
}
