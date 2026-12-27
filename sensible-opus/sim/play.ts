/** Matchs entre ordinateurs joués sans affichage, avec un tirage au sort reproductible. Compilé par build.mjs. */

import type { Club, League } from '../src/data';
import { Input } from '../src/input';
import { Match, type MatchOptions } from '../src/match';

const STEP = 1 / 60;

// la tenue des joueurs se peint dans un canvas : ici, personne ne la regarde
const brush = new Proxy({}, { get: (_, k) => (k === 'createImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => {}), set: () => true });
Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => brush }) } });

/** Remplace le hasard du jeu par une suite fixée par la graine (mulberry32). */
export function seedRandom(seed: number) {
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Manette immobile ; les tests y écrivent les touches voulues. */
export function idleInput(): Input {
  return Object.assign(Object.create(Input.prototype) as Input, { dx: 0, dy: 0, fireDown: false, firePressed: false, fireReleased: false, backPressed: false, navX: 0, navY: 0 });
}

export function clubsFrom(raw: { teams: Omit<Club, 'index' | 'league'>[]; leagues: League[] }): Club[] {
  const clubs: Club[] = raw.teams.map((t, i) => ({ ...t, index: i, league: 0 }));
  raw.leagues.forEach((l, li) => l.teams.forEach((i) => (clubs[i].league = li)));
  return clubs;
}

/** Affiches tirées au sort, toujours les mêmes pour une même graine. */
export function fixtures(clubs: Club[], n: number, seed: number): { home: number; away: number; seed: number }[] {
  seedRandom(seed);
  const pick = () => Math.floor(Math.random() * clubs.length);
  return Array.from({ length: n }, (_, i) => {
    const home = pick();
    let away = pick();
    while (away === home) away = pick();
    return { home, away, seed: seed * 1000 + i };
  });
}

export interface Result {
  home: string;
  away: string;
  seed: number;
  score: [number, number];
  goals: { name: string; minute: number }[];
  /** nombre de faits de jeu par genre, puis buts et tirs par manière */
  counts: Record<string, number>;
  /** tirs au but réussis, s'il a fallu une séance */
  pens?: [number, number];
  /** part du temps où l'équipe à domicile maîtrise le ballon */
  possession: number;
}

export function play(a: Club, b: Club, seed: number, opts: MatchOptions = {}): Result {
  seedRandom(seed);
  const m = new Match(idleInput(), a, b, { ...opts, spectator: true });
  const counts: Record<string, number> = {};
  const add = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  m.onEvent = (kind, _team, detail) => {
    add(kind);
    if (detail) add(`${kind} ${detail}`);
  };
  let ours = 0;
  let total = 0;
  for (let i = 0; m.state !== 'end'; i++) {
    if (i > 200000) throw new Error(`Match bloqué : ${a.name} – ${b.name}, graine ${seed}`);
    m.update(STEP);
    if (m.state !== 'play') continue;
    total++;
    if (m.control === m.teamA) ours++;
  }
  if (!Number.isFinite(m.ball.x + m.ball.y + m.ball.z)) throw new Error(`Ballon perdu : graine ${seed}`);
  const made = (shots: boolean[]) => shots.filter(Boolean).length;
  const pens: [number, number] | undefined = m.pens ? [made(m.pens.a), made(m.pens.b)] : undefined;
  return { home: a.name, away: b.name, seed, score: [m.teamA.score, m.teamB.score], goals: m.goals.map(({ name, minute }) => ({ name, minute })), counts, pens, possession: ours / total };
}
