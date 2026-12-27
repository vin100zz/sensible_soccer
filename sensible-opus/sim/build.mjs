// Compile le moteur du jeu pour Node, sans écran, dans node_modules/.sim (jamais versionné).
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Rend l'adresse du module compilé. Un nom par usage : deux commandes lancées ensemble ne se gênent pas. */
export async function compile(entry, name) {
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    build: { ssr: `sim/${entry}`, outDir: `node_modules/.sim/${name}`, emptyOutDir: true, rollupOptions: { output: { entryFileNames: 'main.mjs' } } },
  });
  return pathToFileURL(`${root}/node_modules/.sim/${name}/main.mjs`).href;
}

export const loadRaw = () => JSON.parse(readFileSync(`${root}/public/teams.json`, 'utf8'));
