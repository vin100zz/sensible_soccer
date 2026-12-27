import { difficulty, LEVELS, NORMAL, TUNING, TUNING_DEFAULTS, TUNING_SPEC, TuningKey } from './config';

// à changer quand l'échelle du jeu change : d'anciens réglages n'auraient plus de sens
const STORAGE_KEY = 'sensible-opus.tuning.2';

const LEVEL_KEY = 'sensible-opus.level';

/** Change la difficulté, tout de suite et pour les prochains matchs. */
export function setDifficulty(rank: number) {
  difficulty.rank = (rank + LEVELS.length) % LEVELS.length;
  try {
    localStorage.setItem(LEVEL_KEY, String(difficulty.rank));
  } catch {
    // pas grave : on repartira du niveau normal
  }
}

/** Réglages sauvegardés dans le navigateur, s'il y en a. */
export function restoreTuning() {
  try {
    const rank = Number(localStorage.getItem(LEVEL_KEY) ?? NORMAL);
    if (LEVELS[rank]) difficulty.rank = rank;
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Record<TuningKey, number>>;
    for (const { key } of TUNING_SPEC) {
      if (typeof saved[key] === 'number') TUNING[key] = saved[key]!;
    }
  } catch {
    // stockage indisponible : on garde les valeurs par défaut
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(TUNING));
  } catch {
    // pas grave : les réglages ne survivront pas au rechargement
  }
}

/** Panneau de réglages en direct, ouvert avec Échap (le jeu est alors en pause). */
export class TuningPanel {
  open = false;

  /** changed : la difficulté vient d'être choisie ici */
  constructor(
    private el: HTMLElement,
    private changed: () => void,
  ) {
    this.build();
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape') this.toggle();
    });
  }

  toggle() {
    this.open = !this.open;
    // la difficulté a pu changer sur l'écran titre
    if (this.open) this.build();
    this.el.hidden = !this.open;
  }

  private build() {
    const el = this.el;
    el.innerHTML = '';
    const h = document.createElement('h2');
    h.textContent = 'Réglages';
    const p = document.createElement('p');
    p.textContent = 'Le jeu est en pause. Chaque changement s’applique tout de suite.';
    const resume = document.createElement('button');
    resume.type = 'button';
    resume.className = 'resume';
    resume.innerHTML = '<kbd>Échap</kbd> Reprendre';
    resume.addEventListener('click', () => this.toggle());
    const levels = document.createElement('div');
    levels.className = 'levels';
    levels.setAttribute('role', 'radiogroup');
    levels.setAttribute('aria-label', 'Difficulté');
    LEVELS.forEach((l, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = l.name;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(i === difficulty.rank));
      b.addEventListener('click', () => {
        setDifficulty(i);
        [...levels.children].forEach((c, k) => c.setAttribute('aria-checked', String(k === i)));
        this.changed();
      });
      levels.append(b);
    });
    const title = document.createElement('h3');
    title.textContent = 'Difficulté';
    el.append(h, p, resume, title, levels);

    for (const spec of TUNING_SPEC) {
      const label = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = spec.label;
      const out = document.createElement('output');
      const input = document.createElement('input');
      const fill = () => input.style.setProperty('--fill', `${((Number(input.value) - spec.min) / (spec.max - spec.min)) * 100}%`);
      input.type = 'range';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      input.value = String(TUNING[spec.key]);
      out.textContent = String(TUNING[spec.key]);
      fill();
      input.addEventListener('input', () => {
        TUNING[spec.key] = Number(input.value);
        out.textContent = input.value;
        fill();
        save();
      });
      label.append(name, out, input);
      el.append(label);
    }

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Valeurs par défaut';
    reset.addEventListener('click', () => {
      Object.assign(TUNING, TUNING_DEFAULTS);
      save();
      this.build();
    });
    el.append(reset);
  }
}
