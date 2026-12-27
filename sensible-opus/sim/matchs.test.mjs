// Matchs entiers entre ordinateurs : ils vont au bout et se rejouent à l'identique.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, loadRaw } from './build.mjs';

const { clubsFrom, play, scene, TUNING } = await import(await compile('scenes.ts', 'matchs'));
const clubs = clubsFrom(loadRaw());

test('même graine, même match', () => {
  assert.deepEqual(play(clubs[0], clubs[1], 7), play(clubs[0], clubs[1], 7));
  assert.notDeepEqual(play(clubs[0], clubs[1], 7), play(clubs[0], clubs[1], 8));
});

test('élimination directe : les tirs au but désignent un vainqueur, sans joueur au clavier', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const { m } = scene(clubs[2 * seed], clubs[2 * seed + 1], seed, { spectator: true, knockout: true });
    // fin de prolongation sur un nul : séance de tirs au but
    m.extraTime = true;
    m.clock = (4 / 3) * TUNING.matchSeconds - 1;
    m.teamA.score = m.teamB.score = 1;
    for (let i = 0; i < 60 * 300 && m.state !== 'end'; i++) m.update(1 / 60);
    assert.equal(m.state, 'end');
    const made = (shots) => shots.filter(Boolean).length;
    if (m.teamA.score === m.teamB.score) assert.notEqual(made(m.pens.a), made(m.pens.b));
  }
});
