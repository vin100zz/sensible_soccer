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
import { difficulty, LEVELS } from './config';
import type { Input } from './input';
import { jerseyCanvas } from './jersey';
import { pickAwayKit } from './kits';
import { setDifficulty } from './tuning';
import css from './menu.css?inline';

const STORAGE_KEY = 'sensible-opus.clubs';
const PICK_KEY = 'sensible-opus.pick.';
const POS_LABEL: Record<string, string> = { GK: 'G', DL: 'DG', DC: 'DC', DR: 'DD', ML: 'MG', MC: 'MC', MR: 'MD', ST: 'BU' };

/** match amical, ou match entre deux équipes de l'ordinateur */
type Duel = 'friendly' | 'watch';
export type Mode = Duel | CompKind;

const isDuel = (m: Mode): m is Duel => m === 'friendly' || m === 'watch';
const DUEL_NAMES: Record<Duel, string> = { friendly: 'Match amical', watch: 'IA contre IA' };

/** Formats affichés à côté du choix de l'équipe. */
const FORMATS: Record<CompKind, string[]> = {
  league: ['Tous les clubs du championnat', '3 points la victoire, 1 le nul'],
  cl: [
    '36 clubs, quatre chapeaux selon le coefficient UEFA',
    'Phase de ligue : 8 matchs, deux adversaires par chapeau',
    'Du 1er au 8e : huitièmes ; du 9e au 24e : barrages',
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
  /** réglage : ←/→ change sa valeur */
  turn?: (d: number) => void;
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function arrowButton(label: string, dir: -1 | 1, onClick: () => void) {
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
  private stage = h('div', 'stage');

  constructor(
    private el: HTMLElement,
    private data: GameData,
    private handlers: {
      friendly: (a: Club, b: Club, spectator: boolean) => void;
      competition: (st: CompetitionState) => void;
      resume: () => void;
      saved: () => CompetitionState | null;
    },
  ) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    this.kickoffBtn = h('button', 'cta') as HTMLButtonElement;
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
        sub: [saved.name, club?.name, round?.short].filter(Boolean).join(', '),
        run: () => {
          this.hide();
          this.handlers.resume();
        },
      });
    }
    const modes: [Mode, string][] = [
      ['friendly', DUEL_NAMES.friendly],
      ['league', 'Championnat'],
      ['cl', 'Ligue des champions'],
      ['world', 'Coupe du monde'],
      ['euro', 'Euro'],
      ['watch', DUEL_NAMES.watch],
    ];
    for (const [mode, label] of modes) this.titleItems.push({ label, run: () => this.openSelect(mode) });
    const turn = (d: number) => {
      setDifficulty(difficulty.rank + d);
      this.refreshTitle();
    };
    this.titleItems.push({ label: `Difficulté : ${LEVELS[difficulty.rank].name.toLowerCase()}`, run: () => turn(1), turn });
    this.titleFocus = Math.min(this.titleFocus, this.titleItems.length - 1);
    this.buildTitle();
  }

  /** La difficulté a changé, ici ou dans les réglages. */
  refreshTitle() {
    if (this.open && this.screen === 'title') this.showTitle();
  }

  private buildTitle() {
    const el = this.el;
    el.innerHTML = '';
    el.className = 'title-screen';
    const art = h('img', 'title-art');
    art.src = './title.webp';
    art.alt = '';
    const nav = h('nav', 'title-nav');
    nav.setAttribute('aria-label', 'Menu principal');
    this.titleButtons = this.titleItems.map((it, i) => {
      const b = h('button', 'title-item') as HTMLButtonElement;
      b.type = 'button';
      b.append(h('span', '', it.label));
      if (it.sub) b.append(h('span', 'title-sub', it.sub));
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
    el.append(art, h('div', 'title-shade'), h('h1', 'logo-title', 'Sensible\nOpus'), nav, foot);
    this.renderTitleFocus();
  }

  private renderTitleFocus() {
    this.titleButtons.forEach((b, i) => b.classList.toggle('focus', i === this.titleFocus));
    // sur un écran bas, l'entrée choisie au clavier reste visible au-dessus du bandeau des touches
    this.titleButtons[this.titleFocus]?.scrollIntoView({ block: 'nearest' });
  }

  // ————— choix des équipes —————

  private openSelect(mode: Mode) {
    this.mode = mode;
    this.screen = 'select';
    this.active = 0;
    this.groups = isDuel(mode) ? this.data.leagues.map((_, i) => i) : eligibleGroups(this.data, mode);
    const picks = this.restore();
    const count = isDuel(mode) ? 2 : 1;
    this.sides = picks.slice(0, count).map((c) => ({ ...this.place(c), el: h('section', 'side') }));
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
      if (isDuel(this.mode)) {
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
    if (isDuel(this.mode)) {
      const a = this.club(0);
      const b = this.club(1);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([a.id, b.id]));
      } catch {
        // pas de mémoire : on reprendra les clubs par défaut
      }
      this.hide();
      this.active = 0;
      this.handlers.friendly(a, b, this.mode === 'watch');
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
      if (inp.navX) this.titleItems[this.titleFocus].turn?.(inp.navX);
      if (inp.firePressed) this.titleItems[this.titleFocus].run();
      return;
    }
    const onPanel = !isDuel(this.mode) && this.active === 1;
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
    head.append(back, h('h1', '', isDuel(this.mode) ? DUEL_NAMES[this.mode] : COMP_NAMES[this.mode]));
    const main = h('div', isDuel(this.mode) ? 'select-main' : 'select-main comp');
    this.stage.replaceChildren();
    this.stage.className = isDuel(this.mode) ? 'stage duel' : 'stage';
    this.sides.forEach((s, i) => {
      s.el.addEventListener('click', () => {
        if (this.active !== i) {
          this.active = i;
          this.render();
        }
      });
      main.append(s.el);
      if (i === 0) main.append(this.stage);
    });
    this.panel = null;
    if (!isDuel(this.mode)) {
      const panel = h('section', 'comp-panel');
      panel.addEventListener('click', () => {
        if (this.active !== 1) {
          this.active = 1;
          this.render();
        }
      });
      main.append(panel);
      this.panel = panel;
    }
    const foot = h('footer', 'menu-foot');
    const nations = this.mode === 'world' || this.mode === 'euro';
    const keys = h('div', 'keys');
    keys.append(
      keyHint('← →', nations ? 'Sélection' : isDuel(this.mode) ? 'Équipe' : 'Club'),
      keyHint('↑ ↓', nations ? 'Confédération' : isDuel(this.mode) ? 'Championnat ou sélections' : 'Championnat'),
      keyHint('Espace', 'Valider'),
      keyHint('Retour arrière', 'Revenir'),
    );
    foot.append(keys, this.kickoffBtn);
    el.append(head, main, foot);
  }

  private kitFor(i: number): Kit {
    const home = this.club(0).home;
    return i === 0 ? home : pickAwayKit(home, this.club(1));
  }

  private render() {
    if (this.screen !== 'select') return;
    this.sides.forEach((s, i) => this.renderCard(s, i));
    this.renderStage();
    if (this.panel) this.renderPanel(this.panel);
    this.kickoffBtn.textContent = isDuel(this.mode) ? 'Coup d’envoi' : 'Commencer';
    this.kickoffBtn.classList.toggle('ready', this.active === 1);
  }

  /** Récapitulatif de la compétition : format, participants, place prise par l'équipe choisie. */
  private renderPanel(el: HTMLElement) {
    const mode = this.mode as CompKind;
    const club = this.club(0);
    el.innerHTML = '';
    el.classList.toggle('active', this.active === 1);
    const { teams, replaced } = participants(this.data, mode, club);
    const title = mode === 'league' ? this.data.leagues[club.league].name : COMP_NAMES[mode];
    el.append(h('h2', '', title));
    const list = h('ul', 'format');
    for (const line of FORMATS[mode]) list.append(h('li', '', line));
    el.append(list);
    if (mode === 'league') {
      const n = teams.length;
      const seg = h('div', 'segmented');
      seg.setAttribute('role', 'radiogroup');
      seg.setAttribute('aria-label', 'Format du championnat');
      for (const [single, label] of [
        [false, `Aller-retour, ${(n - 1) * 2} journées`],
        [true, `Aller simple, ${n - 1} journées`],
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
      el.append(seg);
    } else {
      const status = h('p', replaced ? 'status warn' : 'status ok');
      status.textContent = replaced
        ? `${club.name} n'est pas qualifié${club.nation ? 'e' : ''} : ${club.nation ? 'elle' : 'il'} prend la place de ${replaced.name}.`
        : `${club.name} fait partie des qualifiés.`;
      el.append(status);
    }
    const grid = h('div', 'entrants');
    grid.setAttribute('aria-label', `${teams.length} participants`);
    for (const t of teams) {
      const cell = h('div', t === club ? 'entrant me' : 'entrant');
      cell.title = t.name;
      cell.append(logoCanvas(this.data, t, 26));
      grid.append(cell);
    }
    el.append(grid);
    const saved = this.handlers.saved();
    if (saved && saved.champion === undefined) el.append(h('p', 'panel-note', `La compétition en cours (${saved.name}) sera remplacée.`));
  }

  private renderCard(s: Side, i: number) {
    const club = this.club(i);
    const league = this.data.leagues[this.groups[s.group]];
    const el = s.el;
    el.innerHTML = '';
    el.classList.toggle('active', this.active === i);
    if (this.active === i && this.open) el.scrollIntoView({ block: 'nearest' });
    const who = this.mode === 'watch' ? (i === 0 ? 'Domicile' : 'Extérieur') : i === 0 ? 'Ton équipe' : 'Ordinateur';
    el.setAttribute('aria-label', `${who} : ${club.name}`);

    const leagueRow = h('div', 'league-row');
    const groupLabel = league.kind === 'league' ? `${league.name}, ${league.country}` : league.kind === 'clubs' ? 'Autres clubs européens' : `Sélections, ${league.name}`;
    leagueRow.append(
      arrowButton('Groupe précédent', -1, () => this.moveLeague(i, -1)),
      h('span', 'league', groupLabel),
      arrowButton('Groupe suivant', 1, () => this.moveLeague(i, 1)),
    );

    const nameRow = h('div', 'name-row');
    nameRow.append(logoCanvas(this.data, club, 60, 'logo'), h('h2', club.name.length > 10 ? 'club-name long' : 'club-name', club.name));
    const { shape, label } = clubTactics(club);
    const sub = h('div', 'club-sub');
    sub.append(h('span', '', clubSubtitle(club)), h('span', '', `${shape}, ${label}`));
    const nav = h('div', 'club-nav');
    nav.append(arrowButton('Équipe précédente', -1, () => this.moveClub(i, -1)), sub, arrowButton('Équipe suivante', 1, () => this.moveClub(i, 1)));

    const stats = h('div', 'stats');
    for (const r of clubRatings(club)) {
      const row = h('div', 'stat');
      const segs = h('span', 'segs');
      segs.setAttribute('role', 'img');
      segs.setAttribute('aria-label', `${r.value} sur 5`);
      for (let k = 0; k < 5; k++) segs.append(h('span', k < r.value ? 'seg on' : 'seg'));
      row.append(h('span', '', r.label[0] + r.label.slice(1).toLowerCase()), segs);
      stats.append(row);
    }

    const lineup = h('ol', 'lineup');
    for (const p of club.players) {
      const li = h('li');
      li.title = `${p.full}, ${p.nat}`;
      li.append(h('span', 'num', String(p.num)), h('span', 'pname', p.name), h('span', 'pos', POS_LABEL[p.pos] ?? p.pos));
      lineup.append(li);
    }
    el.append(h('span', 'who', who), leagueRow, nameRow, nav, stats, lineup);
  }

  /** Maillots au centre : seul celui qui change est redessiné, avec un petit rebond. */
  private renderStage() {
    this.sides.forEach((_, i) => {
      const shirt = this.shirt(i);
      const old = this.stage.children[i] as HTMLElement | undefined;
      if (old?.dataset.key === shirt.dataset.key) return;
      if (old) {
        shirt.classList.add('new');
        old.replaceWith(shirt);
      } else this.stage.append(shirt);
    });
  }

  /** Maillot porté par l'équipe : la tenue extérieure si les couleurs se confondent. */
  private shirt(i: number) {
    const club = this.club(i);
    const kit = isDuel(this.mode) ? this.kitFor(i) : club.home;
    const src = jerseyCanvas(this.data, club, kit);
    // copie : les deux camps peuvent montrer le même maillot
    const c = document.createElement('canvas');
    c.className = 'shirt';
    c.dataset.key = `${club.id}|${kit.pattern}|${kit.colors.join()}`;
    c.width = src.width;
    c.height = src.height;
    c.getContext('2d')!.drawImage(src, 0, 0);
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', `Maillot de ${club.name}`);
    return c;
  }
}
