/**
 * Compétitions : championnat national, Ligue des champions, Coupe du monde et Euro.
 *
 * Formats repris de fmastra :
 * - championnat : tous les clubs du championnat, matchs aller-retour (ou aller simple), 3 points la victoire ;
 * - Ligue des champions : 36 clubs en quatre chapeaux, phase de ligue de 8 matchs (deux adversaires de chaque
 *   chapeau, un à domicile et un à l'extérieur), les 8 premiers en huitièmes, du 9e au 24e en barrages,
 *   puis huitièmes, quarts, demies et finale ;
 * - Coupe du monde : 32 sélections, 8 groupes de 4 tirés par chapeaux, les deux premiers en huitièmes ;
 * - Euro : 16 sélections, 4 groupes de 4, les deux premiers en quarts.
 * Les tours à élimination directe se jouent en un match, prolongation puis tirs au but en cas d'égalité.
 *
 * Le joueur dispute les matchs de son équipe ; les autres sont simulés d'après le niveau des onze.
 */
import { Club, clubLevel, GameData, PlayerInfo } from './data';

export type CompKind = 'league' | 'cl' | 'world' | 'euro';

export interface Fixture {
  /** rangs dans CompetitionState.teams */
  home: number;
  away: number;
  hg?: number;
  ag?: number;
  /** prolongation jouée */
  et?: boolean;
  /** tirs au but réussis par chaque équipe */
  ph?: number;
  pa?: number;
}

export interface Round {
  name: string;
  /** court, pour le tableau d'affichage */
  short: string;
  knockout: boolean;
  fixtures: Fixture[];
}

export interface Group {
  name: string;
  teams: number[];
}

export interface CompetitionState {
  v: 1;
  kind: CompKind;
  name: string;
  /** identifiants des équipes engagées */
  teams: string[];
  human: number;
  groups: Group[];
  rounds: Round[];
  /** prochain tour à jouer */
  current: number;
  /** aller simple pour un championnat */
  single?: boolean;
  champion?: number;
  /** tours à élimination directe prévus, pour l'affichage */
  plan: string[];
}

export interface Standing {
  team: number;
  p: number;
  w: number;
  d: number;
  l: number;
  gf: number;
  ga: number;
  pts: number;
}

export const COMP_NAMES: Record<CompKind, string> = {
  league: 'Championnat',
  cl: 'Ligue des champions',
  world: 'Coupe du monde',
  euro: 'Euro',
};

const STORAGE_KEY = 'sensible-opus.competition';
const GROUP_LETTERS = 'ABCDEFGH';

function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Tirage de Poisson, pour les buts des matchs simulés. */
function poisson(lambda: number) {
  const l = Math.exp(-lambda);
  let k = 0;
  let p = Math.random();
  while (p > l) {
    k++;
    p *= Math.random();
  }
  return k;
}

const KO_NAMES: Record<number, [string, string]> = {
  2: ['Finale', 'Finale'],
  4: ['Demi-finales', 'Demie'],
  8: ['Quarts de finale', 'Quart'],
  16: ['Huitièmes de finale', '8e'],
};

// ————— participants —————

/** Les équipes que le joueur peut prendre pour une compétition. */
export function eligibleGroups(data: GameData, kind: CompKind): number[] {
  return data.leagues
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => {
      if (kind === 'league') return l.kind === 'league';
      if (kind === 'cl') return l.kind !== 'nations';
      if (kind === 'euro') return l.kind === 'nations' && l.fed === 'Europe';
      return l.kind === 'nations';
    })
    .map(({ i }) => i);
}

/**
 * Participants d'une compétition, rangés du mieux classé au moins bien classé. Une équipe choisie qui n'est pas
 * qualifiée prend la place de la moins bien classée (de sa confédération pour la Coupe du monde).
 */
export function participants(data: GameData, kind: CompKind, human: Club): { teams: Club[]; replaced: Club | null } {
  if (kind === 'league') {
    return { teams: data.leagues[human.league].teams.map((i) => data.clubs[i]), replaced: null };
  }
  const teams = data.competitions[kind].teams.map((i) => data.clubs[i]);
  if (teams.includes(human)) return { teams, replaced: null };
  let out = teams.length - 1;
  if (kind === 'world') {
    const same = teams.map((t, i) => ({ t, i })).filter(({ t }) => t.fed === human.fed);
    if (same.length) out = same[same.length - 1].i;
  }
  const replaced = teams[out];
  const next = teams.slice();
  next[out] = human;
  return { teams: next, replaced };
}

// ————— création —————

export function createCompetition(data: GameData, kind: CompKind, human: Club, single = false): CompetitionState {
  const teams = participants(data, kind, human).teams;
  const st: CompetitionState = {
    v: 1,
    kind,
    name: kind === 'league' ? data.leagues[human.league].name : COMP_NAMES[kind],
    teams: teams.map((t) => t.id),
    human: teams.indexOf(human),
    groups: [],
    rounds: [],
    current: 0,
    plan: [],
  };
  const all = teams.map((_, i) => i);
  if (kind === 'league') {
    st.single = single;
    st.groups = [{ name: st.name, teams: all }];
    st.rounds = roundRobin(shuffle(all.slice()), !single).map((fixtures, i, a) => ({
      name: `Journée ${i + 1} sur ${a.length}`,
      short: `J${i + 1}`,
      knockout: false,
      fixtures,
    }));
  } else if (kind === 'cl') {
    st.groups = [{ name: 'Phase de ligue', teams: all }];
    st.rounds = leaguePhase(all).map((fixtures, i) => ({
      name: `Phase de ligue · ${i + 1}${i ? 'e' : 're'} journée`,
      short: `J${i + 1}`,
      knockout: false,
      fixtures,
    }));
    st.plan = ['Barrages', 'Huitièmes de finale', 'Quarts de finale', 'Demi-finales', 'Finale'];
  } else {
    const n = kind === 'world' ? 8 : 4;
    st.groups = drawGroups(teams, n);
    for (let md = 0; md < 3; md++) {
      const fixtures: Fixture[] = [];
      for (const g of st.groups) {
        const [a, b, c, d] = g.teams;
        const pairs = [
          [
            [a, b],
            [c, d],
          ],
          [
            [a, c],
            [d, b],
          ],
          [
            [d, a],
            [b, c],
          ],
        ][md];
        for (const [h, w] of pairs) fixtures.push({ home: h, away: w });
      }
      st.rounds.push({ name: `Phase de groupes · ${md + 1}${md ? 'e' : 're'} journée`, short: `Gr. J${md + 1}`, knockout: false, fixtures });
    }
    st.plan = kind === 'world' ? ['Huitièmes de finale', 'Quarts de finale', 'Demi-finales', 'Finale'] : ['Quarts de finale', 'Demi-finales', 'Finale'];
  }
  return st;
}

/** Calendrier d'un championnat par la méthode du cercle ; la phase retour inverse les terrains. */
function roundRobin(order: number[], double: boolean): Fixture[][] {
  const t = order.slice();
  if (t.length % 2) t.push(-1);
  const n = t.length;
  const rounds: Fixture[][] = [];
  for (let r = 0; r < n - 1; r++) {
    const fixtures: Fixture[] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = t[i];
      const b = t[n - 1 - i];
      if (a < 0 || b < 0) continue;
      // on alterne les terrains d'un tour à l'autre
      fixtures.push((r + i) % 2 ? { home: a, away: b } : { home: b, away: a });
    }
    rounds.push(fixtures);
    t.splice(1, 0, t.pop()!);
  }
  if (!double) return rounds;
  return [...rounds, ...rounds.map((fs) => fs.map((f) => ({ home: f.away, away: f.home })))];
}

/**
 * Phase de ligue : quatre chapeaux de 9 dans l'ordre des coefficients ; chaque club reçoit un adversaire de chaque
 * chapeau et se déplace chez un autre. Les 144 matchs sont ensuite répartis en 8 journées.
 */
function leaguePhase(all: number[]): Fixture[][] {
  const size = all.length / 4;
  for (let attempt = 0; attempt < 400; attempt++) {
    const pots = [0, 1, 2, 3].map((p) => shuffle(all.slice(p * size, (p + 1) * size)));
    const games: Fixture[] = [];
    for (let p = 0; p < 4; p++) {
      // dans son chapeau : un cycle, chacun reçoit le suivant
      for (let i = 0; i < size; i++) games.push({ home: pots[p][i], away: pots[p][(i + 1) % size] });
      for (let q = p + 1; q < 4; q++) {
        const a = 1 + Math.floor(Math.random() * (size - 1));
        let b = Math.floor(Math.random() * size);
        if (b === a) b = 0;
        for (let i = 0; i < size; i++) {
          games.push({ home: pots[p][i], away: pots[q][(i + a) % size] });
          games.push({ home: pots[q][(i + b) % size], away: pots[p][i] });
        }
      }
    }
    // pas deux fois le même adversaire
    const seen = new Set<string>();
    if (games.some((g) => {
      const k = g.home < g.away ? `${g.home}-${g.away}` : `${g.away}-${g.home}`;
      if (seen.has(k)) return true;
      seen.add(k);
      return false;
    })) continue;
    const days = splitMatchdays(games, all.length, 8);
    if (days) return days;
  }
  // repli, jamais atteint en pratique : huit tours d'un championnat
  return roundRobin(shuffle(all.slice()), false).slice(0, 8);
}

/** Répartit des matchs en journées où chaque équipe joue une fois (couplages parfaits successifs). */
function splitMatchdays(games: Fixture[], teams: number, days: number): Fixture[][] | null {
  let left = games.slice();
  const out: Fixture[][] = [];
  for (let d = 0; d < days; d++) {
    const day = perfectMatching(left, teams);
    if (!day) return null;
    out.push(day);
    const used = new Set(day);
    left = left.filter((g) => !used.has(g));
  }
  return out;
}

function perfectMatching(games: Fixture[], teams: number): Fixture[] | null {
  const by: Fixture[][] = Array.from({ length: teams }, () => []);
  for (const g of games) {
    by[g.home].push(g);
    by[g.away].push(g);
  }
  for (const l of by) shuffle(l);
  const busy = new Array<boolean>(teams).fill(false);
  const chosen: Fixture[] = [];
  let budget = 20000;
  const solve = (): boolean => {
    if (--budget < 0) return false;
    // l'équipe libre qui a le moins de matchs possibles
    let pick = -1;
    let best = Infinity;
    for (let t = 0; t < teams; t++) {
      if (busy[t]) continue;
      const n = by[t].filter((g) => !busy[g.home === t ? g.away : g.home]).length;
      if (n < best) {
        best = n;
        pick = t;
      }
    }
    if (pick < 0) return true;
    if (best === 0) return false;
    for (const g of by[pick]) {
      const o = g.home === pick ? g.away : g.home;
      if (busy[o]) continue;
      busy[pick] = busy[o] = true;
      chosen.push(g);
      if (solve()) return true;
      chosen.pop();
      busy[pick] = busy[o] = false;
    }
    return false;
  };
  return solve() ? chosen.slice() : null;
}

/** Tirage des groupes par chapeaux, en évitant deux sélections d'une même confédération (deux européennes au plus). */
function drawGroups(teams: Club[], n: number): Group[] {
  const idx = teams.map((_, i) => i);
  for (let attempt = 0; attempt < 500; attempt++) {
    const groups: number[][] = Array.from({ length: n }, () => []);
    let ok = true;
    for (let pot = 0; pot < 4 && ok; pot++) {
      const potTeams = shuffle(idx.slice(pot * n, (pot + 1) * n));
      for (const t of potTeams) {
        const fed = teams[t].fed;
        const room = groups.filter((g) => g.length === pot && (n === 4 || g.filter((o) => teams[o].fed === fed).length < (fed === 'Europe' ? 2 : 1)));
        if (!room.length) {
          ok = false;
          break;
        }
        room[Math.floor(Math.random() * room.length)].push(t);
      }
    }
    if (ok) return groups.map((g, i) => ({ name: `Groupe ${GROUP_LETTERS[i]}`, teams: g }));
  }
  return Array.from({ length: n }, (_, i) => ({ name: `Groupe ${GROUP_LETTERS[i]}`, teams: [i, n + i, 2 * n + i, 3 * n + i] }));
}

// ————— classements —————

export function standings(st: CompetitionState, group: Group): Standing[] {
  const rows = new Map<number, Standing>(group.teams.map((t) => [t, { team: t, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }]));
  for (const r of st.rounds) {
    if (r.knockout) continue;
    for (const f of r.fixtures) {
      if (f.hg === undefined || f.ag === undefined) continue;
      const h = rows.get(f.home);
      const a = rows.get(f.away);
      if (!h || !a) continue;
      for (const [s, gf, ga] of [
        [h, f.hg, f.ag],
        [a, f.ag, f.hg],
      ] as const) {
        s.p++;
        s.gf += gf;
        s.ga += ga;
        if (gf > ga) {
          s.w++;
          s.pts += 3;
        } else if (gf === ga) {
          s.d++;
          s.pts += 1;
        } else s.l++;
      }
    }
  }
  return [...rows.values()].sort((x, y) => y.pts - x.pts || y.gf - y.ga - (x.gf - x.ga) || y.gf - x.gf || x.team - y.team);
}

// ————— déroulement —————

export function clubsOf(data: GameData, st: CompetitionState): Club[] {
  const byId = new Map(data.clubs.map((c) => [c.id, c]));
  return st.teams.map((id) => byId.get(id)!);
}

const involves = (f: Fixture, t: number) => f.home === t || f.away === t;

export function currentRound(st: CompetitionState): Round | null {
  return st.rounds[st.current] ?? null;
}

/** Le match du joueur dans le tour à venir, s'il est encore en course. */
export function humanFixture(st: CompetitionState): Fixture | null {
  const r = currentRound(st);
  return r?.fixtures.find((f) => involves(f, st.human)) ?? null;
}

export function winner(f: Fixture): number | null {
  if (f.hg === undefined || f.ag === undefined) return null;
  if (f.hg !== f.ag) return f.hg > f.ag ? f.home : f.away;
  if (f.ph !== undefined && f.pa !== undefined) return f.ph > f.pa ? f.home : f.away;
  return null;
}

/** Joue les matchs restants du tour (simulés), puis prépare le suivant. */
export function finishRound(data: GameData, st: CompetitionState) {
  const r = currentRound(st);
  if (!r) return;
  const clubs = clubsOf(data, st);
  // les tournois de sélections et la finale de la Ligue des champions se jouent sur terrain neutre
  const neutral = st.kind === 'world' || st.kind === 'euro' || r.name === 'Finale';
  for (const f of r.fixtures) if (f.hg === undefined) simulate(f, clubs, r.knockout, neutral);
  st.current++;
  if (st.current >= st.rounds.length) nextStage(st);
}

/** Simule un match d'après le niveau des onze ; un match à élimination directe va jusqu'aux tirs au but. */
export function simulate(f: Fixture, clubs: Club[], knockout: boolean, neutral = knockout) {
  const a = clubs[f.home];
  const b = clubs[f.away];
  // écart de niveau moyen des onze (échelle Football Manager) : 30 points font environ 2,5 buts contre 0,7
  const diff = Math.max(-45, Math.min(45, clubLevel(a) - clubLevel(b)));
  const home = neutral ? 1 : 1.12;
  const la = 1.3 * Math.exp(0.021 * diff) * home;
  const lb = (1.3 * Math.exp(-0.021 * diff)) / home;
  f.hg = poisson(la);
  f.ag = poisson(lb);
  if (knockout && f.hg === f.ag) {
    f.et = true;
    f.hg += poisson(la / 3);
    f.ag += poisson(lb / 3);
    if (f.hg === f.ag) {
      const s = shootout(a.players, b.players);
      f.ph = s.a.filter(Boolean).length;
      f.pa = s.b.filter(Boolean).length;
    }
  }
}

export interface Shootout {
  a: boolean[];
  b: boolean[];
  takersA: string[];
  takersB: string[];
}

/** Ordre des tireurs : les joueurs de champ, des meilleurs finisseurs aux moins bons. */
export function penaltyOrder<T extends PlayerInfo>(ps: T[]): T[] {
  return ps.filter((p) => p.pos !== 'GK').sort((x, y) => y.fin + y.tec - (x.fin + x.tec));
}

/** La séance est-elle jouée ? Cinq tirs chacun (l'issue peut être acquise avant), puis mort subite. */
export function shootoutDecided(a: boolean[], b: boolean[]): boolean {
  const sa = a.filter(Boolean).length;
  const sb = b.filter(Boolean).length;
  if (a.length <= 5 && b.length <= 5) return sa + (5 - a.length) < sb || sb + (5 - b.length) < sa;
  return a.length === b.length && sa !== sb;
}

/** Tirs au but simulés ; réussite selon la finition du tireur et le gardien adverse. A tire en premier. */
export function shootout(a: PlayerInfo[], b: PlayerInfo[]): Shootout {
  const keeper = (ps: PlayerInfo[]) => ps.find((p) => p.pos === 'GK') ?? ps[0];
  const ta = penaltyOrder(a);
  const tb = penaltyOrder(b);
  const ka = keeper(a);
  const kb = keeper(b);
  const chance = (p: PlayerInfo, k: PlayerInfo) => 0.76 + 0.012 * (p.fin - 12) + 0.006 * (p.tec - 12) - (0.012 * (k.ref + k.one - 24)) / 2;
  const res: Shootout = { a: [], b: [], takersA: [], takersB: [] };
  for (let i = 0; i < 40 && !shootoutDecided(res.a, res.b); i++) {
    const pa = ta[i % ta.length];
    res.takersA.push(pa.name);
    res.a.push(Math.random() < chance(pa, kb));
    if (shootoutDecided(res.a, res.b)) break;
    const pb = tb[i % tb.length];
    res.takersB.push(pb.name);
    res.b.push(Math.random() < chance(pb, ka));
  }
  return res;
}

/** Après la dernière journée d'une phase ou le dernier match d'un tour, le tour suivant (ou le vainqueur). */
function nextStage(st: CompetitionState) {
  const last = st.rounds[st.rounds.length - 1];
  if (st.kind === 'league') {
    st.champion = standings(st, st.groups[0])[0].team;
    return;
  }
  const ko = (teams: number[], name?: string): Round => {
    const [full, short] = KO_NAMES[teams.length] ?? [name ?? 'Barrages', 'Barr.'];
    const fixtures: Fixture[] = [];
    for (let i = 0; i < teams.length; i += 2) fixtures.push({ home: teams[i], away: teams[i + 1] });
    return { name: name ?? full, short: name ? 'Barr.' : short, knockout: true, fixtures };
  };
  if (!last.knockout) {
    if (st.kind === 'cl') {
      const table = standings(st, st.groups[0]).map((s) => s.team);
      // barrages : 9e contre 24e, 10e contre 23e… ; le vainqueur affronte en huitième le club classé de 1 à 8
      const playoff: number[] = [];
      for (let k = 1; k <= 8; k++) playoff.push(table[8 + k - 1], table[25 - k - 1]);
      st.rounds.push(ko(playoff, 'Barrages'));
      return;
    }
    const tables = st.groups.map((g) => standings(st, g).map((s) => s.team));
    const pairs: number[] = [];
    const n = tables.length;
    // 1A-2B, 1C-2D… puis 1B-2A, 1D-2C… : deux qualifiés d'un même groupe ne se croisent qu'en finale
    for (let i = 0; i < n; i += 2) pairs.push(tables[i][0], tables[i + 1][1]);
    for (let i = 0; i < n; i += 2) pairs.push(tables[i + 1][0], tables[i][1]);
    st.rounds.push(ko(pairs));
    return;
  }
  const winners = last.fixtures.map((f) => winner(f)!);
  if (winners.length === 1) {
    st.champion = winners[0];
    return;
  }
  if (last.name === 'Barrages') {
    const table = standings(st, st.groups[0]).map((s) => s.team);
    // huitièmes : le 1er contre le vainqueur 16e-17e … le 8e contre le vainqueur 9e-24e ; tableau 1-8, 4-5, 2-7, 3-6
    const vs = (k: number) => [table[k - 1], winners[8 - k]];
    st.rounds.push(ko([1, 8, 4, 5, 2, 7, 3, 6].flatMap(vs)));
    return;
  }
  st.rounds.push(ko(winners));
}

/** L'équipe du joueur est-elle éliminée ? (battue en élimination directe ou non qualifiée après les groupes) */
export function humanOut(st: CompetitionState): boolean {
  if (st.kind === 'league') return false;
  const first = st.rounds.findIndex((r) => r.knockout);
  if (first < 0) return false;
  for (const r of st.rounds.slice(first)) {
    const f = r.fixtures.find((x) => involves(x, st.human));
    const w = f && winner(f);
    if (w !== null && w !== undefined && w !== st.human) return true;
  }
  if (st.rounds[first].fixtures.some((f) => involves(f, st.human))) return false;
  // en Ligue des champions, les huit premiers attendent les huitièmes
  if (st.kind === 'cl') return !standings(st, st.groups[0]).slice(0, 8).some((s) => s.team === st.human);
  return true;
}

// ————— sauvegarde —————

export function saveCompetition(st: CompetitionState | null) {
  try {
    if (st) localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // pas de mémoire : la compétition ne survivra pas au rechargement
  }
}

export function loadCompetition(data: GameData): CompetitionState | null {
  try {
    const st = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as CompetitionState | null;
    if (!st || st.v !== 1) return null;
    const ids = new Set(data.clubs.map((c) => c.id));
    if (!st.teams.every((id) => ids.has(id))) return null;
    return st;
  } catch {
    return null;
  }
}
