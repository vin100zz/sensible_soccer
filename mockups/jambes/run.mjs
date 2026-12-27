import { spawn, execSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
const { createServer } = await import('file:///C:/V/playground/sensible/sensible-opus/node_modules/vite/dist/node/index.js');
const root = path.resolve('.'); const jobs = process.argv.slice(2); let left = jobs.length; let ok;
const done = new Promise((r) => (ok = r));
const s = await createServer({ root, configFile: false, cacheDir: path.join(root, '.vite'), server: { port: 5199, strictPort: true, hmr: false, watch: null }, plugins: [{ name: 's', configureServer(v) { v.middlewares.use('/save', (q, r) => { const n = path.basename(new URL(q.url, 'http://x').searchParams.get('name')); const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { const d = Buffer.concat(b); if (n.startsWith('fini_') || n === 'scout.json' ) { if (n === 'scout.json') fs.writeFileSync('out/' + n, d); left--; } else if (n === 'erreur.txt') { console.log(d.toString()); left--; } else { fs.writeFileSync('out/' + n, d); console.log(n, d.length); } r.end('ok'); if (left <= 0) ok(); }); }); } }] });
await s.listen();
const kids = jobs.map((j, i) => spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--no-first-run', '--window-size=1600,1000', `--user-data-dir=${root}/../prof/${i}`, `http://localhost:5199/film.html?${j}`], { stdio: 'ignore' }));
await Promise.race([done, new Promise((r) => setTimeout(() => { console.log('délai dépassé', left); r(); }, 100000))]);
for (const k of kids) try { execSync(`taskkill /PID ${k.pid} /T /F`, { stdio: 'ignore' }); } catch {}
process.exit(0);
