// Clavier (positions physiques : ZQSD sur AZERTY = WASD sur QWERTY) et première manette.
const LEFT = ['ArrowLeft', 'KeyA'];
const RIGHT = ['ArrowRight', 'KeyD'];
const UP = ['ArrowUp', 'KeyW'];
const DOWN = ['ArrowDown', 'KeyS'];
const FIRE = ['Space', 'KeyK', 'Enter'];
const BACK = ['Backspace'];
const CAPTURED = new Set([...LEFT, ...RIGHT, ...UP, ...DOWN, ...FIRE, ...BACK]);
// répétition des flèches dans les menus
const REPEAT_DELAY = 0.32;
const REPEAT_EVERY = 0.1;

export class Input {
  dx = 0;
  dy = 0;
  fireDown = false;
  firePressed = false;
  fireReleased = false;
  /** bouton retour (menus) : front montant */
  backPressed = false;
  /** navigation dans les menus : -1, 0 ou 1 à chaque appui, avec répétition */
  navX = 0;
  navY = 0;
  private prevBack = false;
  private navHeld = 0;
  private navDir = '';
  private keys = new Set<string>();
  private prevFire = false;
  /** appui relâché avant le pas suivant : compté quand même une fois */
  private fireLatch = false;
  private backLatch = false;
  private navLatch: [number, number] | null = null;

  constructor() {
    addEventListener('keydown', (e) => {
      if (CAPTURED.has(e.code)) e.preventDefault();
      if (FIRE.includes(e.code) && !e.repeat) this.fireLatch = true;
      if (BACK.includes(e.code) && !e.repeat) this.backLatch = true;
      // un appui bref sur une flèche compte même s'il est relâché avant le pas suivant
      if (!e.repeat) {
        if (LEFT.includes(e.code)) this.navLatch = [-1, 0];
        else if (RIGHT.includes(e.code)) this.navLatch = [1, 0];
        else if (UP.includes(e.code)) this.navLatch = [0, -1];
        else if (DOWN.includes(e.code)) this.navLatch = [0, 1];
      }
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  private any(codes: string[]) {
    return codes.some((c) => this.keys.has(c));
  }

  /** Appelé à chaque pas de simulation : calcule direction et fronts du bouton. */
  update(dt = 1 / 60) {
    let x = (this.any(RIGHT) ? 1 : 0) - (this.any(LEFT) ? 1 : 0);
    let y = (this.any(DOWN) ? 1 : 0) - (this.any(UP) ? 1 : 0);
    let fire = this.any(FIRE) || this.fireLatch;
    this.fireLatch = false;
    let back = this.any(BACK) || this.backLatch;
    this.backLatch = false;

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
      back = back || b(1);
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
    this.backPressed = back && !this.prevBack;
    this.prevBack = back;

    // flèches des menus : un pas à l'appui, puis répétition si on maintient
    const nx = Math.abs(x) > 0.5 ? Math.sign(x) : 0;
    const ny = Math.abs(y) > 0.5 && !nx ? Math.sign(y) : 0;
    const dir = `${nx},${ny}`;
    this.navX = 0;
    this.navY = 0;
    const latch = this.navLatch;
    this.navLatch = null;
    if (latch && `${latch[0]},${latch[1]}` !== this.navDir) {
      [this.navX, this.navY] = latch;
      this.navDir = nx || ny ? dir : '';
      this.navHeld = 0;
    } else if (!nx && !ny) {
      this.navDir = '';
    } else if (dir !== this.navDir) {
      this.navDir = dir;
      this.navHeld = 0;
      this.navX = nx;
      this.navY = ny;
    } else {
      const before = this.navHeld;
      this.navHeld += dt;
      if (this.navHeld >= REPEAT_DELAY && Math.floor((this.navHeld - REPEAT_DELAY) / REPEAT_EVERY) !== Math.floor((before - REPEAT_DELAY) / REPEAT_EVERY)) {
        this.navX = nx;
        this.navY = ny;
      }
    }
  }

  get moving() {
    return this.dx !== 0 || this.dy !== 0;
  }
}
