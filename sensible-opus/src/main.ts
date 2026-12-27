import { loadAtlas, loadImage } from './assets';
import { TUNING } from './config';
import { clubsOf, CompetitionState, currentRound, finishRound, humanFixture, loadCompetition, saveCompetition } from './competition';
import { loadData } from './data';
import { Hub } from './hub';
import { Input } from './input';
import { Match } from './match';
import { Menu } from './menu';
import { Renderer } from './render';
import { migrateStorage } from './storage';
import { restoreTuning, TuningPanel } from './tuning';

const STEP = 1 / 60;

async function boot() {
  migrateStorage();
  restoreTuning();
  const fonts = Promise.all([...['800 40px "Bricolage Grotesque"', '500 16px "Instrument Sans"', '600 16px "Instrument Sans"'].map((f) => document.fonts.load(f))]);
  const [atlas, data] = await Promise.all([
    loadAtlas(),
    loadData(loadImage),
    Promise.race([fonts, new Promise((r) => setTimeout(r, 1500))]),
  ]);

  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const input = new Input();
  const renderer = new Renderer(canvas, atlas, data);
  const panel = new TuningPanel(document.getElementById('tuning')!, () => menu.refreshTitle());
  let match: Match | null = null;
  /** compétition en cours : celle du match joué, ou celle de l'écran de compétition */
  let comp: CompetitionState | null = loadCompetition(data);

  const hub = new Hub(document.getElementById('hub')!, data, {
    play: (st) => {
      const f = humanFixture(st)!;
      const round = currentRound(st)!;
      const clubs = clubsOf(data, st);
      const home = f.home === st.human;
      const neutral = st.kind === 'world' || st.kind === 'euro' || round.name === 'Finale';
      hub.hide();
      match = new Match(input, clubs[st.human], clubs[home ? f.away : f.home], {
        competition: true,
        label: `${st.name} · ${round.name}`,
        knockout: round.knockout,
        humanAway: !home && !neutral,
      });
      canvas.focus();
    },
    changed: (st) => saveCompetition(st),
    quit: () => {
      if (comp && comp.champion !== undefined) {
        comp = null;
        saveCompetition(null);
      }
      hub.hide();
      menu.showTitle();
    },
  });

  const menu = new Menu(document.getElementById('menu')!, data, {
    friendly: (a, b, spectator) => {
      match = new Match(input, a, b, { spectator });
      canvas.focus();
    },
    competition: (st) => {
      comp = st;
      saveCompetition(st);
      hub.show(st);
    },
    resume: () => {
      if (comp) hub.show(comp);
      else menu.showTitle();
    },
    saved: () => comp,
  });

  /** Fin d'un match de compétition : le score va dans le calendrier, les autres matchs du tour sont simulés. */
  const recordMatch = (m: Match) => {
    const st = comp!;
    const f = humanFixture(st)!;
    const home = f.home === st.human;
    const [mine, theirs] = [m.teamA.score, m.teamB.score];
    f.hg = home ? mine : theirs;
    f.ag = home ? theirs : mine;
    f.et = m.extraTime || undefined;
    if (m.pens) {
      const pa = m.pens.a.filter(Boolean).length;
      const pb = m.pens.b.filter(Boolean).length;
      f.ph = home ? pa : pb;
      f.pa = home ? pb : pa;
    }
    finishRound(data, st);
    saveCompetition(st);
  };

  // dans une page intégrée, le clavier n'arrive qu'une fois la page activée
  canvas.addEventListener('pointerdown', () => window.focus());
  window.focus();

  const step = () => {
    input.update(STEP);
    if (menu.open) {
      menu.update(input);
      return;
    }
    if (hub.open) {
      hub.update(input);
      return;
    }
    if (!match) return;
    // un match qu'on regarde se quitte à tout moment
    if (match.opts.spectator && input.backPressed) {
      match = null;
      menu.show();
      return;
    }
    if (match.opts.competition) {
      if (match.endReady && input.firePressed) {
        recordMatch(match);
        match = null;
        hub.show(comp!);
        return;
      }
    } else if (match.endReady) {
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
    renderer.draw(menu.open || hub.open ? null : match, panel.open ? 0 : dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // accès pour le débogage depuis la console : sensibleOpus.step(60) avance d'une seconde
  (window as unknown as { sensibleOpus: unknown }).sensibleOpus = {
    get match() {
      return match;
    },
    menu,
    hub,
    get comp() {
      return comp;
    },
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
