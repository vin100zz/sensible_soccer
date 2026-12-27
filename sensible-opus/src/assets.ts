export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  /** point d'ancrage (pieds ou centre) dans l'image */
  px: number;
  py: number;
}

export interface Atlas {
  img: HTMLImageElement;
  frames: Record<string, Frame>;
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
  const [meta, img] = await Promise.all([
    fetch('./atlas.json').then((r) => r.json() as Promise<{ frames: Record<string, Frame> }>),
    loadImage('./atlas.png'),
  ]);
  return { img, frames: meta.frames };
}
