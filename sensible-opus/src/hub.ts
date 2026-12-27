import type { Club, GameData } from './data';
import {
  clubsOf,
  CompetitionState,
  currentRound,
  finishRound,
  Fixture,
  humanFixture,
  humanOut,
  Round,
  standings,
  winner,
} from './competition';
import type { Input } from './input';
import { arrowButton, logoCanvas } from './menu';

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const ordinal = (n: number) => (n === 1 ? '1er' : `${n}e`);

/** Score d'un match joué, avec la mention de prolongation ou de tirs au but. */
export function scoreText(f: Fixture) {
  if (f.hg === undefined) return '–';
  let s = `${f.hg} – ${f.ag}`;
  if (f.ph !== undefined) s += ` (${f.ph}–${f.pa} t.a.b.)`;
  else if (f.et) s += ' a.p.';
  return s;
}

interface Action {
  label: string;
  primary?: boolean;
  run: () => void;
}

/**
 * Écran d'une compétition entre deux matchs : prochain match du joueur, classement ou tableau, derniers résultats.
 */
export class Hub {
  open = false;
  private st: CompetitionState | null = null;
  private clubs: Club[] = [];
  private actions: Action[] = [];
  private buttons: HTMLButtonElement[] = [];
  private focus = 0;

  constructor(
    private el: HTMLElement,
    private data: GameData,
    private handlers: {
      play: (st: CompetitionState) => void;
      changed: (st: CompetitionState) => void;
      quit: () => void;
    },
  ) {}

  show(st: CompetitionState) {
    this.st = st;
    this.clubs = clubsOf(this.data, st);
    this.open = true;
    this.el.hidden = false;
    this.focus = 0;
    this.render();
  }

  hide() {
    this.open = false;
    this.el.hidden = true;
  }

  update(inp: Input) {
    if (!this.open) return;
    const d = inp.navX || inp.navY;
    if (d && this.buttons.length) {
      this.focus = (this.focus + d + this.buttons.length) % this.buttons.length;
      this.renderFocus();
    }
    if (inp.firePressed) this.actions[this.focus]?.run();
    else if (inp.backPressed) this.handlers.quit();
  }

  private simulateRound() {
    const st = this.st!;
    finishRound(this.data, st);
    this.handlers.changed(st);
    this.focus = 0;
    this.render();
  }

  /** Jusqu'à la fin, quand le joueur n'a plus de match à jouer. */
  private simulateAll() {
    const st = this.st!;
    while (st.champion === undefined) finishRound(this.data, st);
    this.handlers.changed(st);
    this.focus = 0;
    this.render();
  }

  private renderFocus() {
    this.buttons.forEach((b, i) => b.classList.toggle('focus', i === this.focus));
  }

  private render() {
    const st = this.st!;
    const el = this.el;
    el.innerHTML = '';
    const me = this.clubs[st.human];
    const round = currentRound(st);

    const head = h('header', 'hub-head');
    head.append(arrowButton('Retour à l’écran titre', -1, () => this.handlers.quit()), h('h1', '', st.name), logoCanvas(this.data, me, 32, 'hub-logo'));
    const chip = st.champion !== undefined ? 'Terminé' : round?.name ?? '';
    head.append(h('span', 'hub-round', chip.replace(' · ', ', ')));

    const grid = h('div', 'hub-grid');
    grid.append(this.nextPanel(st, round), this.tablePanel(st), this.resultsPanel(st));

    const foot = h('footer', 'menu-foot');
const keys = h('div', 'keys');
    for (const [key, what] of [
      ['← →', 'Choisir'],
      ['Espace', 'Valider'],
      ['Retour arrière', 'Écran titre, la compétition est gardée'],
    ]) {
      const hint = h('span', 'key-hint');
      hint.append(h('kbd', '', key), what);
      keys.append(hint);
    }
    foot.append(keys);
    el.append(head, grid, foot);
    this.renderFocus();
    // seule la colonne du classement défile jusqu'à l'équipe du joueur
    const tables = el.querySelector<HTMLElement>('.tables');
    const mine = tables?.querySelector<HTMLElement>('.me-row');
    if (tables && mine) tables.scrollTop += mine.getBoundingClientRect().top - tables.getBoundingClientRect().top - tables.clientHeight / 2;
  }

  // ————— prochain match —————

  private nextPanel(st: CompetitionState, round: Round | null) {
    const panel = h('section', 'hub-panel next');
    this.actions = [];
    const f = humanFixture(st);
    if (st.champion !== undefined) {
      const champ = this.clubs[st.champion];
      const mine = st.champion === st.human;
      panel.append(h('h2', '', mine ? 'Champion !' : 'Vainqueur'));
      const big = h('div', 'champion');
      big.append(logoCanvas(this.data, champ, 88, 'champ-logo'), h('div', 'champ-name', champ.name));
      panel.append(big);
      if (st.kind === 'league') {
        const pos = standings(st, st.groups[0]).findIndex((s) => s.team === st.human) + 1;
        panel.append(h('p', 'verdict', mine ? `${this.clubs[st.human].name} remporte le championnat.` : `${this.clubs[st.human].name} termine ${ordinal(pos)}.`));
      } else if (!mine) {
        panel.append(h('p', 'verdict', `${this.clubs[st.human].name} ${this.exitText(st)}.`));
      } else {
        panel.append(h('p', 'verdict', `${this.clubs[st.human].name} remporte ${st.kind === 'euro' ? 'l’Euro' : `la ${st.name}`}.`));
      }
      this.actions.push({ label: 'Nouvelle partie', primary: true, run: () => this.handlers.quit() });
    } else if (f && round) {
      panel.append(h('h2', '', 'Prochain match'));
      panel.append(h('p', 'round-name', round.name.replace(' · ', ', ')));
      panel.append(this.matchup(st, f));
      const neutral = st.kind === 'world' || st.kind === 'euro' || round.name === 'Finale';
      panel.append(h('p', 'venue', neutral ? 'Terrain neutre' : f.home === st.human ? 'À domicile' : 'À l’extérieur'));
      if (round.knockout) panel.append(h('p', 'venue', 'Élimination directe : prolongation et tirs au but si égalité'));
      this.actions.push({ label: 'Jouer le match', primary: true, run: () => this.handlers.play(st) });
      this.actions.push({ label: 'Simuler', run: () => this.simulateRound() });
    } else {
      const out = humanOut(st);
      panel.append(h('h2', '', out ? `Éliminé${this.clubs[st.human].nation ? 'e' : ''}` : 'Qualifié'));
      panel.append(
        h('p', 'verdict', out ? `${this.clubs[st.human].name} ${this.exitText(st)}.` : `${this.clubs[st.human].name} est directement qualifié pour les huitièmes : les barrages se jouent sans lui.`),
      );
      if (out) {
        this.actions.push({ label: 'Voir la fin', primary: true, run: () => this.simulateAll() });
      } else {
        this.actions.push({ label: 'Jouer le tour', primary: true, run: () => this.simulateRound() });
      }
    }
    const row = h('div', 'actions');
    this.buttons = this.actions.map((a, i) => {
      const b = h('button', 'cta', a.label) as HTMLButtonElement;
      b.type = 'button';
      b.addEventListener('click', () => a.run());
      b.addEventListener('pointerenter', () => {
        this.focus = i;
        this.renderFocus();
      });
      row.append(b);
      return b;
    });
    panel.append(row);
    return panel;
  }

  /** « est éliminé en quarts de finale », « ne sort pas de son groupe »… */
  private exitText(st: CompetitionState) {
    const e = this.clubs[st.human].nation ? 'e' : '';
    for (const r of st.rounds) {
      if (!r.knockout) continue;
      const f = r.fixtures.find((x) => x.home === st.human || x.away === st.human);
      if (f && winner(f) !== null && winner(f) !== st.human) {
        return r.name === 'Finale' ? 'perd en finale' : r.name === 'Barrages' ? 'est éliminé en barrages' : `est éliminé${e} en ${r.name.toLowerCase()}`;
      }
    }
    if (st.kind === 'cl') {
      const pos = standings(st, st.groups[0]).findIndex((s) => s.team === st.human) + 1;
      return `termine ${ordinal(pos)} de la phase de ligue et quitte la compétition`;
    }
    return 'ne sort pas de son groupe';
  }

  private matchup(st: CompetitionState, f: Fixture) {
    const box = h('div', 'matchup');
    for (const [t, side] of [
      [f.home, 'home'],
      [f.away, 'away'],
    ] as const) {
      const c = this.clubs[t];
      const team = h('div', `mu-team ${side}${t === st.human ? ' me' : ''}`);
      team.append(logoCanvas(this.data, c, 84, 'mu-logo'), h('div', 'mu-name', c.name));
      box.append(team);
    }
    return box;
  }

  // ————— classement, groupes ou tableau —————

  private tablePanel(st: CompetitionState) {
    const panel = h('section', 'hub-panel tables');
    const koStarted = st.rounds.some((r) => r.knockout);
    if (st.kind === 'league' || (st.kind === 'cl' && !koStarted)) {
      panel.append(h('h2', '', st.kind === 'league' ? 'Classement' : 'Phase de ligue'));
      panel.append(this.table(st, st.groups[0].teams, st.kind === 'cl'));
      if (st.kind === 'cl') {
        const zones = h('p', 'zones');
        zones.append(h('span', 'zq', 'Huitièmes de finale'), h('span', 'zp', 'Barrages'));
        panel.append(zones);
      }
    } else if (!koStarted) {
      panel.append(h('h2', '', 'Groupes'));
      const groups = h('div', 'groups');
      // le groupe du joueur d'abord
      const mine = st.groups.findIndex((g) => g.teams.includes(st.human));
      const order = [mine, ...st.groups.map((_, i) => i).filter((i) => i !== mine)];
      for (const i of order) {
        const g = st.groups[i];
        const box = h('div', 'group');
        box.append(h('h3', '', g.name), this.table(st, g.teams, false, true));
        groups.append(box);
      }
      panel.append(groups);
    } else {
      panel.append(h('h2', '', 'Tableau final'));
      panel.append(this.bracket(st));
    }
    return panel;
  }

  private table(st: CompetitionState, teams: number[], zones: boolean, compact = false) {
    const t = h('table', compact ? 'standings compact' : 'standings');
    const head = h('tr');
    for (const c of compact ? ['', 'Équipe', 'J', '+/-', 'Pts'] : ['', 'Équipe', 'J', 'G', 'N', 'P', '+/-', 'Pts']) head.append(h('th', '', c));
    const thead = h('thead');
    thead.append(head);
    const body = h('tbody');
    const rows = standings(st, { name: '', teams });
    rows.forEach((s, i) => {
      const tr = h('tr');
      if (s.team === st.human) tr.classList.add('me-row');
      // zones : qualifiés directs, barrages (Ligue des champions) ou deux premiers d'un groupe
      if (zones) tr.classList.add(i < 8 ? 'zone-q' : i < 24 ? 'zone-p' : 'zone-out');
      else if (compact) tr.classList.add(i < 2 ? 'zone-q' : 'zone-out');
      const c = this.clubs[s.team];
      const name = h('td', 'team');
      name.append(logoCanvas(this.data, c, 22), h('span', '', c.name));
      const diff = s.gf - s.ga;
      const cells = compact
        ? [String(i + 1), name, String(s.p), (diff > 0 ? '+' : '') + diff, String(s.pts)]
        : [String(i + 1), name, String(s.p), String(s.w), String(s.d), String(s.l), (diff > 0 ? '+' : '') + diff, String(s.pts)];
      for (const v of cells) {
        if (typeof v === 'string') tr.append(h('td', '', v));
        else tr.append(v);
      }
      tr.lastElementChild!.classList.add('pts');
      body.append(tr);
    });
    t.append(thead, body);
    return t;
  }

  private bracket(st: CompetitionState) {
    const box = h('div', 'bracket');
    const played = st.rounds.filter((r) => r.knockout);
    const names = played.map((r) => r.name);
    const upcoming = st.plan.filter((n) => !names.includes(n));
    for (const r of played) {
      const col = h('div', 'bk-col');
      const ties = h('div', 'bk-ties');
      for (const f of r.fixtures) ties.append(this.tie(st, f));
      col.append(h('h3', '', r.name), ties);
      box.append(col);
    }
    for (const n of upcoming) {
      const col = h('div', 'bk-col later');
      col.append(h('h3', '', n), h('p', 'muted', 'À venir'));
      box.append(col);
    }
    return box;
  }

  private tie(st: CompetitionState, f: Fixture) {
    const w = winner(f);
    const box = h('div', 'tie');
    if (f.home === st.human || f.away === st.human) box.classList.add('me');
    for (const [t, g] of [
      [f.home, f.hg],
      [f.away, f.ag],
    ] as const) {
      const row = h('div', 'tie-row');
      if (w !== null && w !== t) row.classList.add('lost');
      const c = this.clubs[t];
      row.append(logoCanvas(this.data, c, 16), h('span', 'tie-name', c.name), h('span', 'tie-score', g === undefined ? '' : String(g)));
      box.append(row);
    }
    if (f.ph !== undefined) box.append(h('div', 'tie-note', `t.a.b. ${f.ph}–${f.pa}`));
    else if (f.et) box.append(h('div', 'tie-note', 'a.p.'));
    return box;
  }

  // ————— résultats —————

  private resultsPanel(st: CompetitionState) {
    const panel = h('section', 'hub-panel results');
    const last = st.rounds[st.current - 1];
    if (last) panel.append(h('h2', '', 'Résultats'), h('p', 'round-name', last.name.replace(' · ', ', ')), this.fixtureList(st, last.fixtures));
    const next = st.champion === undefined ? currentRound(st) : null;
    if (next) panel.append(h('h2', '', 'Au programme'), h('p', 'round-name', next.name.replace(' · ', ', ')), this.fixtureList(st, next.fixtures));
    return panel;
  }

  /** Matchs d'un tour, celui du joueur en tête. */
  private fixtureList(st: CompetitionState, all: Fixture[]) {
    const list = h('ul', 'result-list');
    const mine = (f: Fixture) => Number(f.home === st.human || f.away === st.human);
    const fixtures = all.slice().sort((a, b) => mine(b) - mine(a));
    for (const f of fixtures) {
      const li = h('li', mine(f) ? 'me' : '');
      const home = this.clubs[f.home];
      const away = this.clubs[f.away];
      const hn = h('span', 'r-home');
      hn.append(h('span', '', home.name), logoCanvas(this.data, home, 16));
      const an = h('span', 'r-away');
      an.append(logoCanvas(this.data, away, 16), h('span', '', away.name));
      li.append(hn, h('span', 'r-score', scoreText(f)), an);
      list.append(li);
    }
    return list;
  }
}
