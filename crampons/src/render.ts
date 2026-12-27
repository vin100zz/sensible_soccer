import type { Atlas } from './assets';
import {
  ACCENT,
  BALL_R,
  BAR_Z,
  BOX_D,
  BOX_W,
  CIRCLE_R,
  GOAL_DEPTH,
  GOAL_W,
  INK,
  MARGIN,
  PEN_D,
  PEN_W,
  PITCH_H,
  PITCH_W,
  SPOT_D,
  SPRITE_SCALE,
  TUNING,
  Z_PROJ,
} from './config';
import { drawLogo, GameData } from './data';
import { drawFigure, drawFigureShadow, DIVE_REACH, FigurePose } from './figure';
import type { Player, Team } from './entities';
import { hexToRgb, luminance } from './kits';
import type { Match } from './match';
import { clamp, dist, lerp } from './math';

const W = PITCH_W;
const H = PITCH_H;
const LINE = 'rgba(255,255,255,0.92)';
/** durée du geste après le contact pour une frappe appuyée, en secondes ; plus court sur une passe */
const KICK_TIME = 0.42;
/** durée d'un passement de jambe */
const TRICK_TIME = 0.4;
const RED_CARD = '#E5372B';
const DISPLAY = '"Lilita One", "Nunito", sans-serif';
const UI = 'Nunito, system-ui, sans-serif';

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private camX = W / 2;
  private camY = H / 2;
  /** 0 tant que la première image n'est pas cadrée */
  private zoom = 0;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private net: CanvasPattern;

  constructor(
    private canvas: HTMLCanvasElement,
    private atlas: Atlas,
    private data: GameData,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.net = this.makeNetPattern();
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  private resize() {
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.cssW = innerWidth;
    this.cssH = innerHeight;
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
  }

  private makeNetPattern() {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const g = c.getContext('2d')!;
    g.strokeStyle = 'rgba(255,255,255,0.6)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(8, 8);
    g.moveTo(8, 0);
    g.lineTo(0, 8);
    g.stroke();
    return this.ctx.createPattern(c, 'repeat')!;
  }

  // ————— caméra —————

  private updateCamera(m: Match, dt: number) {
    // plan large pendant le jeu, resserré sur le but pendant la séance de tirs au but
    const view = m.state === 'pens' ? 1000 : TUNING.viewWidth;
    const zoom = Math.min(this.cssW / view, this.cssH / (view * 0.5625));
    this.zoom = this.zoom ? this.zoom + (zoom - this.zoom) * Math.min(1, dt * 3) : zoom;
    const b = m.ball;
    const tx = b.x + b.vx * 0.25;
    const ty = b.y - b.z * Z_PROJ + b.vy * 0.3;
    const k = Math.min(1, dt * 4.5);
    this.camX += (tx - this.camX) * k;
    this.camY += (ty - this.camY) * k;
    const hw = this.cssW / this.zoom / 2;
    const hh = this.cssH / this.zoom / 2;
    const fit = (v: number, lo: number, hi: number, half: number) =>
      hi - lo <= half * 2 ? (lo + hi) / 2 : clamp(v, lo + half, hi - half);
    this.camX = fit(this.camX, -MARGIN, W + MARGIN, hw);
    this.camY = fit(this.camY, -MARGIN - 40, H + MARGIN, hh);
  }

  private toScreen(x: number, y: number): [number, number] {
    return [(x - this.camX) * this.zoom + this.cssW / 2, (y - this.camY) * this.zoom + this.cssH / 2];
  }

  // ————— dessin principal —————

  draw(m: Match | null, dt: number) {
    const ctx = this.ctx;
    if (!m) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = '#1B2340';
      ctx.fillRect(0, 0, this.cssW, this.cssH);
      return;
    }
    this.updateCamera(m, dt);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#2f7d3f';
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    const z = this.zoom * this.dpr;
    ctx.setTransform(z, 0, 0, z, (this.cssW / 2 - this.camX * this.zoom) * this.dpr, (this.cssH / 2 - this.camY * this.zoom) * this.dpr);
    this.drawPitch();
    this.drawGoal(0, -1);

    // ombres, marqueur du joueur contrôlé, trajectoire
    for (const p of m.all) drawFigureShadow(this.ctx, this.pose(p, m), this.sizeOf(p));
    const b = m.ball;
    const s = clamp(1 - b.z / 160, 0.45, 1);
    const [bx, by] = this.ballAt(m);
    this.shadow(bx, by, BALL_R * s, 2.6 * s, 0.32 * s);
    if (m.state === 'play' || m.state === 'restart' || m.state === 'pens') this.drawMarker(m.human);
    const mate = m.aimedMate;
    if (mate) this.drawPassMark(mate);
    this.drawTrail(m);
    if (m.offsideCall && m.state === 'restart') this.drawOffside(m.offsideCall);

    // personnages et ballon triés par profondeur
    const items: { y: number; draw: () => void }[] = [];
    for (const p of m.all) items.push({ y: p.y, draw: () => this.drawPlayer(p, m) });
    items.push({ y: b.y + (b.holder ? 2 : 0), draw: () => this.drawBall(m) });
    for (const [fx, fy] of [[0, 0], [W, 0], [0, H], [W, H]] as const) {
      items.push({ y: fy, draw: () => this.sprite('flag', fx - 1, fy, false, 0) });
    }
    items.sort((a, c) => a.y - c.y);
    for (const it of items) it.draw();

    this.drawGoal(H, 1);
    if (m.charging) this.drawPower(m);
    this.drawAim(m);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawHud(m);
  }

  private shadow(x: number, y: number, rx: number, ry: number, a: number) {
    const ctx = this.ctx;
    ctx.fillStyle = `rgba(14,30,20,${a})`;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  private sprite(name: string, x: number, y: number, flip: boolean, rot: number, img: CanvasImageSource = this.atlas.img, size = 1) {
    const f = this.atlas.frames[name];
    if (!f) return;
    const ctx = this.ctx;
    const s = SPRITE_SCALE * size;
    ctx.save();
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);
    ctx.scale(flip ? -s : s, s);
    ctx.drawImage(img, f.x, f.y, f.w, f.h, -f.px, -f.py, f.w, f.h);
    ctx.restore();
  }

  // ————— terrain —————

  private drawPitch() {
    const ctx = this.ctx;
    const band = H / 14;
    for (let y = -MARGIN - band * 2; y < H + MARGIN + band; y += band) {
      ctx.fillStyle = Math.floor(y / band) % 2 === 0 ? '#3f9e51' : '#48aa5b';
      ctx.fillRect(-MARGIN - 400, y, W + 2 * MARGIN + 800, band);
    }
    ctx.fillStyle = 'rgba(14,40,22,0.22)';
    ctx.fillRect(-MARGIN - 400, -MARGIN - 400, MARGIN + 400, H + 2 * MARGIN + 800);
    ctx.fillRect(W, -MARGIN - 400, MARGIN + 400, H + 2 * MARGIN + 800);
    ctx.fillRect(0, -MARGIN - 400, W, MARGIN + 400);
    ctx.fillRect(0, H, W, MARGIN + 400);

    ctx.strokeStyle = LINE;
    ctx.fillStyle = LINE;
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, W, H);
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();
    this.circle(W / 2, H / 2, CIRCLE_R);
    this.dot(W / 2, H / 2, 4);

    const cx = W / 2;
    ctx.strokeRect(cx - PEN_W / 2, 0, PEN_W, PEN_D);
    ctx.strokeRect(cx - BOX_W / 2, 0, BOX_W, BOX_D);
    ctx.strokeRect(cx - PEN_W / 2, H - PEN_D, PEN_W, PEN_D);
    ctx.strokeRect(cx - BOX_W / 2, H - BOX_D, BOX_W, BOX_D);
    this.dot(cx, SPOT_D, 3.5);
    this.dot(cx, H - SPOT_D, 3.5);
    const a = Math.asin((PEN_D - SPOT_D) / CIRCLE_R);
    ctx.beginPath();
    ctx.arc(cx, SPOT_D, CIRCLE_R, a, Math.PI - a);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, H - SPOT_D, CIRCLE_R, Math.PI + a, Math.PI * 2 - a);
    ctx.stroke();
    const r = 16;
    const corners: [number, number, number, number][] = [
      [0, 0, 0, Math.PI / 2],
      [W, 0, Math.PI / 2, Math.PI],
      [0, H, -Math.PI / 2, 0],
      [W, H, Math.PI, Math.PI * 1.5],
    ];
    for (const [x, y, s, e] of corners) {
      ctx.beginPath();
      ctx.arc(x, y, r, s, e);
      ctx.stroke();
    }
  }

  private circle(x: number, y: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  private dot(x: number, y: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  /** But en 3/4 : filet, poteaux et transversale relevés de BAR_Z. */
  private drawGoal(lineY: number, out: number) {
    const ctx = this.ctx;
    const cx = W / 2;
    const half = GOAL_W / 2;
    const bar = BAR_Z * Z_PROJ;
    const back = lineY + out * GOAL_DEPTH;
    const top = Math.min(lineY - bar, back - bar);
    const bottom = Math.max(lineY, back);
    ctx.fillStyle = 'rgba(27,35,64,0.22)';
    ctx.fillRect(cx - half, top, GOAL_W, bottom - top);
    ctx.fillStyle = this.net;
    ctx.fillRect(cx - half, top, GOAL_W, bottom - top);

    const frame = (draw: () => void, w: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.lineCap = 'round';
      ctx.beginPath();
      draw();
      ctx.stroke();
    };
    const posts = () => {
      ctx.moveTo(cx - half, back);
      ctx.lineTo(cx - half, back - bar);
      ctx.lineTo(cx + half, back - bar);
      ctx.lineTo(cx + half, back);
    };
    frame(posts, 2, 'rgba(255,255,255,0.7)');
    const front = () => {
      ctx.moveTo(cx - half, lineY);
      ctx.lineTo(cx - half, lineY - bar);
      ctx.lineTo(cx + half, lineY - bar);
      ctx.lineTo(cx + half, lineY);
    };
    frame(front, 7, INK);
    frame(front, 4, '#ffffff');
    ctx.lineCap = 'butt';
  }

  // ————— personnages —————

  private drawMarker(p: Player) {
    const ctx = this.ctx;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 16, 6, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Hors-jeu sifflé : la ligne au départ du ballon, et où se trouvait l'attaquant. */
  private drawOffside(c: { x: number; y: number; lineY: number }) {
    const ctx = this.ctx;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 9]);
    ctx.beginPath();
    ctx.moveTo(0, c.lineY);
    ctx.lineTo(W, c.lineY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#E5484D';
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 17, 8, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** Coéquipier que servirait une passe : un arc discret à ses pieds. */
  private drawPassMark(p: Player) {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, 15, 6, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Les grands paraissent un peu plus grands : ±10 % entre 165 et 200 cm. */
  private sizeOf(p: Player) {
    return clamp(1 + (p.info.h - 182) * 0.006, 0.9, 1.11);
  }

  private pose(p: Player, m: Match): FigurePose {
    // le gardien qui a le ballon en main le serre contre lui
    const state = p.role === 'GK' && m.ball.holder === p && p.state === 'run' ? 'hold' : p.state;
    const pose: FigurePose = {
      x: p.x,
      y: p.y,
      fx: p.fx,
      fy: p.fy,
      vx: p.vx,
      speed: p.speed,
      animT: p.animT,
      state,
      stateT: p.stateT,
      clock: performance.now() / 1000 + (p.variant % 7),
    };
    const wind = this.windUp(p, m);
    if (wind > 0) {
      pose.kick = -1 + 0.45 * wind;
      // en pleine course, l'armé reste discret pour ne pas figer la foulée
      pose.kickPow = lerp(1, 0.45, clamp(p.speed / 110, 0, 1));
    } else if (p.kickT < KICK_TIME * p.kickPow) {
      // le corps accompagne le ballon, même si le joueur repart déjà ailleurs
      [pose.fx, pose.fy] = p.kickDir;
      pose.kick = p.kickT / (KICK_TIME * p.kickPow);
      pose.kickPow = p.kickPow;
    } else if (p.trickT < TRICK_TIME) {
      pose.trick = p.trickT / TRICK_TIME;
      pose.trickSide = p.trickSide;
    }
    return pose;
  }

  /** Jambe armée avant la frappe, de 0 à 1 : tir en charge du joueur, ou fin d'élan d'un tir au but. */
  private windUp(p: Player, m: Match) {
    if (m.penalty) return m.penalty.phase === 'runup' && m.penalty.kicker === p ? clamp((38 - dist(p.x, p.y, m.ball.x, m.ball.y)) / 24, 0, 1) : 0;
    return m.charging && p === m.human && m.dead?.kind !== 'throw' ? clamp(m.chargeT / 0.2, 0, 1) : 0;
  }

  private drawPlayer(p: Player, m: Match) {
    const paint = p.role === 'GK' ? p.team.keeperPaint : p.team.paint;
    drawFigure(this.ctx, this.pose(p, m), paint, p.variant, p.info.num, this.sizeOf(p));
    if (p.cardT > 0) this.drawCard(p);
  }

  /** Carton brandi au-dessus du joueur fautif. */
  private drawCard(p: Player) {
    const ctx = this.ctx;
    const pop = Math.min(1, (2.6 - p.cardT) * 6);
    ctx.save();
    ctx.translate(p.x, p.y - 58 - 6 * pop);
    ctx.rotate(0.14);
    ctx.scale(pop, pop);
    ctx.fillStyle = INK;
    this.roundRect(-8.5, -11.5, 17, 23, 3.5);
    ctx.fill();
    ctx.fillStyle = p.cardRed ? RED_CARD : ACCENT;
    this.roundRect(-6, -9, 12, 18, 2);
    ctx.fill();
    ctx.restore();
  }

  /** Position affichée du ballon : dans les mains du gardien quand il l'a capté en plongeant. */
  private ballAt(m: Match): [number, number, number] {
    const b = m.ball;
    const h = b.holder;
    if (h?.state !== 'dive') return [b.x, b.y, b.z];
    const reach = DIVE_REACH * this.sizeOf(h) * Math.min(1, h.stateT * 8);
    return [h.x + ((h.vx || h.fx) >= 0 ? reach : -reach), h.y + 1, 2];
  }

  private drawBall(m: Match) {
    const b = m.ball;
    const frame = Math.floor(b.roll / 9) % 4;
    const [x, y, z] = this.ballAt(m);
    this.sprite(`ball${frame}`, x, y - z * Z_PROJ - BALL_R, false, 0);
  }

  private drawTrail(m: Match) {
    const ctx = this.ctx;
    const n = m.trail.length;
    for (let i = 0; i < n; i += 2) {
      const t = m.trail[i];
      ctx.fillStyle = `rgba(255,255,255,${0.15 + (0.55 * i) / n})`;
      ctx.beginPath();
      ctx.arc(t.x, t.y - t.z * Z_PROJ - BALL_R, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawPower(m: Match) {
    const ctx = this.ctx;
    const p = m.human;
    const x = p.x - 20;
    const y = p.y - 62;
    ctx.fillStyle = INK;
    this.roundRect(x - 2, y - 2, 44, 10, 5);
    ctx.fill();
    ctx.fillStyle = ACCENT;
    this.roundRect(x, y, Math.max(6, 40 * m.chargePower), 6, 3);
    ctx.fill();
  }

  /** Tir au but du joueur : la cible dans le but, à la hauteur visée. */
  private drawAim(m: Match) {
    const pk = m.penalty;
    if (!pk || !pk.humanShoots || (pk.phase !== 'aim' && pk.phase !== 'setup')) return;
    const [x, z] = pk.aimPoint;
    const y = -z * Z_PROJ - 4;
    const ctx = this.ctx;
    const pulse = 1 + 0.12 * Math.sin(performance.now() / 120);
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.arc(x, y, 9 * pulse + 1.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = ACCENT;
    ctx.beginPath();
    ctx.arc(x, y, 9 * pulse, 0, Math.PI * 2);
    ctx.moveTo(x - 14, y);
    ctx.lineTo(x - 4, y);
    ctx.moveTo(x + 4, y);
    ctx.lineTo(x + 14, y);
    ctx.moveTo(x, y - 14);
    ctx.lineTo(x, y - 4);
    ctx.moveTo(x, y + 4);
    ctx.lineTo(x, y + 14);
    ctx.stroke();
  }

  // ————— interface —————

  private roundRect(x: number, y: number, w: number, h: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  private text(s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left', stroke = 0) {
    const ctx = this.ctx;
    ctx.font = font;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if (stroke) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = stroke;
      ctx.strokeStyle = INK;
      ctx.strokeText(s, x, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(s, x, y);
  }

  private drawHud(m: Match) {
    const ctx = this.ctx;
    const A = m.teamA;
    const B = m.teamB;

    // tableau d'affichage : écusson, code et couleurs des clubs
    const x = 16;
    const y = 16;
    const h = 40;
    ctx.font = `22px ${DISPLAY}`;
    const codeW = (t: Team) => Math.max(64, ctx.measureText(t.short).width + 50);
    const cells: [string, string, string, number, Team | null][] = [
      [A.short, A.color, this.ink(A.color), codeW(A), A],
      [`${A.score} – ${B.score}`, '#fff', INK, 74, null],
      [B.short, B.color, this.ink(B.color), codeW(B), B],
      [`${m.minute}'`, INK, '#fff', 56, null],
    ];
    const total = cells.reduce((s, c) => s + c[3], 0);
    ctx.fillStyle = '#0E1428';
    this.roundRect(x - 3, y - 3, total + 6, h + 6, 12);
    ctx.fill();
    ctx.save();
    this.roundRect(x, y, total, h, 10);
    ctx.clip();
    let cx = x;
    for (const [label, bg, fg, w, team] of cells) {
      ctx.fillStyle = bg;
      ctx.fillRect(cx, y, w, h);
      if (team) {
        // écusson sur une pastille claire, à gauche du code
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.beginPath();
        ctx.arc(cx + 20, y + h / 2, 15, 0, Math.PI * 2);
        ctx.fill();
        drawLogo(ctx, this.data, team.club, cx + 7, y + h / 2 - 13, 26);
        this.text(label, cx + 36 + (w - 36) / 2, y + h / 2 + 1, `22px ${DISPLAY}`, fg, 'center');
        // un petit carton rouge par joueur expulsé
        for (let i = 0; i < team.reds; i++) {
          ctx.fillStyle = '#fff';
          ctx.fillRect(cx + w - 9 - i * 10, y + h - 13, 8, 11);
          ctx.fillStyle = RED_CARD;
          ctx.fillRect(cx + w - 8 - i * 10, y + h - 12, 6, 9);
        }
      } else {
        this.text(label, cx + w / 2, y + h / 2 + 1, `22px ${DISPLAY}`, fg, 'center');
      }
      cx += w;
    }
    ctx.restore();

    // compétition et tour, sous le tableau d'affichage
    const phase = m.state === 'pens' ? 'Tirs au but' : m.extraTime && m.state !== 'end' ? 'Prolongation' : '';
    const label = [m.opts.label, phase].filter(Boolean).join(' · ');
    if (label) {
      ctx.font = `800 14px ${UI}`;
      const lw = ctx.measureText(label).width + 24;
      ctx.fillStyle = 'rgba(27,35,64,0.82)';
      this.roundRect(x, y + h + 8, lw, 26, 13);
      ctx.fill();
      this.text(label, x + 12, y + h + 21, `800 14px ${UI}`, '#fff');
    }

    this.drawNameTag(m);
    this.drawMinimap(m);

    // aide
    if (m.state !== 'end') {
      const help = m.penalty
        ? m.penalty.humanShoots
          ? '←/→ : viser · ↑ : en lucarne · ↓ : à ras de terre · Espace maintenu puis relâché : frapper (plus fort, moins précis)'
          : 'Tu es le gardien · ←/→ : te décaler · Espace + ← ou → : plonger, une seule fois, pendant l’élan du tireur'
        : (m.setPieceHelp ?? 'Flèches/ZQSD : courir · Espace : passe (court), tir (long), tacle · Après le tir, flèches : effet · Échap : pause');
      ctx.font = `800 13px ${UI}`;
      const tw = ctx.measureText(help).width;
      ctx.fillStyle = 'rgba(27,35,64,0.72)';
      this.roundRect(16, this.cssH - 40, tw + 24, 26, 13);
      ctx.fill();
      this.text(help, 28, this.cssH - 27, `800 13px ${UI}`, '#fff');
    }

    // messages
    const cxs = this.cssW / 2;
    if (m.state === 'goal') {
      const t = m.stateT;
      const s = 1 + Math.max(0, 0.4 - t) * 1.5;
      ctx.save();
      ctx.translate(cxs, this.cssH * 0.38);
      ctx.rotate(-0.08);
      ctx.scale(s, s);
      this.text('BUT !', 0, 0, `120px ${DISPLAY}`, ACCENT, 'center', 16);
      ctx.restore();
      const who = m.scorerName ? `${m.scorerName} (${m.lastScorer!.name})` : `${m.ownGoalBy}, contre son camp`;
      this.text(who, cxs, this.cssH * 0.38 + 90, `800 22px ${UI}`, '#fff', 'center', 6);
      if (m.scoredHow) this.text(m.scoredHow, cxs, this.cssH * 0.38 + 122, `800 18px ${UI}`, ACCENT, 'center', 5);
    } else if (m.messageT > 0 && m.state !== 'end') {
      this.text(m.message, cxs, this.cssH * 0.22, `44px ${DISPLAY}`, '#fff', 'center', 10);
    }

    // décompte de la séance en haut à droite, loin du but
    if (m.state === 'pens') this.drawShootout(m, this.cssW - 196, 46, true);
    if (m.state === 'end') this.drawEnd(m);
  }

  private drawMinimap(m: Match) {
    const ctx = this.ctx;
    const mw = 78;
    const mh = 120;
    const x = this.cssW - mw - 20;
    const y = this.cssH - mh - 20;
    ctx.fillStyle = 'rgba(27,35,64,0.8)';
    this.roundRect(x - 8, y - 8, mw + 16, mh + 16, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, mw, mh);
    ctx.beginPath();
    ctx.moveTo(x, y + mh / 2);
    ctx.lineTo(x + mw, y + mh / 2);
    ctx.stroke();
    const sx = mw / W;
    const sy = mh / H;
    for (const p of m.all) {
      ctx.fillStyle = p === m.human ? ACCENT : p.team.color;
      ctx.beginPath();
      ctx.arc(x + p.x * sx, y + p.y * sy, p === m.human ? 3.2 : 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(x + clamp(m.ball.x, 0, W) * sx, y + clamp(m.ball.y, 0, H) * sy, 2, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawEnd(m: Match) {
    const ctx = this.ctx;
    const cx = this.cssW / 2;
    const cy = this.cssH / 2 - (m.pens ? 40 : 0);
    ctx.fillStyle = 'rgba(27,35,64,0.72)';
    ctx.fillRect(0, 0, this.cssW, this.cssH);
    if (m.opts.label) this.text(m.opts.label, cx, cy - 178, `900 18px ${UI}`, '#C9D2EE', 'center', 6);
    this.text(m.extraTime ? 'Après prolongation' : 'Fin du match', cx, cy - 120, `64px ${DISPLAY}`, ACCENT, 'center', 12);
    const A = m.teamA;
    const B = m.teamB;
    drawLogo(ctx, this.data, A.club, cx - 250, cy - 72, 64);
    drawLogo(ctx, this.data, B.club, cx + 186, cy - 72, 64);
    this.text(`${A.score} – ${B.score}`, cx, cy - 40, `56px ${DISPLAY}`, '#fff', 'center', 10);
    this.text(A.name, cx - 218, cy + 12, `900 20px ${UI}`, '#fff', 'center', 6);
    this.text(B.name, cx + 218, cy + 12, `900 20px ${UI}`, '#fff', 'center', 6);
    // buteurs, chaque équipe de son côté
    for (const [team, x, align] of [
      [A, cx - 40, 'right'],
      [B, cx + 40, 'left'],
    ] as const) {
      m.goals
        .filter((g) => g.team === team)
        .slice(0, 6)
        .forEach((g, i) => this.text(`${g.name} ${g.minute}'`, x, cy + 48 + i * 22, `800 16px ${UI}`, '#C9D2EE', align));
      const row = Math.min(6, m.goals.filter((g) => g.team === team).length);
      m.sentOff
        .filter((s) => s.team === team)
        .slice(0, 6 - row)
        .forEach((s, i) => this.text(`${s.name} ${s.minute}' (exclu)`, x, cy + 48 + (row + i) * 22, `800 16px ${UI}`, '#FF8A7A', align));
    }
    let bottom = cy + 200;
    if (m.pens) bottom = this.drawShootout(m, cx, cy + 200) + 50;
    if (m.endReady) {
      const prompt = m.opts.competition ? 'Espace : continuer' : 'Espace : rejouer · Retour arrière : changer d’équipes';
      this.text(prompt, cx, bottom, `24px ${DISPLAY}`, '#fff', 'center', 8);
    }
  }

  /** Séance de tirs au but : pastilles des tirs (verts réussis, rouges manqués) ; rend le bas de la zone dessinée. */
  private drawShootout(m: Match, cx: number, top: number, live = false) {
    const p = m.penalty?.res ?? m.pens!;
    const score = (shots: boolean[]) => shots.filter(Boolean).length;
    const title = `${live ? '' : 'Tirs au but  '}${score(p.a)} – ${score(p.b)}`;
    this.text(title, cx, top - 20, `32px ${DISPLAY}`, ACCENT, 'center', 8);
    const n = Math.max(5, p.a.length, p.b.length);
    const step = 30;
    for (const [team, x0, align] of [
      [0, cx - 40, -1],
      [1, cx + 40, 1],
    ] as const) {
      const shots = team ? p.b : p.a;
      for (let i = 0; i < n; i++) {
        const x = x0 + align * (i * step + 12);
        const y = top + 22;
        const ctx = this.ctx;
        ctx.lineWidth = 3;
        ctx.strokeStyle = live ? INK : '#fff';
        ctx.fillStyle = i < shots.length ? (shots[i] ? '#45C46A' : '#E5484D') : live ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.12)';
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    if (live) return top + 22;
    // dernier tireur dévoilé
    // dernier tir de la séance
    const last = p.a.length + p.b.length - 1;
    if (last >= 0) {
      const team = (last % 2) as 0 | 1;
      const i = Math.floor(last / 2);
      const name = team ? p.takersB[i] : p.takersA[i];
      const ok = team ? p.b[i] : p.a[i];
      if (name !== undefined) {
        const who = team ? m.teamB.name : m.teamA.name;
        this.text(`${name} (${who}) : ${ok ? 'marqué' : 'manqué'}`, cx, top + 62, `800 18px ${UI}`, '#fff', 'center', 6);
      }
    }
    return top + 62;
  }

  /** Texte lisible sur une couleur de club. */
  private ink(bg: string) {
    return luminance(hexToRgb(bg)) > 150 ? INK : '#fff';
  }

  /** Nom et numéro du joueur contrôlé, ou du porteur adverse, en bas au centre. */
  private drawNameTag(m: Match) {
    if (m.state !== 'play' && m.state !== 'restart' && m.state !== 'pens') return;
    const c = m.ball.dribbler ?? m.ball.holder;
    const p = m.penalty ? m.penalty.kicker : c && c.team !== m.teamA ? c : m.human;
    const label = `${p.info.num}  ${p.info.name}`;
    const ctx = this.ctx;
    ctx.font = `20px ${DISPLAY}`;
    const w = ctx.measureText(label).width + 36;
    const x = this.cssW / 2 - w / 2;
    const y = this.cssH - 86;
    const bg = p.team.color;
    ctx.fillStyle = '#0E1428';
    this.roundRect(x - 3, y - 3, w + 6, 36, 12);
    ctx.fill();
    ctx.fillStyle = bg;
    this.roundRect(x, y, w, 30, 10);
    ctx.fill();
    this.text(label, this.cssW / 2, y + 16, `20px ${DISPLAY}`, this.ink(bg), 'center');
  }
}
