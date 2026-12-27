// Gardien qui monte, frappe enroulée et niveaux de difficulté.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, loadRaw } from './build.mjs';

const { clubsFrom, difficulty, giveBall, GOAL_W, M, PITCH_H, PITCH_W, put, scene, TUNING } = await import(await compile('scenes.ts', 'regles'));
const clubs = clubsFrom(loadRaw());
const run = (m, n, stop = () => false) => {
  for (let i = 0; i < n && !stop(); i++) m.update(1 / 60);
};

function corner(seed, side, [mine, theirs], clock) {
  const { m } = scene(clubs[2], clubs[3], seed, { spectator: true });
  const [t, o] = side === 'A' ? [m.teamA, m.teamB] : [m.teamB, m.teamA];
  [t.score, o.score] = [mine, theirs];
  m.clock = clock * TUNING.matchSeconds;
  m.startRestart('corner', t, 4, t.targetGoalY - t.forward * 4);
  return { m, t, o };
}

test('mené d’un but à la fin, le gardien monte, dans les deux sens', () => {
  for (const side of ['A', 'B']) {
    const { m, t } = corner(1, side, [0, 1], 0.96);
    assert.ok(t.keeper.up);
    run(m, 700, () => m.state !== 'restart');
    assert.equal(m.state, 'play');
    assert.ok(Math.abs(t.keeper.y - t.targetGoalY) < 16 * M, 'arrivé dans la surface avant la frappe');
  }
});

test('sinon il garde son but', () => {
  for (const [score, clock] of [[[0, 1], 0.8], [[1, 1], 0.96], [[2, 1], 0.96], [[0, 2], 0.96]]) assert.ok(!corner(1, 'A', score, clock).t.keeper.up);
});

test('il rentre dans son but quand l’action est finie', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const { m, t, o } = corner(seed, 'A', [0, 1], 0.95);
    // du temps pour voir le retour
    m.clock = 0;
    run(m, 700, () => m.state !== 'restart');
    if (m.state === 'play') giveBall(m, o.players[5]);
    run(m, 60 * 30, () => !t.keeper.up);
    assert.ok(!t.keeper.up, `graine ${seed}`);
  }
});

test('un six mètres le ramène aussitôt', () => {
  const { m, t } = corner(1, 'A', [0, 1], 0.96);
  m.startRestart('goalkick', t, PITCH_W / 2 + 80, PITCH_H - 90);
  assert.ok(!t.keeper.up && Math.abs(t.keeper.y - t.ownGoalY) < 2 * M);
});

test('la frappe enroulée revient vers le cadre, quel que soit le côté', () => {
  for (const [team, off] of [['teamA', -8], ['teamA', 8], ['teamB', -8], ['teamB', 8]]) {
    let inside = 0;
    for (let seed = 0; seed < 30; seed++) {
      const { m } = scene(clubs[0], clubs[1], seed, { spectator: true });
      const t = m[team];
      const p = t.players[9];
      const gy = t.targetGoalY;
      for (const q of t.opponent.players) put(q, 30, PITCH_H / 2);
      put(p, PITCH_W / 2 + off * M, gy - t.forward * 18 * M);
      giveBall(m, p);
      m.curl(p);
      const b = m.ball;
      const straight = b.x + (b.vx / b.vy) * (gy - b.y);
      run(m, 120, () => Math.abs(b.y - gy) < 12 || m.state !== 'play');
      assert.ok((b.x - straight) * off > 0, 'le ballon tourne vers l’intérieur');
      if (Math.abs(b.x - PITCH_W / 2) < GOAL_W / 2) inside++;
    }
    assert.ok(inside >= 15, `${team} ${off} : ${inside} cadrées sur 30`);
  }
});

test('la difficulté ne change que l’adversaire du joueur', () => {
  const { m } = scene(clubs[0], clubs[1], 1);
  const watch = scene(clubs[0], clubs[1], 1, { spectator: true }).m;
  const speeds = [0, 1, 2].map((rank) => {
    difficulty.rank = rank;
    return [m.teamA, m.teamB, watch.teamA, watch.teamB].map((t) => t.players[9].topSpeed);
  });
  difficulty.rank = 1;
  assert.ok(speeds[0][1] < speeds[1][1] && speeds[1][1] < speeds[2][1]);
  for (const i of [0, 2, 3]) assert.ok(speeds[0][i] === speeds[1][i] && speeds[1][i] === speeds[2][i]);
});
