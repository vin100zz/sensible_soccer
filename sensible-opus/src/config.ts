// Unités : 1 unité monde = 1 pixel à zoom 1. Les joueurs gardent leur taille : plus M est grand, plus le
// terrain paraît vaste autour d'elles. Les distances de jeu (passe, tir, marquage) s'expriment en M.
export const M = 19;
export const PITCH_W = 68 * M;
export const PITCH_H = 105 * M;
export const MARGIN = 150;

// Le but est un peu élargi par rapport au réel : c'est un jeu d'arcade.
export const GOAL_W = 7.9 * M;
export const GOAL_DEPTH = 2 * M;
export const BAR_Z = 2.2 * M;
export const POST_R = 4;
export const BALL_R = 5.5;

export const PEN_W = 40.3 * M;
export const PEN_D = 16.5 * M;
export const BOX_W = 18.3 * M;
export const BOX_D = 5.5 * M;
export const SPOT_D = 11 * M;
export const CIRCLE_R = 9.15 * M;

// Projection 3/4 : une hauteur z remonte de z * Z_PROJ à l'écran.
export const Z_PROJ = 0.8;
// Les images de l'atlas sont au double de la taille d'affichage.
export const SPRITE_SCALE = 0.52;

export const ACCENT = '#FFD23F';
export const INK = '#06261C';

// Réglages modifiables en direct depuis le panneau (Échap).
export const TUNING = {
  viewWidth: 1320,
  playerSpeed: 126,
  playerAccel: 650,
  dribbleSlow: 0.86,
  magnet: 16,
  controlSpeed: 430,
  standTackle: 1,
  gravity: 560,
  groundFriction: 0.9,
  airDrag: 0.12,
  bounce: 0.5,
  passSpeed: 420,
  shotMin: 480,
  shotMax: 880,
  shotLift: 210,
  chargeTime: 0.5,
  tapTime: 0.16,
  aftertouchTime: 0.45,
  curve: 1500,
  liftControl: 420,
  tackleSpeed: 270,
  aiSpeed: 0.93,
  aiReaction: 0.3,
  aiPress: 1,
  aiPatience: 1,
  keeperReach: 360,
  matchSeconds: 300,
};

/**
 * Niveaux de difficulté : ils ne touchent que l'équipe adverse, « Normale » étant le jeu d'origine.
 * speed : vitesse de course ; reaction : temps de réaction ; press : pressing ; aim : écart des tirs ; duel : réussite au contact.
 */
export const LEVELS = [
  { name: 'Facile', speed: 0.94, reaction: 1.5, press: 0.6, aim: 1.35, duel: 0.75 },
  { name: 'Normale', speed: 1, reaction: 1, press: 1, aim: 1, duel: 1 },
  { name: 'Difficile', speed: 1.05, reaction: 0.7, press: 1.4, aim: 0.8, duel: 1.2 },
] as const;
export const NORMAL = 1;

/** Niveau choisi : rang dans LEVELS. */
export const difficulty = { rank: NORMAL };

export type TuningKey = keyof typeof TUNING;

export const TUNING_DEFAULTS = { ...TUNING };

export const TUNING_SPEC: { key: TuningKey; label: string; min: number; max: number; step: number }[] = [
  { key: 'viewWidth', label: 'Largeur de terrain visible (caméra)', min: 800, max: 1700, step: 20 },
  { key: 'playerSpeed', label: 'Vitesse des joueurs', min: 80, max: 260, step: 5 },
  { key: 'playerAccel', label: 'Accélération', min: 300, max: 2500, step: 50 },
  { key: 'dribbleSlow', label: 'Freinage en dribble', min: 0.5, max: 1, step: 0.02 },
  { key: 'magnet', label: 'Ballon collé au pied (adhérence)', min: 4, max: 40, step: 1 },
  { key: 'controlSpeed', label: 'Contrôle : vitesse de balle maîtrisée', min: 200, max: 900, step: 10 },
  { key: 'standTackle', label: 'Réussite des tacles au contact', min: 0, max: 2, step: 0.05 },
  { key: 'groundFriction', label: 'Frottement au sol', min: 0.2, max: 2.5, step: 0.05 },
  { key: 'gravity', label: 'Gravité', min: 200, max: 1200, step: 20 },
  { key: 'bounce', label: 'Rebond', min: 0, max: 0.9, step: 0.05 },
  { key: 'passSpeed', label: 'Vitesse des passes', min: 200, max: 700, step: 10 },
  { key: 'shotMin', label: 'Tir : puissance mini', min: 250, max: 800, step: 10 },
  { key: 'shotMax', label: 'Tir : puissance maxi', min: 500, max: 1300, step: 10 },
  { key: 'shotLift', label: 'Tir : hauteur', min: 0, max: 500, step: 10 },
  { key: 'chargeTime', label: 'Temps de charge du tir (s)', min: 0.2, max: 1.2, step: 0.05 },
  { key: 'aftertouchTime', label: "Fenêtre d'effet (s)", min: 0.1, max: 1, step: 0.05 },
  { key: 'curve', label: "Force de l'effet", min: 0, max: 3000, step: 50 },
  { key: 'liftControl', label: 'Effet haut / bas', min: 0, max: 1000, step: 20 },
  { key: 'aiSpeed', label: "Vitesse de l'ordinateur", min: 0.6, max: 1.1, step: 0.01 },
  { key: 'aiReaction', label: "Temps de réaction de l'ordinateur (s)", min: 0.05, max: 0.8, step: 0.01 },
  { key: 'aiPress', label: 'Agressivité du pressing', min: 0.3, max: 2.5, step: 0.1 },
  { key: 'aiPatience', label: "Patience de l'ordinateur avec le ballon", min: 0.3, max: 2.5, step: 0.1 },
  { key: 'keeperReach', label: 'Plongeon des gardiens', min: 150, max: 600, step: 10 },
  { key: 'matchSeconds', label: 'Durée du match (s)', min: 60, max: 600, step: 30 },
];
