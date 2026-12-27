/** Situations de jeu posées à la main, pour les tests. */

import { difficulty, GOAL_W, M, PITCH_H, PITCH_W, TUNING } from '../src/config';
import type { Club } from '../src/data';
import type { Player } from '../src/entities';
import { Match, type MatchOptions } from '../src/match';
import { idleInput, seedRandom } from './play';

export { clubsFrom, fixtures, play, seedRandom } from './play';
export { difficulty, GOAL_W, M, PITCH_H, PITCH_W, TUNING };

export const STEP = 1 / 60;

/** Match en jeu ; l'équipe A attaque vers le haut (y = 0). Les adversaires sont rangés loin de l'action, gardien compris si on veut. */
export function scene(a: Club, b: Club, seed: number, opts: MatchOptions = {}) {
  seedRandom(seed);
  const input = idleInput();
  const m = new Match(input, a, b, opts);
  for (let i = 0; i < 600 && m.state !== 'play'; i++) m.update(STEP);
  m.dead = null;
  m.teamB.players.forEach((p, i) => i && put(p, 40 + i * 20, PITCH_H - 60));
  return { m, input };
}

/** Pose un joueur, x et y en pixels du terrain. */
export function put(p: Player, x: number, y: number) {
  Object.assign(p, { x, y, vx: 0, vy: 0, touchCooldown: 0 });
  p.setState('run');
}

export function giveBall(m: Match, p: Player) {
  m.ball.place(p.x, p.y);
  m.ball.dribbler = m.ball.lastTouch = p;
  m.control = p.team;
  if (m.human && p.team.human) m.human = p;
}

/** Appui sur le bouton tenu pendant une durée, puis relâché ; rend la main juste après la frappe. */
export function press(m: Match, input: ReturnType<typeof idleInput>, seconds: number, dx: number, dy: number) {
  Object.assign(input, { dx, dy, fireDown: true, firePressed: true });
  Object.defineProperty(input, 'moving', { value: true, configurable: true });
  m.update(STEP);
  input.firePressed = false;
  for (let t = STEP; t < seconds; t += STEP) m.update(STEP);
  input.fireReleased = true;
  m.update(STEP);
  Object.assign(input, { dx: 0, dy: 0, fireDown: false, fireReleased: false });
  Object.defineProperty(input, 'moving', { value: false, configurable: true });
}
