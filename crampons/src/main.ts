import { loadAtlas } from './assets';
import { TUNING } from './config';
import { Input } from './input';
import { Match } from './match';
import { Renderer } from './render';
import { restoreTuning, TuningPanel } from './tuning';

const STEP = 1 / 60;

async function boot() {
  restoreTuning();
  const fonts = Promise.all([document.fonts.load('40px "Lilita One"'), document.fonts.load('800 16px Nunito')]);
  const [atlas] = await Promise.all([loadAtlas(), Promise.race([fonts, new Promise((r) => setTimeout(r, 1500))])]);

  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const input = new Input();
  const match = new Match(input);
  const renderer = new Renderer(canvas, atlas);
  const panel = new TuningPanel(document.getElementById('tuning')!);
  // dans une page intégrée, le clavier n'arrive qu'une fois la page activée
  canvas.addEventListener('pointerdown', () => window.focus());
  window.focus();

  // simulation à pas fixe, affichage à chaque image
  let last = performance.now();
  let acc = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!panel.open) {
      acc += dt;
      while (acc >= STEP) {
        input.update();
        match.update(STEP);
        acc -= STEP;
      }
    }
    renderer.draw(match, panel.open ? 0 : dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // accès pour le débogage depuis la console : crampons.step(60) avance d'une seconde
  const step = (n: number) => {
    for (let i = 0; i < n; i++) {
      input.update();
      match.update(STEP);
    }
    renderer.draw(match, STEP * n);
  };
  (window as unknown as { crampons: unknown }).crampons = { match, input, step, TUNING };
}

boot().catch((e) => {
  document.body.textContent = `Impossible de démarrer : ${e instanceof Error ? e.message : e}`;
});
