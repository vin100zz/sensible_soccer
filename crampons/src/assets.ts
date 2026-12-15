export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  /** point d'ancrage (pieds ou centre) dans l'image */
  px: number;
  py: number;
  /** boîte du maillot dans l'image, pour placer les motifs */
  jb?: [number, number, number, number];
}

export interface Atlas {
  img: HTMLImageElement;
  /** zones de la tenue : rouge = maillot, vert = short, bleu = chaussettes */
  kit: HTMLImageElement;
  frames: Record<string, Frame>;
  /** luminance des couleurs d'origine (maillot rouge, short blanc, gardien jaune) */
  ref: { red: number; white: number; yellow: number };
}

export function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Image introuvable : ${src}`));
    img.src = src;
  });
}

export async function loadAtlas(): Promise<Atlas> {
  const [meta, img, kit] = await Promise.all([
    fetch('./atlas.json').then((r) => r.json() as Promise<{ frames: Record<string, Frame>; ref: Atlas['ref'] }>),
    loadImage('./atlas.png'),
    loadImage('./atlas_kit.png'),
  ]);
  return { img, kit, frames: meta.frames, ref: meta.ref };
}
