/** Dispositif et style de jeu de chaque équipe, déduits des caractéristiques de ses joueurs. */

import type { Club, PlayerInfo } from './data';
import type { Role } from './entities';
import { clamp } from './math';

export interface Slot {
  role: Role;
  /** poste, vu de son propre but : x de 0 à 1, profondeur d */
  x: number;
  d: number;
  /** décalage de profondeur quand l'équipe a le ballon : négatif pour une sentinelle, positif pour un joueur offensif */
  push: number;
  /** avant-centre : il joue sur l'épaule du dernier défenseur */
  tip?: boolean;
}

export type Shape = '4-4-2' | '4-3-3' | '4-2-3-1' | '5-3-2';

const slot = (role: Role, x: number, d: number, push = 0, tip = false): Slot => ({ role, x, d, push, tip });

// L'ordre des joueurs est le même partout : gardien, arrière gauche, deux centraux, arrière droit, milieu gauche,
// deux milieux centraux, milieu droit, deux attaquants.
export const SHAPES: Record<Shape, Slot[]> = {
  '4-4-2': [
    slot('GK', 0.5, 0.02),
    slot('DEF', 0.14, 0.2, 0.14),
    slot('DEF', 0.38, 0.16),
    slot('DEF', 0.62, 0.16),
    slot('DEF', 0.86, 0.2, 0.14),
    slot('MID', 0.14, 0.42, 0.07),
    slot('MID', 0.38, 0.37, -0.03),
    slot('MID', 0.62, 0.37, 0.03),
    slot('MID', 0.86, 0.42, 0.07),
    slot('FWD', 0.4, 0.6),
    slot('FWD', 0.6, 0.62, 0, true),
  ],
  '4-3-3': [
    slot('GK', 0.5, 0.02),
    slot('DEF', 0.14, 0.2, 0.14),
    slot('DEF', 0.38, 0.16),
    slot('DEF', 0.62, 0.16),
    slot('DEF', 0.86, 0.2, 0.14),
    slot('MID', 0.13, 0.5, 0.11),
    slot('MID', 0.5, 0.33, -0.06),
    slot('MID', 0.7, 0.39, 0.03),
    slot('MID', 0.87, 0.5, 0.11),
    slot('FWD', 0.5, 0.61, 0, true),
    slot('MID', 0.3, 0.4, 0.05),
  ],
  '4-2-3-1': [
    slot('GK', 0.5, 0.02),
    slot('DEF', 0.14, 0.2, 0.14),
    slot('DEF', 0.38, 0.16),
    slot('DEF', 0.62, 0.16),
    slot('DEF', 0.86, 0.2, 0.14),
    slot('MID', 0.14, 0.46, 0.09),
    slot('MID', 0.38, 0.34, -0.06),
    slot('MID', 0.62, 0.34, -0.02),
    slot('MID', 0.86, 0.46, 0.09),
    slot('FWD', 0.5, 0.62, 0, true),
    slot('MID', 0.5, 0.45, 0.1),
  ],
  '5-3-2': [
    slot('GK', 0.5, 0.02),
    slot('DEF', 0.1, 0.23, 0.18),
    slot('DEF', 0.3, 0.16),
    slot('DEF', 0.7, 0.16),
    slot('DEF', 0.9, 0.23, 0.18),
    slot('MID', 0.27, 0.4, 0.04),
    slot('DEF', 0.5, 0.15),
    slot('MID', 0.5, 0.35, -0.04),
    slot('MID', 0.73, 0.4, 0.04),
    slot('FWD', 0.4, 0.58),
    slot('FWD', 0.6, 0.61, 0, true),
  ],
};

export interface Tactics {
  shape: Shape;
  /** de -1 à 1 : jeu direct ou jeu de possession */
  poss: number;
  /** de -1 à 1 : attendre dans son camp ou presser haut */
  press: number;
  /** de -1 à 1 : ligne défensive basse ou haute */
  line: number;
  label: string;
}

/** Style d'un club, le même à chaque match. Les repères sont la moyenne et l'écart type des 303 équipes. */
export function clubTactics(c: Club): Tactics {
  const p = c.players;
  const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const avg = (who: number[], ...keys: (keyof PlayerInfo)[]) =>
    who.reduce((s, i) => s + keys.reduce((t, k) => t + (p[i][k] as number), 0), 0) / (who.length * keys.length);
  const skill = avg(all, 'pas', 'tec', 'pac');

  const poss = (avg(all, 'pas', 'tec', 'dec') - avg(all, 'pac', 'sta', 'str') + 0.48) / 0.7;
  const press = (avg([5, 6, 7, 8, 9, 10], 'sta', 'tck') - 0.5 * skill - 4.5) / 0.76;
  const line = (avg([2, 3], 'pac', 'acc') - 0.5 * skill - 6.06) / 1.03;

  // le dispositif met en valeur les joueurs qui sortent du lot
  const wings = (avg([5, 8], 'dri', 'pac', 'fin') - avg([9, 10], 'fin', 'pac', 'str') + 0.14) / 1.11;
  const playmaker = (avg([10], 'pas', 'tec', 'dec') - avg([10], 'fin', 'str') + 1.31) / 1.72;
  const strikers = (avg([9, 10], 'fin', 'str') - avg([5, 6, 7, 8], 'pas', 'tec') + 0.11) / 1.37;
  const backs =
    (avg([1, 4], 'dri', 'pas', 'pac') - avg([5, 8], 'dri', 'pas', 'pac') + avg([2, 3, 6], 'tck', 'str') - avg(all, 'tck', 'str') - 1.07) / 1.2;
  const fit: [Shape, number][] = [
    ['4-3-3', wings + 0.15],
    ['4-2-3-1', playmaker + 0.15],
    ['4-4-2', strikers],
    ['5-3-2', backs - 0.35],
  ];
  const shape = fit.reduce((a, b) => (b[1] > a[1] ? b : a))[0];

  const label = Math.max(poss, press, -poss) < 0.6 ? 'équilibré' : press > Math.abs(poss) ? 'pressing haut' : poss > 0 ? 'possession' : 'jeu direct';
  const unit = (v: number) => clamp(v / 1.6, -1, 1);
  return { shape, poss: unit(poss), press: unit(press), line: unit(line), label };
}
