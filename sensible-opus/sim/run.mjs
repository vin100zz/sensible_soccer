// Joue une série de matchs entre ordinateurs et résume ce qui s'y passe.
//   npm run sim -- --matchs 120 --graine 1 --sortie avant.json
//   npm run sim -- --contre avant.json      compare aux mêmes affiches jouées avant un réglage
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { compile, loadRaw } from './build.mjs';

if (!isMainThread) {
  const { clubsFrom, play } = await import(workerData.engine);
  const clubs = clubsFrom(loadRaw());
  parentPort.on('message', (f) => parentPort.postMessage(play(clubs[f.home], clubs[f.away], f.seed)));
} else {
  const { values: o } = parseArgs({ options: { matchs: { type: 'string', default: '120' }, graine: { type: 'string', default: '1' }, sortie: { type: 'string' }, contre: { type: 'string' } } });
  const before = o.contre && JSON.parse(readFileSync(o.contre, 'utf8'));
  const engine = await compile('play.ts', `run-${process.pid}`);
  const { clubsFrom, fixtures } = await import(engine);
  const list = fixtures(clubsFrom(loadRaw()), before ? before.length : Number(o.matchs), before ? Math.floor(before[0].seed / 1000) : Number(o.graine));
  const results = [];
  let next = 0;
  // la moitié des cœurs : la machine reste utilisable
  const workers = Math.min(list.length, Math.max(1, Math.floor(availableParallelism() / 2)));
  await Promise.all(
    Array.from({ length: workers }, () =>
      new Promise((done, fail) => {
        const w = new Worker(new URL(import.meta.url), { workerData: { engine } });
        const feed = () => (next < list.length ? w.postMessage(list[next++]) : w.terminate().then(done));
        w.on('message', (r) => {
          results.push(r);
          feed();
        });
        w.on('error', fail);
        feed();
      }),
    ),
  );
  // le dossier compilé ne sert qu'à cette commande
  rmSync(new URL('.', engine), { recursive: true, force: true });
  results.sort((a, b) => a.seed - b.seed);
  if (o.sortie) writeFileSync(o.sortie, JSON.stringify(results));
  report(results, before);
}

/** Moyenne par match et marge d'erreur (95 %). */
function mean(results, f) {
  const v = results.map(f);
  const avg = v.reduce((s, x) => s + x, 0) / v.length;
  return [avg, 1.96 * Math.sqrt(v.reduce((s, x) => s + (x - avg) ** 2, 0) / Math.max(1, v.length - 1) / v.length)];
}

function report(now, before) {
  const all = before ? [...now, ...before] : now;
  const kinds = [...new Set(all.flatMap((r) => Object.keys(r.counts)))].sort();
  const rows = [
    ['nuls', (r) => +(r.score[0] === r.score[1])],
    ['écart de buts', (r) => Math.abs(r.score[0] - r.score[1])],
    ['passes réussies (%)', (r) => (100 * (r.counts.received ?? 0)) / Math.max(1, r.counts.pass ?? 0)],
    ...kinds.map((k) => [k, (r) => r.counts[k] ?? 0]),
  ];
  const cell = ([a, e]) => `${a.toFixed(2)} ± ${e.toFixed(2)}`.padStart(17);
  console.log(`${now.length} matchs, moyennes par match`);
  if (before) console.log(''.padEnd(40) + 'avant'.padStart(17) + 'après'.padStart(17));
  for (const [name, f] of rows) console.log(name.padEnd(40) + (before ? cell(mean(before, f)) : '') + cell(mean(now, f)));
}
