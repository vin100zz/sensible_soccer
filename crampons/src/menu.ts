import type { Atlas } from './assets';
import { Club, clubRatings, drawLogo, GameData, Kit } from './data';
import type { Input } from './input';
import { hexToRgb, luminance, paintAtlas, pickAwayKit, pickKeeperColor } from './kits';

const STORAGE_KEY = 'crampons.clubs';
const POS_LABEL: Record<string, string> = { GK: 'G', DL: 'DG', DC: 'DC', DR: 'DD', ML: 'MG', MC: 'MC', MR: 'MD', ST: 'BU' };

interface Side {
  league: number;
  /** rang du club dans son championnat */
  slot: number;
  el: HTMLElement;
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

/** Écran « Choisis ton équipe » : le joueur 1 puis l'ordinateur, puis coup d'envoi. */
export class Menu {
  open = true;
  private sides: Side[];
  private active = 0;
  private kickoffBtn: HTMLButtonElement;

  constructor(
    private el: HTMLElement,
    private data: GameData,
    private atlas: Atlas,
    private onStart: (a: Club, b: Club) => void,
  ) {
    const saved = this.restore();
    this.sides = [0, 1].map((i) => ({ league: saved[i].league, slot: saved[i].slot, el: h('section', 'card') }));
    this.kickoffBtn = h('button', 'kickoff', "Coup d'envoi !") as HTMLButtonElement;
    this.kickoffBtn.type = 'button';
    this.kickoffBtn.addEventListener('click', () => this.start());
    this.build();
    this.render();
  }

  private restore(): { league: number; slot: number }[] {
    const def = [
      { league: 0, slot: 0 },
      { league: 0, slot: 1 },
    ];
    try {
      const ids = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as string[];
      return def.map((d, i) => {
        const c = this.data.clubs.find((x) => x.id === ids[i]);
        if (!c) return d;
        return { league: c.league, slot: this.data.leagues[c.league].teams.indexOf(c.index) };
      });
    } catch {
      return def;
    }
  }

  private club(i: number): Club {
    const s = this.sides[i];
    const l = this.data.leagues[s.league];
    return this.data.clubs[l.teams[s.slot]];
  }

  show() {
    this.open = true;
    this.el.hidden = false;
    this.render();
  }

  private start() {
    const a = this.club(0);
    const b = this.club(1);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([a.id, b.id]));
    } catch {
      // pas de mémoire : on reprendra les clubs par défaut
    }
    this.open = false;
    this.el.hidden = true;
    this.active = 0;
    this.onStart(a, b);
  }

  private moveClub(i: number, d: number) {
    const s = this.sides[i];
    const n = this.data.leagues[s.league].teams.length;
    s.slot = (s.slot + d + n) % n;
    this.active = i;
    this.render();
  }

  private moveLeague(i: number, d: number) {
    const s = this.sides[i];
    const n = this.data.leagues.length;
    s.league = (s.league + d + n) % n;
    s.slot = 0;
    this.active = i;
    this.render();
  }

  /** Clavier et manette : ←/→ club, ↑/↓ championnat, Espace valider, Retour arrière revenir. */
  update(inp: Input) {
    if (!this.open) return;
    if (inp.navX) this.moveClub(this.active, inp.navX);
    if (inp.navY) this.moveLeague(this.active, inp.navY);
    if (inp.firePressed) {
      if (this.active === 0) {
        this.active = 1;
        this.render();
      } else {
        this.start();
      }
    }
    if (inp.backPressed && this.active === 1) {
      this.active = 0;
      this.render();
    }
  }

  private build() {
    const el = this.el;
    el.innerHTML = '';
    const head = h('header', 'menu-head');
    head.append(h('h1', '', 'Choisis ton équipe'), h('span', 'chip', 'Match amical'));
    const cards = h('div', 'cards');
    this.sides.forEach((s, i) => {
      s.el.addEventListener('click', () => {
        if (this.active !== i) {
          this.active = i;
          this.render();
        }
      });
      cards.append(s.el);
      if (i === 0) cards.append(h('div', 'vs', 'VS'));
    });
    const foot = h('footer', 'menu-foot');
    const help = h(
      'p',
      'menu-help',
      '←/→ : club · ↑/↓ : championnat · Espace : valider · Retour arrière : revenir au joueur 1',
    );
    foot.append(help, this.kickoffBtn);
    const credit = h('p', 'menu-credit', 'Clubs, écussons, tenues et joueurs : données de fmastra.');
    el.append(head, cards, foot, credit);
  }

  private kitFor(i: number): { kit: Kit; keeper: string } {
    const a = this.club(0);
    const home = a.home;
    const kit = i === 0 ? home : pickAwayKit(home, this.club(1));
    return { kit, keeper: pickKeeperColor([kit.colors[0], kit.shorts]) };
  }

  private render() {
    this.sides.forEach((s, i) => this.renderCard(s, i));
    this.kickoffBtn.classList.toggle('ready', this.active === 1);
  }

  private renderCard(s: Side, i: number) {
    const club = this.club(i);
    const league = this.data.leagues[s.league];
    const { kit, keeper } = this.kitFor(i);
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
    leagueRow.append(
      arrowButton('Championnat précédent', -1, () => this.moveLeague(i, -1)),
      h('span', 'league', `${league.name} · ${league.country}`),
      arrowButton('Championnat suivant', 1, () => this.moveLeague(i, 1)),
    );

    const body = h('div', 'card-body');
    const kitBox = h('div', 'kit-box');
    const prev = arrowButton('Club précédent', -1, () => this.moveClub(i, -1));
    prev.classList.add('club-prev');
    kitBox.append(h('div', 'turf'), this.kitCanvas(kit, keeper, club), prev);

    const info = h('div', 'info');
    const nameRow = h('div', 'name-row');
    const logo = document.createElement('canvas');
    logo.className = 'logo';
    logo.width = logo.height = 112;
    drawLogo(logo.getContext('2d')!, this.data, club, 0, 0, 112);
    const next = arrowButton('Club suivant', 1, () => this.moveClub(i, 1));
    nameRow.append(logo, h('div', 'club-name', club.name), next);
    const sub = h('div', 'club-sub', [club.city, club.stadium].filter(Boolean).join(' · '));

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
    info.append(nameRow, sub, stats);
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

  private kitCanvas(kit: Kit, keeper: string, club: Club) {
    const frame = 'v0_down';
    const painted = paintAtlas(this.atlas, kit, keeper, [frame]);
    const f = this.atlas.frames[frame];
    const scale = 2.4;
    const c = document.createElement('canvas');
    c.className = 'kit';
    c.width = Math.round(f.w * scale);
    c.height = Math.round(f.h * scale);
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(painted, f.x, f.y, f.w, f.h, 0, 0, c.width, c.height);
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', `Tenue de ${club.name}`);
    return c;
  }
}
