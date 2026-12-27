import { ACCENT, INK, PITCH_H, PITCH_W } from './config';
import { drawLogo, GameData } from './data';
import type { Team } from './entities';
import { hexToRgb, luminance } from './kits';
import type { Match } from './match';
import { clamp } from './math';

// mêmes couleurs et mêmes polices que les menus (menu.css)
const NIGHT = '#06382A';
const PANEL = 'rgba(6, 56, 42, 0.9)';
const CHALK = '#FBFCF3';
const SOFT = '#C3E0CF';
const EDGE = 'rgba(251, 252, 243, 0.55)';
const LINE = 'rgba(251, 252, 243, 0.24)';
const RED = '#E5372B';
const GREEN = '#4BCB74';
const RADIUS = 4;

const title = (px: number) => `800 ${px}px "Bricolage Grotesque", "Segoe UI", sans-serif`;
const ui = (px: number, weight = 500) => `${weight} ${px}px "Instrument Sans", "Segoe UI", sans-serif`;

/** Une touche et son action ; sans touche, une simple consigne. */
type Hint = [key: string, action: string];

const PLAY_HELP =
  'Flèches/ZQSD : courir · Espace : passe (court), tir (long), tacle · Long sur l’aile : centre · Tir dosé, gardien sorti : lob · Après le tir, flèches : effet · Échap : pause';
const SHOOT_HELP = '←/→ : viser · ↑ : en lucarne · ↓ : à ras de terre · Espace maintenu puis relâché : frapper (plus fort, moins précis)';
const KEEPER_HELP = 'Tu es le gardien · ←/→ : te décaler · Espace + ← ou → : plonger, une seule fois, pendant l’élan du tireur';

const WATCH_HELP = 'Retour arrière : quitter le match · Échap : pause et réglages';

/** « touche : action · touche : action » */
function parseHints(s: string): Hint[] {
  return s.split(' · ').map((part) => {
    const i = part.indexOf(' : ');
    return i < 0 ? ['', part] : [part.slice(0, i), part.slice(i + 3)];
  });
}

const goalsOf = (shots: boolean[]) => shots.filter(Boolean).length;

/** Tout ce qui s'affiche par-dessus le terrain, en pixels d'écran. */
export class Hud {
  private w = 0;
  private h = 0;

  constructor(
    private ctx: CanvasRenderingContext2D,
    private data: GameData,
  ) {}

  draw(m: Match, w: number, h: number) {
    this.w = w;
    this.h = h;
    if (m.state === 'end') {
      this.drawEnd(m);
      return;
    }
    this.drawScoreboard(m);
    this.drawMinimap(m);
    const top = this.drawHelp(m);
    this.drawNameTag(m, top);
    if (m.state === 'pens') this.drawLiveShootout(m);
    if (m.state === 'goal') this.drawGoalBand(m);
    else if (m.messageT > 0) this.drawMessage(m, top);
  }

  // ————— outils —————

  private box(x: number, y: number, w: number, h: number, fill: string, r = RADIUS) {
    this.ctx.fillStyle = fill;
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, r);
    this.ctx.fill();
  }

  private setFont(font: string) {
    this.ctx.font = font;
    // titres resserrés, comme dans les menus
    const px = Number(/(\d+)px/.exec(font)![1]);
    this.ctx.letterSpacing = font.includes('Bricolage') ? `${-0.025 * px}px` : '0px';
  }

  private measure(s: string, font: string) {
    this.setFont(font);
    return this.ctx.measureText(s).width;
  }

  private text(s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left', maxW?: number) {
    this.setFont(font);
    this.ctx.textAlign = align;
    this.ctx.textBaseline = 'middle';
    this.ctx.fillStyle = color;
    this.ctx.fillText(s, x, y, maxW);
  }

  /** Écusson sur une pastille claire : certains sont trop sombres pour le fond vert. */
  private logo(team: Team, cx: number, cy: number, size: number) {
    this.ctx.fillStyle = CHALK;
    this.ctx.beginPath();
    this.ctx.arc(cx, cy, size * 0.6, 0, Math.PI * 2);
    this.ctx.fill();
    drawLogo(this.ctx, this.data, team.club, cx - size / 2, cy - size / 2, size);
  }

  private card(x: number, y: number, h: number, color: string) {
    this.box(x, y, h * 0.7, h, color, Math.max(1, h * 0.1));
  }

  private hintWidth([key, action]: Hint, px: number) {
    return (key ? this.measure(key, ui(px, 600)) + 24 : 0) + this.measure(action, ui(px));
  }

  /** Touche encadrée puis action, centrées en hauteur sur y. */
  private hint([key, action]: Hint, x: number, y: number, px: number, color = SOFT, keyColor = CHALK, edge = EDGE) {
    if (key) {
      const w = this.measure(key, ui(px, 600)) + 16;
      this.ctx.strokeStyle = edge;
      this.ctx.lineWidth = 1;
      this.ctx.beginPath();
      this.ctx.roundRect(x + 0.5, y - px * 0.85, w - 1, px * 1.7, RADIUS);
      this.ctx.stroke();
      this.text(key, x + 8, y + 1, ui(px, 600), keyColor);
      x += w + 8;
    }
    this.text(action, x, y + 1, ui(px), color);
  }

  // ————— pendant le match —————

  private drawScoreboard(m: Match) {
    const ctx = this.ctx;
    const [x, y, h] = [16, 16, 48];
    const mid = y + h / 2;
    const codeFont = title(22);
    // bande de couleur, écusson, code, puis un petit carton par joueur exclu
    const sideW = (t: Team) => 54 + this.measure(t.short, codeFont) + 14 + (t.reds ? t.reds * 12 + 2 : 0);
    const wa = sideW(m.teamA);
    const wb = sideW(m.teamB);
    const score = `${m.teamA.score} – ${m.teamB.score}`;
    const ws = Math.max(82, this.measure(score, title(26)) + 28);
    const wm = 62;
    const total = wa + ws + wb + wm;

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, total, h, RADIUS);
    ctx.clip();
    ctx.fillStyle = NIGHT;
    ctx.fillRect(x, y, total, h);
    ctx.fillStyle = ACCENT;
    ctx.fillRect(x + wa, y, ws, h);
    this.text(score, x + wa + ws / 2, mid + 1, title(26), INK, 'center');
    for (const [t, left, dir] of [
      [m.teamA, x, 1],
      [m.teamB, x + wa + ws + wb, -1],
    ] as const) {
      const at = (d: number, w = 0) => (dir > 0 ? left + d : left - d - w);
      ctx.fillStyle = t.color;
      ctx.fillRect(at(0, 7), y, 7, h);
      this.logo(t, at(30), mid, 26);
      const cw = this.measure(t.short, codeFont);
      this.text(t.short, at(54, cw), mid + 1, codeFont, CHALK);
      for (let i = 0; i < t.reds; i++) this.card(at(54 + cw + 7 + i * 12, 9), mid - 6.5, 13, RED);
    }
    ctx.fillStyle = LINE;
    ctx.fillRect(x + total - wm, y, 1, h);
    this.text(`${m.minute}'`, x + total - wm / 2, mid + 1, ui(18, 600), CHALK, 'center');
    ctx.restore();

    // compétition en clair, tour et phase en retrait
    const phase = m.state === 'pens' ? 'Tirs au but' : m.extraTime ? 'Prolongation' : '';
    const parts = [...(m.opts.label?.split(' · ') ?? []), phase].filter(Boolean);
    if (!parts.length) return;
    const font = (i: number) => ui(14, i ? 500 : 600);
    const widths = parts.map((p, i) => this.measure(p, font(i)));
    this.box(x, y + h + 6, widths.reduce((s, v) => s + v + 12, 12), 28, PANEL);
    let px = x + 12;
    parts.forEach((p, i) => {
      this.text(p, px, y + h + 21, font(i), i ? SOFT : CHALK);
      px += widths[i] + 12;
    });
  }

  private drawMinimap(m: Match) {
    const ctx = this.ctx;
    const mw = 78;
    const mh = 120;
    const x = this.w - mw - 24;
    const y = this.h - mh - 24;
    this.box(x - 8, y - 8, mw + 16, mh + 16, PANEL);
    ctx.fillStyle = '#128050';
    ctx.fillRect(x, y, mw, mh);
    ctx.strokeStyle = EDGE;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, mw - 1, mh - 1);
    ctx.beginPath();
    ctx.moveTo(x, y + mh / 2);
    ctx.lineTo(x + mw, y + mh / 2);
    ctx.moveTo(x + mw / 2 + 11, y + mh / 2);
    ctx.arc(x + mw / 2, y + mh / 2, 11, 0, Math.PI * 2);
    ctx.stroke();
    const sx = mw / PITCH_W;
    const sy = mh / PITCH_H;
    const dot = (px: number, py: number, r: number, fill: string, ring = '') => {
      ctx.beginPath();
      ctx.arc(x + clamp(px, 0, PITCH_W) * sx, y + clamp(py, 0, PITCH_H) * sy, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      if (!ring) return;
      ctx.strokeStyle = ring;
      ctx.stroke();
    };
    for (const p of m.all) if (p !== m.human) dot(p.x, p.y, 2.6, p.team.color, this.ink(p.team.color));
    if (m.human) dot(m.human.x, m.human.y, 3.6, ACCENT, INK);
    dot(m.ball.x, m.ball.y, 2, '#fff', INK);
  }

  /** Aide des touches en bas à gauche, sur plusieurs lignes si la fenêtre est étroite ; rend le haut du cadre. */
  private drawHelp(m: Match) {
    const hints = parseHints(!m.human ? WATCH_HELP : m.penalty ? (m.penalty.humanShoots ? SHOOT_HELP : KEEPER_HELP) : (m.setPieceHelp ?? PLAY_HELP));
    const px = 13;
    const gap = 18;
    // la place de la petite carte, à droite, reste libre
    const max = this.w - 16 - 134 - 24;
    const rows: { items: [Hint, number][]; w: number }[] = [];
    for (const hint of hints) {
      const w = this.hintWidth(hint, px);
      const row = rows[rows.length - 1];
      if (row && row.w + gap + w <= max) {
        row.items.push([hint, row.w + gap]);
        row.w += gap + w;
      } else rows.push({ items: [[hint, 0]], w });
    }
    const h = rows.length * 28 + 10;
    const y = this.h - 16 - h;
    this.box(16, y, Math.max(...rows.map((r) => r.w)) + 24, h, PANEL);
    rows.forEach((row, i) => row.items.forEach(([hint, dx]) => this.hint(hint, 28 + dx, y + 19 + i * 28, px)));
    return y;
  }

  /** Nom et numéro du joueur contrôlé, ou du porteur adverse, en bas au centre. */
  private drawNameTag(m: Match, bottom: number) {
    if (m.state !== 'play' && m.state !== 'restart' && m.state !== 'pens') return;
    const c = m.ball.dribbler ?? m.ball.holder;
    const p = m.penalty ? m.penalty.kicker : c && (!m.human || c.team !== m.teamA) ? c : (m.human ?? m.restart?.taker ?? m.ball.lastTouch);
    if (!p) return;
    const num = String(p.info.num);
    const font = title(20);
    const nw = Math.max(40, this.measure(num, font) + 20);
    const w = nw + this.measure(p.info.name, font) + 28;
    // énergie du joueur contrôlé, sous son nom
    const tired = !m.penalty && (p === m.human || !m.human);
    const h = tired ? 42 : 36;
    const x = this.w / 2 - w / 2;
    const y = bottom - h - 12;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, RADIUS);
    ctx.clip();
    ctx.fillStyle = NIGHT;
    ctx.fillRect(x, y, w, h);
    // numéro sur la couleur du maillot
    ctx.fillStyle = p.team.color;
    ctx.fillRect(x, y, nw, h);
    if (tired) {
      ctx.fillStyle = LINE;
      ctx.fillRect(x, y + h - 6, w, 6);
      ctx.fillStyle = p.energy > 0.65 ? GREEN : p.energy > 0.35 ? ACCENT : RED;
      ctx.fillRect(x, y + h - 6, w * p.energy, 6);
    }
    ctx.restore();
    const mid = y + (tired ? h - 6 : h) / 2 + 1;
    this.text(num, x + nw / 2, mid, font, this.ink(p.team.color), 'center');
    this.text(p.info.name, x + nw + 14, mid, font, CHALK);
  }

  /** Arbitrage et remises en jeu : petit panneau en haut au centre, avec le carton s'il y en a un ; sous le tireur pendant les tirs au but. */
  private drawMessage(m: Match, bottom: number) {
    const ctx = this.ctx;
    const s = m.message;
    const goal = s === 'But !';
    const yellow = s.startsWith('Carton jaune');
    const red = s.startsWith('Carton rouge') || s.startsWith('Deuxième jaune');
    const px = goal ? 56 : 34;
    const tw = this.measure(s, title(px));
    const icon = yellow || red ? 38 : 0;
    const w = tw + icon + 48;
    const h = px * 1.75;
    const x = this.w / 2 - w / 2;
    const y = m.state === 'pens' ? Math.min(this.h * 0.7, bottom - 60 - h) : Math.max(108, this.h * 0.16);
    ctx.save();
    ctx.globalAlpha = clamp(m.messageT / 0.15, 0, 1);
    this.box(x, y, w, h, goal ? ACCENT : PANEL);
    if (icon) this.card(x + 24, y + h / 2 - 16, 32, red ? RED : ACCENT);
    this.text(s, x + 24 + icon, y + h / 2 + 2, title(px), goal ? INK : CHALK);
    ctx.restore();
  }

  /** But : une bande aux couleurs du buteur traverse l'écran. */
  private drawGoalBand(m: Match) {
    const ctx = this.ctx;
    const team = m.lastScorer!;
    const ink = this.ink(team.color);
    const own = !m.scorerName;
    const name = own ? m.ownGoalBy : m.scorerName;
    const how = own ? 'Contre son camp' : m.scoredHow || team.name;

    // entrée rapide par la gauche, sortie par la droite juste avant l'engagement
    const enter = 1 - (1 - clamp(m.stateT / 0.35, 0, 1)) ** 3;
    const leave = clamp((m.stateT - 2.35) / 0.25, 0, 1) ** 2;
    const lean = 60;
    const span = this.w + lean * 2;
    // dans la moitié opposée au but marqué, pour laisser voir le ballon au fond des filets
    const cy = m.ball.y < PITCH_H / 2 ? Math.min(this.h * 0.68, this.h - 180) : Math.max(170, this.h * 0.27);
    const band = (h: number, color: string, late: number) => {
      const a = -lean + span * leave;
      const b = -lean + span * clamp(enter * (1 + late) - late, 0, 1);
      if (b <= a) return;
      const k = lean / 2 / 70;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(a + k * (h / 2), cy - h / 2);
      ctx.lineTo(b + k * (h / 2), cy - h / 2);
      ctx.lineTo(b - k * (h / 2), cy + h / 2);
      ctx.lineTo(a - k * (h / 2), cy + h / 2);
      ctx.fill();
    };
    band(176, NIGHT, 0);
    band(152, ACCENT, 0.12);
    band(140, team.color, 0.24);

    // écusson, « But ! », puis le buteur : un seul bloc centré, réduit si la fenêtre est étroite
    const goalW = this.measure('But !', title(112));
    const nameW = Math.max(this.measure(name, title(34)), this.measure(how, ui(20, 600)));
    const total = 112 + goalW + 36 + nameW;
    const k = Math.min(1, (this.w - 48) / total);
    ctx.save();
    ctx.globalAlpha = clamp((m.stateT - 0.12) / 0.15, 0, 1) * (1 - leave);
    ctx.translate(this.w / 2 + (1 - enter) * -120 + leave * 160, cy);
    ctx.scale(k, k);
    const x = -total / 2;
    this.logo(team, x + 44, 0, 72);
    this.text('But !', x + 112, 4, title(112), ink);
    this.text(name, x + 112 + goalW + 36, -14, title(34), ink);
    this.text(how, x + 112 + goalW + 36, 22, ui(20, 600), ink);
    ctx.restore();
  }

  // ————— tirs au but et fin de match —————

  /** Pastilles des tirs : verte réussi, rouge manqué, cercle vide à venir. */
  private shots(shots: boolean[], n: number, x: number, y: number, step: number) {
    const ctx = this.ctx;
    for (let i = 0; i < n; i++) {
      const cx = x + i * step;
      const done = i < shots.length;
      ctx.beginPath();
      ctx.arc(cx, y, 8, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      if (done) {
        ctx.fillStyle = shots[i] ? GREEN : RED;
        ctx.fill();
      }
      ctx.strokeStyle = done ? CHALK : EDGE;
      ctx.stroke();
      if (!done || shots[i]) continue;
      // croix : le manqué ne se lit pas qu'à la couleur
      ctx.beginPath();
      ctx.moveTo(cx - 3, y - 3);
      ctx.lineTo(cx + 3, y + 3);
      ctx.moveTo(cx + 3, y - 3);
      ctx.lineTo(cx - 3, y + 3);
      ctx.stroke();
    }
  }

  /** Séance en cours, en haut à droite, loin du but : une ligne par équipe. */
  private drawLiveShootout(m: Match) {
    const p = m.penalty?.res ?? m.pens!;
    const n = Math.max(5, p.a.length, p.b.length);
    const codeW = Math.max(this.measure(m.teamA.short, title(20)), this.measure(m.teamB.short, title(20)));
    const w = 21 + codeW + 22 + n * 24 + 46;
    const x = this.w - 16 - w;
    const y = 16;
    this.box(x, y, w, 80, NIGHT);
    ([
      [m.teamA, p.a],
      [m.teamB, p.b],
    ] as const).forEach(([t, res], i) => {
      const cy = y + 21 + i * 38;
      this.box(x + 8, cy - 12, 5, 24, t.color, 1);
      this.text(t.short, x + 21, cy + 1, title(20), CHALK);
      this.shots(res, n, x + 21 + codeW + 26, cy, 24);
      this.text(String(goalsOf(res)), x + w - 22, cy + 1, title(24), ACCENT, 'center');
    });
  }

  private drawEnd(m: Match) {
    const ctx = this.ctx;
    // la pelouse éclairée des menus, le terrain restant visible en transparence
    const lawn = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    lawn.addColorStop(0, 'rgba(31, 162, 100, 0.94)');
    lawn.addColorStop(0.38, 'rgba(18, 128, 80, 0.94)');
    lawn.addColorStop(0.72, 'rgba(10, 90, 61, 0.94)');
    lawn.addColorStop(1, 'rgba(6, 64, 47, 0.94)');
    ctx.save();
    ctx.translate(this.w / 2, this.h * 0.48);
    ctx.scale(this.w * 0.75, this.h * 0.85);
    ctx.fillStyle = lawn;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    // composition fixe de 760 px de large, réduite si la fenêtre est plus petite
    const [top, bottom] = [-262, m.pens ? 356 : 268];
    const k = Math.min(1, this.w / 760, this.h / (bottom - top + 24));
    ctx.save();
    ctx.translate(this.w / 2, this.h / 2 - ((top + bottom) / 2) * k);
    ctx.scale(k, k);

    if (m.opts.label) this.text(m.opts.label.replace(' · ', ', '), 0, -244, ui(18), SOFT, 'center');
    this.text(m.extraTime ? 'Après prolongation' : 'Fin du match', 0, -200, title(48), CHALK, 'center');
    this.text(`${m.teamA.score} – ${m.teamB.score}`, 0, -82, title(116), ACCENT, 'center');
    for (const [t, x] of [
      [m.teamA, -262],
      [m.teamB, 262],
    ] as const) {
      this.logo(t, x, -86, 84);
      this.text(t.name, x, -4, title(26), CHALK, 'center', 230);
      // buteurs, puis exclus précédés d'un carton
      const goals = m.goals.filter((g) => g.team === t).slice(0, 6);
      goals.forEach((g, i) => this.text(`${g.name} ${g.minute}'`, x, 34 + i * 25, ui(17), SOFT, 'center', 230));
      m.sentOff
        .filter((s) => s.team === t)
        .slice(0, 6 - goals.length)
        .forEach((s, i) => {
          const y = 34 + (goals.length + i) * 25;
          const label = `${s.name} ${s.minute}'`;
          const w = Math.min(212, this.measure(label, ui(17)));
          this.card(x - w / 2 - 9, y - 8, 14, RED);
          this.text(label, x - w / 2 + 9, y, ui(17), SOFT, 'left', 212);
        });
    }

    if (m.pens) {
      const { a, b, takersA, takersB } = m.pens;
      const n = Math.max(5, a.length, b.length);
      const step = Math.min(26, 260 / n);
      this.text('Tirs au but', 0, 194, ui(17), SOFT, 'center');
      this.text(`${goalsOf(a)} – ${goalsOf(b)}`, 0, 230, title(40), CHALK, 'center');
      this.shots(a, n, -76 - (n - 1) * step, 228, step);
      this.shots(b, n, 76, 228, step);
      // dernier tir de la séance
      const last = a.length + b.length - 1;
      const i = Math.floor(last / 2);
      const second = last % 2 === 1;
      const name = (second ? takersB : takersA)[i];
      if (name !== undefined) {
        const who = second ? m.teamB.name : m.teamA.name;
        this.text(`${name} (${who}) : ${(second ? b : a)[i] ? 'marqué' : 'manqué'}`, 0, 270, ui(17), SOFT, 'center');
      }
    }

    if (m.endReady) {
      const y = bottom - 28;
      const main: Hint = ['Espace', m.opts.competition ? 'Continuer' : 'Rejouer'];
      const other: Hint | null = m.opts.competition ? null : ['Retour arrière', 'Changer d’équipes'];
      const mw = this.hintWidth(main, 18) + 48;
      const ow = other ? this.hintWidth(other, 18) + 48 : 0;
      const x = -(mw + (other ? ow + 14 : 0)) / 2;
      this.box(x, y - 28, mw, 56, ACCENT);
      this.hint(main, x + 24, y, 18, INK, INK, INK);
      if (other) {
        ctx.strokeStyle = EDGE;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x + mw + 14, y - 28, ow, 56, RADIUS);
        ctx.stroke();
        this.hint(other, x + mw + 38, y, 18, CHALK);
      }
    }
    ctx.restore();
  }

  /** Texte lisible sur une couleur de club. */
  private ink(bg: string) {
    return luminance(hexToRgb(bg)) > 150 ? INK : CHALK;
  }
}
