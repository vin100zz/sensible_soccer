/** Clubs, sélections et joueurs réels, extraits des données de fmastra par tools/build_teams.py. */

export interface PlayerInfo {
  name: string;
  full: string;
  num: number;
  /** poste dans le 4-4-2 : GK, DL, DC, DR, ML, MC, MR, ST */
  pos: string;
  nat: string;
  /** niveau actuel (échelle Football Manager, jusqu'à 200) */
  ca: number;
  /** taille en cm */
  h: number;
  // caractéristiques de 1 à 20
  pac: number;
  acc: number;
  dri: number;
  fir: number;
  pas: number;
  dec: number;
  fin: number;
  lon: number;
  tck: number;
  str: number;
  tec: number;
  agi: number;
  sta: number;
  ref: number;
  han: number;
  one: number;
  kic: number;
}

export interface Kit {
  /** motif du maillot, numérotation des tenues de fmastra (1 = uni) */
  pattern: number;
  /** couleurs principale, secondaire et troisième du maillot */
  colors: [string, string, string];
  shorts: string;
  socks: string;
}

export interface Club {
  id: string;
  name: string;
  full: string;
  code: string;
  city: string;
  stadium: string;
  rep: number;
  home: Kit;
  away: Kit | null;
  players: PlayerInfo[];
  /** remplaçants, six au plus ; quelques petites sélections n'en ont pas */
  bench: PlayerInfo[];
  logo: boolean;
  /** coefficient UEFA (somme des cinq dernières saisons), 0 pour une sélection */
  coef?: number;
  /** sélection nationale : code FIFA, confédération et rang au classement FIFA */
  nation?: string;
  fed?: string;
  fifaRank?: number;
  /** rang dans la liste, donc dans la planche des écussons */
  index: number;
  league: number;
}

/** Groupe d'équipes du menu : un championnat, les autres clubs européens ou les sélections d'une confédération. */
export interface League {
  name: string;
  country: string;
  kind: 'league' | 'clubs' | 'nations';
  fed?: string;
  teams: number[];
}

/** Participants retenus d'une compétition, du mieux classé au moins bien classé. */
export interface CompetitionEntry {
  name: string;
  teams: number[];
}

export interface GameData {
  leagues: League[];
  clubs: Club[];
  competitions: { cl: CompetitionEntry; world: CompetitionEntry; euro: CompetitionEntry };
  logos: HTMLImageElement;
  logoSize: number;
  logoCols: number;
}

export async function loadData(loadImage: (src: string) => Promise<HTMLImageElement>): Promise<GameData> {
  const [raw, logos] = await Promise.all([
    fetch('./teams.json').then(
      (r) =>
        r.json() as Promise<{
          leagues: League[];
          teams: Omit<Club, 'index' | 'league'>[];
          competitions: GameData['competitions'];
          logoSize: number;
          logoCols: number;
        }>,
    ),
    loadImage('./logos.webp'),
  ]);
  const clubs: Club[] = raw.teams.map((t, i) => ({ ...t, index: i, league: 0 }));
  raw.leagues.forEach((l, li) => l.teams.forEach((i) => (clubs[i].league = li)));
  return { leagues: raw.leagues, clubs, competitions: raw.competitions, logos, logoSize: raw.logoSize, logoCols: raw.logoCols };
}

/** Dessine l'écusson d'un club dans un carré de côté size. */
export function drawLogo(ctx: CanvasRenderingContext2D, data: GameData, club: Club, x: number, y: number, size: number) {
  if (!club.logo) return;
  const s = data.logoSize;
  const sx = (club.index % data.logoCols) * s;
  const sy = Math.floor(club.index / data.logoCols) * s;
  ctx.drawImage(data.logos, sx, sy, s, s, x, y, size, size);
}

/** Notes de 1 à 5 pour l'écran de choix : attaque, milieu, défense, vitesse. */
export function clubRatings(c: Club): { label: string; value: number }[] {
  const avg = (ps: PlayerInfo[], f: (p: PlayerInfo) => number) => ps.reduce((s, p) => s + f(p), 0) / Math.max(1, ps.length);
  const of = (...pos: string[]) => c.players.filter((p) => pos.includes(p.pos));
  const att = avg(of('ST', 'ML', 'MR'), (p) => (p.fin * 2 + p.dri + p.tec + p.ca / 10) / 5);
  const mid = avg(of('MC', 'ML', 'MR'), (p) => (p.pas * 2 + p.tec + p.dec + p.ca / 10) / 5);
  const def = avg(of('DL', 'DC', 'DR', 'GK'), (p) => (p.pos === 'GK' ? (p.ref + p.han + p.one) / 3 : (p.tck * 2 + p.str + p.dec) / 4) * 0.8 + p.ca / 50);
  const spd = avg(c.players.filter((p) => p.pos !== 'GK'), (p) => (p.pac + p.acc) / 2);
  // moyennes de 10.5 à 16.5 sur les clubs retenus : de 1 à 5 points
  const toBar = (v: number) => Math.max(1, Math.min(5, Math.round((v - 9.5) / 1.4)));
  return [
    { label: 'ATTAQUE', value: toBar(att) },
    { label: 'MILIEU', value: toBar(mid) },
    { label: 'DÉFENSE', value: toBar(def) },
    { label: 'VITESSE', value: toBar(spd) },
  ];
}

/** Moyenne du niveau des onze, pour classer les clubs. */
export function clubLevel(c: Club) {
  return c.players.reduce((s, p) => s + p.ca, 0) / c.players.length;
}

/** Ligne sous le nom : ville et stade d'un club, confédération et rang FIFA d'une sélection. */
export function clubSubtitle(c: Club) {
  if (c.nation) return `Sélection nationale · ${c.fifaRank === 1 ? '1er' : `${c.fifaRank}e`} au classement FIFA`;
  return [c.city, c.stadium].filter(Boolean).join(' · ');
}
