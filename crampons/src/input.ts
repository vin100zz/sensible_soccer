// Clavier (positions physiques : ZQSD sur AZERTY = WASD sur QWERTY) et première manette.
const LEFT = ['ArrowLeft', 'KeyA'];
const RIGHT = ['ArrowRight', 'KeyD'];
const UP = ['ArrowUp', 'KeyW'];
const DOWN = ['ArrowDown', 'KeyS'];
const FIRE = ['Space', 'KeyK', 'Enter'];
const CAPTURED = new Set([...LEFT, ...RIGHT, ...UP, ...DOWN, ...FIRE]);

export class Input {
  dx = 0;
  dy = 0;
  fireDown = false;
  firePressed = false;
  fireReleased = false;
  private keys = new Set<string>();
  private prevFire = false;
  /** appui relâché avant le pas suivant : compté quand même une fois */
  private fireLatch = false;

  constructor() {
    addEventListener('keydown', (e) => {
      if (CAPTURED.has(e.code)) e.preventDefault();
      if (FIRE.includes(e.code) && !e.repeat) this.fireLatch = true;
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  private any(codes: string[]) {
    return codes.some((c) => this.keys.has(c));
  }

  /** Appelé à chaque pas de simulation : calcule direction et fronts du bouton. */
  update() {
    let x = (this.any(RIGHT) ? 1 : 0) - (this.any(LEFT) ? 1 : 0);
    let y = (this.any(DOWN) ? 1 : 0) - (this.any(UP) ? 1 : 0);
    let fire = this.any(FIRE) || this.fireLatch;
    this.fireLatch = false;

    const pad = navigator.getGamepads?.().find((g) => g && g.connected);
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      if (Math.hypot(ax, ay) > 0.3) {
        x = ax;
        y = ay;
      }
      const b = (i: number) => !!pad.buttons[i]?.pressed;
      if (b(14)) x = -1;
      if (b(15)) x = 1;
      if (b(12)) y = -1;
      if (b(13)) y = 1;
      fire = fire || b(0) || b(2);
    }

    // diagonale du clavier ramenée à 1 ; un stick à mi-course garde son amplitude
    const l = Math.hypot(x, y);
    const s = l > 1 ? 1 / l : 1;
    this.dx = x * s;
    this.dy = y * s;
    this.firePressed = fire && !this.prevFire;
    this.fireReleased = !fire && this.prevFire;
    this.fireDown = fire;
    this.prevFire = fire;
  }

  get moving() {
    return this.dx !== 0 || this.dy !== 0;
  }
}
