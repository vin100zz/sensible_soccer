import { Club, clubRatings, clubSubtitle, drawLogo, GameData, Kit } from './data';
import { clubTactics } from './tactics';
import {
  COMP_NAMES,
  CompetitionState,
  CompKind,
  createCompetition,
  currentRound,
  eligibleGroups,
  participants,
} from './competition';
import type { Input } from './input';
import { drawFigure, drawFigureShadow, FigurePose, makeFigurePaint } from './figure';
import { hexToRgb, luminance, pickAwayKit } from './kits';

const STORAGE_KEY = 'crampons.clubs';
const PICK_KEY = 'crampons.pick.';
const POS_LABEL: Record<string, string> = { GK: 'G', DL: 'DG', DC: 'DC', DR: 'DD', ML: 'MG', MC: 'MC', MR: 'MD', ST: 'BU' };

export type Mode = 'friendly' | CompKind;

/** Formats affichés à côté du choix de l'équipe. */
const FORMATS: Record<CompKind, string[]> = {
  league: ['Tous les clubs du championnat', '3 points la victoire, 1 le nul'],
  cl: [
    '36 clubs, quatre chapeaux selon le coefficient UEFA',
    'Phase de ligue : 8 matchs, deux adversaires par chapeau',
    'Du 1er au 8e : huitièmes · du 9e au 24e : barrages',
    'Puis élimination directe en un match jusqu’à la finale',
  ],
  world: [
    '32 sélections selon le classement FIFA et les quotas des confédérations',
    '8 groupes de 4 : les deux premiers vont en huitièmes',
    'Élimination directe : prolongation puis tirs au but',
  ],
  euro: [
    'Les 16 meilleures sélections européennes au classement FIFA',
    '4 groupes de 4 : les deux premiers vont en quarts',
    'Élimination directe : prolongation puis tirs au but',
  ],
};

interface Side {
  /** rang du groupe d'équipes dans la liste du mode */
  group: number;
  /** rang de l'équipe dans son groupe */
  slot: number;
  el: HTMLElement;
}

interface TitleItem {
  label: string;
  sub?: string;
  run: () => void;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function arrowButton(label: string, dir: -1 | 1, onClick: () => void) {
  const b = h('button', 'arrow');
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.innerHTML =
    dir < 0
      ? '<svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M11 2 L3 8 L11 14"/></svg>'
      : '<svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M3 2 L11 8 L3 14"/></svg>';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

function keyHint(key: string, what: string) {
  const s = h('span', 'key-hint');
  s.append(h('kbd', '', key), document.createTextNode(what));
  return s;
}

/** Petit écusson dessiné sur un canvas. */
export function logoCanvas(data: GameData, club: Club, size: number, cls = 'mini-logo') {
  const c = document.createElement('canvas');
  c.className = cls;
  c.width = c.height = size * 2;
  c.style.width = c.style.height = `${size}px`;
  drawLogo(c.getContext('2d')!, data, club, 0, 0, size * 2);
  c.setAttribute('aria-hidden', 'true');
  return c;
}

/**
 * Écran titre (choix du mode), puis « Choisis ton équipe » : en match amical, le joueur 1 puis l'ordinateur ;
 * en compétition, l'équipe du joueur puis le récapitulatif de la compétition.
 */
export class Menu {
  open = true;
  private screen: 'title' | 'select' = 'title';
  private mode: Mode = 'friendly';
  private titleItems: TitleItem[] = [];
  private titleFocus = 0;
  private titleButtons: HTMLButtonElement[] = [];
  /** groupes d'équipes proposés dans le mode */
  private groups: number[] = [];
  private sides: Side[] = [];
  private active = 0;
  private single = false;
  private kickoffBtn: HTMLButtonElement;
  private panel: HTMLElement | null = null;

  constructor(
    private el: HTMLElement,
    private data: GameData,
    private handlers: {
      friendly: (a: Club, b: Club) => void;
      competition: (st: CompetitionState) => void;
      resume: () => void;
      saved: () => CompetitionState | null;
    },
  ) {
    this.kickoffBtn = h('button', 'kickoff') as HTMLButtonElement;
    this.kickoffBtn.type = 'button';
    this.kickoffBtn.addEventListener('click', () => this.start());
    this.showTitle();
  }

  show() {
    this.open = true;
    this.el.hidden = false;
    if (this.screen === 'title') this.showTitle();
    else this.render();
  }

  hide() {
    this.open = false;
    this.el.hidden = true;
  }

  // ————— écran titre —————

  showTitle() {
    this.open = true;
    this.el.hidden = false;
    this.screen = 'title';
    const saved = this.handlers.saved();
    this.titleItems = [];
    if (saved && saved.champion === undefined) {
      const club = this.data.clubs.find((c) => c.id === saved.teams[saved.human]);
      const round = currentRound(saved);
      this.titleItems.push({
        label: 'Reprendre',
        sub: [saved.name, club?.name, round?.short].filter(Boolean).join(' · '),
        run: () => {
          this.hide();
          this.handlers.resume();
        },
      });
    }
    const modes: [Mode, string][] = [
      ['friendly', 'Match amical'],
      ['league', 'Championnat'],
      ['cl', 'Ligue des champions'],
      ['world', 'Coupe du monde'],
      ['euro', 'Euro'],
    ];
    for (const [mode, label] of modes) this.titleItems.push({ label, run: () => this.openSelect(mode) });
    this.titleFocus = Math.min(this.titleFocus, this.titleItems.length - 1);
    this.buildTitle();
  }

  private buildTitle() {
    const el = this.el;
    el.innerHTML = '';
    el.className = 'title-screen';
    const art = h('div', 'title-art');
    art.append(this.titleFigures());
    const head = h('div', 'title-head');
    head.append(h('div', 'tag', 'FOOT ARCADE · VU DE DESSUS'), h('h1', 'logo-title', 'CRAMPONS'), h('p', 'tagline', 'Un bouton. Des effets. Zéro temps mort.'));
    const nav = h('nav', 'title-nav');
    nav.setAttribute('aria-label', 'Menu principal');
    this.titleButtons = this.titleItems.map((it, i) => {
      const b = h('button', 'title-item') as HTMLButtonElement;
      b.type = 'button';
      b.innerHTML = '<svg class="play" width="18" height="20" viewBox="0 0 18 20" aria-hidden="true"><path d="M2 2 L16 10 L2 18 Z"/></svg>';
      const text = h('span', 'title-label');
      text.append(h('span', '', it.label));
      if (it.sub) text.append(h('span', 'title-sub', it.sub));
      b.append(text);
      b.addEventListener('click', () => it.run());
      b.addEventListener('pointerenter', () => {
        this.titleFocus = i;
        this.renderTitleFocus();
      });
      nav.append(b);
      return b;
    });
    const foot = h('footer', 'title-foot');
    const keys = h('div', 'keys');
    keys.append(keyHint('Espace', 'Valider'), keyHint('Flèches', 'Choisir'), keyHint('Échap', 'Réglages'));
    foot.append(keys, h('span', 'credit', 'Clubs, sélections et joueurs : données de fmastra'));
    el.append(art, head, nav, foot);
    this.renderTitleFocus();
  }

  private renderTitleFocus() {
    this.titleButtons.forEach((b, i) => b.classList.toggle('focus', i === this.titleFocus));
    // sur un écran bas, l'entrée choisie au clavier reste visible au-dessus du bandeau des touches
    this.titleButtons[this.titleFocus]?.scrollIntoView({ block: 'nearest' });
  }

  /** Deux joueurs aux couleurs de clubs tirés au hasard parmi les plus grands. */
  private titleFigures() {
    const c = document.createElement('canvas');
    c.className = 'title-figs';
    c.width = 760;
    c.height = 720;
    const g = c.getContext('2d')!;
    const big = this.data.competitions.cl.teams.slice(0, 12).map((i) => this.data.clubs[i]);
    const a = big[Math.floor(Math.random() * big.length)];
    const b = big.filter((x) => x !== a)[Math.floor(Math.random() * (big.length - 1))];
    const figs: [Kit, number, number, number, number, number][] = [
      [pickAwayKit(a.home, b), 620, 640, 8, -0.55, 3],
      [a.home, 430, 560, 10.5, 0.4, 1],
    ];
    for (const [kit, x, y, s, fx, look] of figs) {
      const pose: FigurePose = { x: 0, y: 0, fx, fy: 0.9, vx: 0, speed: 110, animT: 0.2, state: 'run', stateT: 0 };
      g.save();
      g.translate(x, y);
      g.scale(s, s);
      drawFigureShadow(g, pose);
      drawFigure(g, pose, makeFigurePaint(kit), look, 10);
      g.restore();
    }
    c.setAttribute('aria-hidden', 'true');
    return c;
  }

  // ————— choix des équipes —————

  private openSelect(mode: Mode) {
    this.mode = mode;
    this.screen = 'select';
    this.active = 0;
    this.groups = mode === 'friendly' ? this.data.leagues.map((_, i) => i) : eligibleGroups(this.data, mode);
    const picks = this.restore();
    const count = mode === 'friendly' ? 2 : 1;
    this.sides = picks.slice(0, count).map((c) => ({ ...this.place(c), el: h('section', 'card') }));
    this.build();
    this.render();
  }

  /** Groupe et rang d'une équipe dans le mode, ou la première équipe proposée. */
  private place(club: Club | undefined): { group: number; slot: number } {
    const g = club ? this.groups.indexOf(club.league) : -1;
    if (club && g >= 0) return { group: g, slot: this.data.leagues[club.league].teams.indexOf(club.index) };
    return { group: 0, slot: 0 };
  }

  private restore(): (Club | undefined)[] {
    const byId = (id: string | undefined) => this.data.clubs.find((x) => x.id === id);
    try {
      const friendly = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as string[];
      if (this.mode === 'friendly') {
        const def = this.data.leagues[0].teams;
        return [byId(friendly[0]) ?? this.data.clubs[def[0]], byId(friendly[1]) ?? this.data.clubs[def[1]]];
      }
      const own = byId(localStorage.getItem(PICK_KEY + this.mode) ?? undefined);
      if (own) return [own];
      // par défaut : le club du dernier match amical s'il peut jouer, sinon le favori de la compétition
      const last = byId(friendly[0]);
      if (last && this.groups.includes(last.league)) return [last];
      if (this.mode === 'league') return [undefined];
      return [this.data.clubs[this.data.competitions[this.mode].teams[0]]];
    } catch {
      return [undefined, undefined];
    }
  }

  private club(i: number): Club {
    const s = this.sides[i];
    const l = this.data.leagues[this.groups[s.group]];
    return this.data.clubs[l.teams[s.slot]];
  }

  private start() {
    if (this.mode === 'friendly') {
      const a = this.club(0);
      const b = this.club(1);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([a.id, b.id]));
      } catch {
        // pas de mémoire : on reprendra les clubs par défaut
      }
      this.hide();
      this.active = 0;
      this.handlers.friendly(a, b);
      return;
    }
    const club = this.club(0);
    try {
      localStorage.setItem(PICK_KEY + this.mode, club.id);
    } catch {
      // idem
    }
    this.hide();
    this.active = 0;
    this.handlers.competition(createCompetition(this.data, this.mode, club, this.single));
  }

  private moveClub(i: number, d: number) {
    const s = this.sides[i];
    const n = this.data.leagues[this.groups[s.group]].teams.length;
    s.slot = (s.slot + d + n) % n;
    this.active = i;
    this.render();
  }

  private moveLeague(i: number, d: number) {
    const s = this.sides[i];
    const n = this.groups.length;
    s.group = (s.group + d + n) % n;
    s.slot = 0;
    this.active = i;
    this.render();
  }

  /** Clavier et manette : ←/→ et ↑/↓ pour choisir, Espace valider, Retour arrière revenir. */
  update(inp: Input) {
    if (!this.open) return;
    if (this.screen === 'title') {
      if (inp.navY) {
        const n = this.titleItems.length;
        this.titleFocus = (this.titleFocus + inp.navY + n) % n;
        this.renderTitleFocus();
      }
      if (inp.firePressed) this.titleItems[this.titleFocus].run();
      return;
    }
    const onPanel = this.mode !== 'friendly' && this.active === 1;
    if (onPanel) {
      if (inp.navX && this.mode === 'league') {
        this.single = !this.single;
        this.render();
      }
    } else {
      if (inp.navX) this.moveClub(this.active, inp.navX);
      if (inp.navY) this.moveLeague(this.active, inp.navY);
    }
    if (inp.firePressed) {
      if (this.active === 0) {
        this.active = 1;
        this.render();
      } else {
        this.start();
      }
    }
    if (inp.backPressed) {
      if (this.active === 1) {
        this.active = 0;
        this.render();
      } else {
        this.showTitle();
      }
    }
  }

  private build() {
    const el = this.el;
    el.innerHTML = '';
    el.className = 'select-screen';
    const head = h('header', 'menu-head');
    const back = arrowButton('Retour à l’écran titre', -1, () => this.showTitle());
    back.classList.add('back');
    const chip = this.mode === 'friendly' ? 'Match amical' : COMP_NAMES[this.mode];
    head.append(back, h('h1', '', 'Choisis ton équipe'), h('span', 'chip', chip));
    const cards = h('div', 'cards');
    this.sides.forEach((s, i) => {
      s.el.addEventListener('click', () => {
        if (this.active !== i) {
          this.active = i;
          this.render();
        }
      });
      cards.append(s.el);
      if (i === 0) cards.append(h('div', 'vs', this.mode === 'friendly' ? 'VS' : 'GO'));
    });
    this.panel = null;
    if (this.mode !== 'friendly') {
      const panel = h('section', 'card comp-panel');
      panel.addEventListener('click', () => {
        if (this.active !== 1) {
          this.active = 1;
          this.render();
        }
      });
      cards.append(panel);
      this.panel = panel;
    }
    const foot = h('footer', 'menu-foot');
    const nations = this.mode === 'world' || this.mode === 'euro';
    const help = [
      nations ? '←/→ : sélection · ↑/↓ : confédération' : this.mode === 'friendly' ? '←/→ : équipe · ↑/↓ : championnat ou sélections' : '←/→ : club · ↑/↓ : championnat',
      this.mode === 'league' ? 'puis ←/→ : format' : '',
      'Espace : valider · Retour arrière : revenir',
    ]
      .filter(Boolean)
      .join(' · ');
    foot.append(h('p', 'menu-help', help), this.kickoffBtn);
    const credit = h('p', 'menu-credit', 'Clubs, écussons, sélections, tenues et joueurs : données de fmastra.');
    el.append(head, cards, foot, credit);
  }

  private kitFor(i: number): Kit {
    const home = this.club(0).home;
    return i === 0 ? home : pickAwayKit(home, this.club(1));
  }

  private render() {
    if (this.screen !== 'select') return;
    this.sides.forEach((s, i) => this.renderCard(s, i));
    if (this.panel) this.renderPanel(this.panel);
    this.kickoffBtn.textContent = this.mode === 'friendly' ? "Coup d'envoi !" : 'C’est parti !';
    this.kickoffBtn.classList.toggle('ready', this.active === 1);
  }

  /** Récapitulatif de la compétition : format, participants, place prise par l'équipe choisie. */
  private renderPanel(el: HTMLElement) {
    const mode = this.mode as CompKind;
    const club = this.club(0);
    el.innerHTML = '';
    el.classList.toggle('active', this.active === 1);
    const top = h('div', 'card-head');
    top.style.background = '#2A3458';
    top.style.color = '#fff';
    top.append(h('span', '', 'LA COMPÉTITION'), h('span', 'pill', COMP_NAMES[mode]));
    const body = h('div', 'panel-body');
    const { teams, replaced } = participants(this.data, mode, club);
    const title = mode === 'league' ? this.data.leagues[club.league].name : COMP_NAMES[mode];
    body.append(h('div', 'panel-title', title));
    const list = h('ul', 'format');
    for (const line of FORMATS[mode]) list.append(h('li', '', line));
    body.append(list);
    if (mode === 'league') {
      const n = teams.length;
      const seg = h('div', 'segmented');
      seg.setAttribute('role', 'radiogroup');
      seg.setAttribute('aria-label', 'Format du championnat');
      for (const [single, label] of [
        [false, `Aller-retour · ${(n - 1) * 2} journées`],
        [true, `Aller simple · ${n - 1} journées`],
      ] as const) {
        const b = h('button', 'seg-btn', label) as HTMLButtonElement;
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(this.single === single));
        b.classList.toggle('on', this.single === single);
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          this.single = single;
          this.active = 1;
          this.render();
        });
        seg.append(b);
      }
      body.append(seg);
    } else {
      const status = h('div', replaced ? 'status warn' : 'status ok');
      status.textContent = replaced
        ? `${club.name} n'est pas qualifié${club.nation ? 'e' : ''} : ${club.nation ? 'elle' : 'il'} prend la place de ${replaced.name}.`
        : `${club.name} fait partie des qualifiés.`;
      body.append(status);
    }
    const grid = h('div', 'entrants');
    grid.setAttribute('aria-label', `${teams.length} participants`);
    for (const t of teams) {
      const cell = h('div', t === club ? 'entrant me' : 'entrant');
      cell.title = t.name;
      cell.append(logoCanvas(this.data, t, 26));
      grid.append(cell);
    }
    body.append(grid);
    const saved = this.handlers.saved();
    if (saved && saved.champion === undefined) body.append(h('p', 'panel-note', `La compétition en cours (${saved.name}) sera remplacée.`));
    el.append(top, body);
  }

  private renderCard(s: Side, i: number) {
    const club = this.club(i);
    const league = this.data.leagues[this.groups[s.group]];
    const kit = this.mode === 'friendly' ? this.kitFor(i) : club.home;
    const el = s.el;
    el.innerHTML = '';
    el.classList.toggle('active', this.active === i);
    if (this.active === i && this.open) el.scrollIntoView({ block: 'nearest' });
    el.setAttribute('aria-label', `${i === 0 ? 'Votre équipe' : 'Adversaire'} : ${club.name}`);

    const top = h('div', 'card-head');
    const color = kit.colors[0];
    top.style.background = color;
    top.style.color = luminance(hexToRgb(color)) > 150 ? '#1B2340' : '#FFFFFF';
    top.append(h('span', '', i === 0 ? 'JOUEUR 1 · CLAVIER' : 'ORDINATEUR'), h('span', 'pill', i === 0 ? 'P1' : 'CPU'));

    const leagueRow = h('div', 'league-row');
    const groupLabel = league.kind === 'league' ? `${league.name} · ${league.country}` : league.kind === 'clubs' ? 'Autres clubs européens' : `Sélections · ${league.name}`;
    leagueRow.append(
      arrowButton('Groupe précédent', -1, () => this.moveLeague(i, -1)),
      h('span', 'league', groupLabel),
      arrowButton('Groupe suivant', 1, () => this.moveLeague(i, 1)),
    );

    const body = h('div', 'card-body');
    const kitBox = h('div', 'kit-box');
    const prev = arrowButton('Équipe précédente', -1, () => this.moveClub(i, -1));
    prev.classList.add('club-prev');
    kitBox.append(h('div', 'turf'), this.kitCanvas(kit, club), prev);

    const info = h('div', 'info');
    const nameRow = h('div', 'name-row');
    const logo = document.createElement('canvas');
    logo.className = 'logo';
    logo.width = logo.height = 112;
    drawLogo(logo.getContext('2d')!, this.data, club, 0, 0, 112);
    const next = arrowButton('Équipe suivante', 1, () => this.moveClub(i, 1));
    nameRow.append(logo, h('div', 'club-name', club.name), next);
    const sub = h('div', 'club-sub', clubSubtitle(club));
    const { shape, label } = clubTactics(club);
    const style = h('div', 'club-sub', `${shape} · ${label}`);

    const stats = h('div', 'stats');
    for (const r of clubRatings(club)) {
      const row = h('div', 'stat');
      row.append(h('span', 'stat-label', r.label));
      const segs = h('span', 'segs');
      segs.setAttribute('role', 'img');
      segs.setAttribute('aria-label', `${r.value} sur 5`);
      for (let k = 0; k < 5; k++) {
        const g = h('span', 'seg');
        if (k < r.value) g.style.background = 'var(--seg-on)';
        segs.append(g);
      }
      row.append(segs);
      stats.append(row);
    }
    stats.style.setProperty('--seg-on', luminance(hexToRgb(color)) > 215 ? (kit.colors[1] !== color ? kit.colors[1] : '#1B2340') : color);
    info.append(nameRow, sub, style, stats);
    body.append(kitBox, info);

    const lineup = h('ol', 'lineup');
    for (const p of club.players) {
      const li = h('li');
      li.title = `${p.full} · ${p.nat}`;
      li.append(h('span', 'num', String(p.num)), h('span', 'pname', p.name), h('span', 'pos', POS_LABEL[p.pos] ?? p.pos));
      lineup.append(li);
    }
    el.append(top, leagueRow, body, lineup);
  }

  private kitCanvas(kit: Kit, club: Club) {
    // joueur de face, légèrement tournée, dessinée au double de la taille affichée
    const c = document.createElement('canvas');
    c.className = 'kit';
    c.width = 300;
    c.height = 480;
    const g = c.getContext('2d')!;
    const pose: FigurePose = { x: 0, y: 0, fx: 0.32, fy: 0.95, vx: 0, speed: 0, animT: 0, state: 'run', stateT: 0 };
    g.translate(150, 446);
    g.scale(10.5, 10.5);
    drawFigureShadow(g, pose);
    drawFigure(g, pose, makeFigurePaint(kit), 10, 10);
    c.setAttribute('aria-label', `Tenue de ${club.name}`);
    c.setAttribute('role', 'img');
    return c;
  }
}
