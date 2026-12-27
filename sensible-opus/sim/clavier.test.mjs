// Gestes du joueur : passe, tir, lob et centre avec un seul bouton.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, loadRaw } from './build.mjs';

const { clubsFrom, giveBall, GOAL_W, M, PITCH_W, press, put, scene } = await import(await compile('scenes.ts', 'clavier'));
const clubs = clubsFrom(loadRaw());

/** Porteur à (x, y) mètres de l'axe et de la ligne de but, gardien adverse avancé de out mètres. */
function attack(seed, x, y, out) {
  const s = scene(clubs[0], clubs[1], seed);
  const { m } = s;
  const p = m.teamA.players[9];
  put(p, PITCH_W / 2 + x * M, y * M);
  put(m.teamB.keeper, PITCH_W / 2, out * M);
  giveBall(m, p);
  const seen = [];
  m.onEvent = (kind, team, detail) => team === m.teamA && seen.push(`${kind} ${detail}`.trim());
  return { ...s, p, seen };
}

test('tir dosé face à un gardien sorti : lob', () => {
  const { m, input, seen } = attack(1, 2, 20, 8);
  press(m, input, 0.3, 0, -1);
  assert.deepEqual(seen, ['shot d’un lob']);
  assert.ok(m.ball.vz > 150);
});

test('un lob du joueur entre souvent', () => {
  let goals = 0;
  for (let i = 0; i < 40; i++) {
    const { m, input } = attack(100 + i, 2, 20, 8);
    press(m, input, 0.3, 0, -1);
    for (let k = 0; k < 180 && m.state === 'play'; k++) m.update(1 / 60);
    goals += m.teamA.score;
  }
  assert.ok(goals >= 12 && goals < 40, `${goals} buts sur 40`);
});

test('tir appuyé, ou gardien sur sa ligne : frappe normale', () => {
  for (const [hold, out] of [[0.6, 8], [0.3, 1]]) {
    const { m, input, seen } = attack(2, 2, 20, out);
    press(m, input, hold, 0, -1);
    assert.deepEqual(seen, ['shot']);
  }
});

test('appui long depuis l’aile : centre levé vers la surface', () => {
  for (const side of [-1, 1]) {
    const { m, input, seen } = attack(3, side * 27, 12, 1);
    const mate = m.teamA.players[10];
    put(mate, PITCH_W / 2, 10 * M);
    press(m, input, 0.35, 0, -1);
    assert.deepEqual(seen, ['pass levée']);
    assert.equal(m.passTarget?.team, m.teamA);
    assert.ok(m.ball.vx * side < 0 && m.ball.vz > 100);
  }
});

test('la charge choisit le poteau du centre', () => {
  const land = (hold) => {
    const { m, input } = attack(4, 27, 12, 1);
    m.teamA.players.forEach((q, i) => i !== 9 && put(q, PITCH_W / 2, 90 * M));
    press(m, input, hold, 0, -1);
    const b = m.ball;
    // le ballon reste en l'air 2 vz / g : point de chute approché
    return b.x + (b.vx * 2 * b.vz) / 560;
  };
  assert.ok(land(0.2) > PITCH_W / 2 && land(0.6) < PITCH_W / 2);
});

test('sur l’aile, un appui bref reste une passe et une flèche en arrière ne centre pas', () => {
  const short = attack(5, 27, 12, 1);
  put(short.m.teamA.players[10], PITCH_W / 2 + 27 * M, 6 * M);
  press(short.m, short.input, 0.06, 0, -1);
  assert.deepEqual(short.seen, ['pass']);
  const back = attack(5, 27, 12, 1);
  press(back.m, back.input, 0.35, 0, 1);
  assert.ok(!back.seen.includes('pass levée'));
});

test('dans l’axe, un appui long tire toujours', () => {
  const { m, input, seen } = attack(6, 12, 14, 1);
  press(m, input, 0.35, -0.6, -0.8);
  assert.deepEqual(seen, ['shot']);
  assert.ok(Math.abs(m.ball.x - PITCH_W / 2) < 14 * M && GOAL_W > 0);
});
