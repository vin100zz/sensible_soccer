/** Le jeu s'appelait « Crampons » : reprend les sauvegardes enregistrées sous l'ancien préfixe. */
const OLD_PREFIX = 'crampons.';
const PREFIX = 'sensible-opus.';

export function migrateStorage() {
  try {
    for (const old of Object.keys(localStorage).filter((k) => k.startsWith(OLD_PREFIX))) {
      const key = PREFIX + old.slice(OLD_PREFIX.length);
      if (localStorage.getItem(key) === null) localStorage.setItem(key, localStorage.getItem(old)!);
      localStorage.removeItem(old);
    }
  } catch {
    // stockage indisponible : le jeu tourne sans sauvegarde
  }
}
