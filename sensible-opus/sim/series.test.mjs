// Une petite série de matchs entiers reste plausible. Pour mesurer un réglage, voir run.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, loadRaw } from './build.mjs';

const { clubsFrom, fixtures, play } = await import(await compile('play.ts', 'series'));
const clubs = clubsFrom(loadRaw());

test('séries de matchs plausibles', () => {
  const list = fixtures(clubs, 20, 9).map((f) => play(clubs[f.home], clubs[f.away], f.seed));
  const goals = list.reduce((s, r) => s + r.score[0] + r.score[1], 0) / list.length;
  assert.ok(goals > 1.5 && goals < 7, `${goals} buts par match`);
  assert.ok(list.every((r) => r.possession > 0.1 && r.possession < 0.9));
});
