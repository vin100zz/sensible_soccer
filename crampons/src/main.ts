import { loadAtlas, loadImage } from './assets';
import { TUNING } from './config';
import { loadData } from './data';
import { Input } from './input';
import { Match } from './match';
import { Menu } from './menu';
import { Renderer } from './render';
import { restoreTuning, TuningPanel } from './tuning';

const STEP = 1 / 60;

async function boot() {
  restoreTuning();
  const fonts = Promise.all([document.fonts.load('40px "Lilita One"'), document.fonts.load('800 16px Nunito')]);
  const [atlas, data] = await Promise.all([
    loadAtlas(),
    loadData(loadImage),
    Promise.race([fonts, new Promise((r) => setTimeout(r, 1500))]),
  ]);

  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const input = new Input();
  const renderer = new Renderer(canvas, atlas, data);
  const panel = new TuningPanel(document.getElementById('tuning')!);
  let match: Match | null = null;
  const menu = new Menu(document.getElementById('menu')!, data, atlas, (a, b) => {
    match = new Match(input, atlas, a, b);
    canvas.focus();
  });
  // dans une page intégrée, le clavier n'arrive qu'une fois la page activée
  canvas.addEventListener('pointerdown', () => window.focus());
  window.focus();

  const step = () => {
    input.update(STEP);
    if (menu.open || !match) {
      menu.update(input);
      return;
    }
    if (match.state === 'end' && match.stateT > 1) {
      if (input.firePressed) match.startMatch();
      else if (input.backPressed) {
        match = null;
        menu.show();
        return;
      }
    }
    match.update(STEP);
  };

  // simulation à pas fixe, affichage à chaque image
  let last = performance.now();
  let acc = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!panel.open) {
      acc += dt;
      while (acc >= STEP) {
        step();
        acc -= STEP;
      }
    }
    renderer.draw(menu.open ? null : match, panel.open ? 0 : dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // accès pour le débogage depuis la console : crampons.step(60) avance d'une seconde
  (window as unknown as { crampons: unknown }).crampons = {
    get match() {
      return match;
    },
    menu,
    input,
    data,
    TUNING,
    step(n: number) {
      for (let i = 0; i < n; i++) step();
      renderer.draw(match, STEP * n);
    },
  };
}

boot().catch((e) => {
  document.body.textContent = `Impossible de démarrer : ${e instanceof Error ? e.message : e}`;
});
