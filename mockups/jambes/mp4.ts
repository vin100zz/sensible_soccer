// Encodage image par image (WebCodecs) et MP4 minimal, index en tête.
export async function encode(canvas: HTMLCanvasElement, frames: number, fps: number, bitrate: number, draw: (i: number) => void) {
  const { width: w, height: h } = canvas;
  const chunks: { data: Uint8Array; key: boolean }[] = [];
  let avcC: Uint8Array | null = null, err: unknown = null;
  const enc = new VideoEncoder({
    output: (c, meta) => {
      const d = new Uint8Array(c.byteLength); c.copyTo(d); chunks.push({ data: d, key: c.type === 'key' });
      const desc = meta?.decoderConfig?.description as ArrayBuffer | undefined;
      if (desc && !avcC) avcC = new Uint8Array(desc.slice(0));
    }, error: (e) => (err = e),
  });
  enc.configure({ codec: 'avc1.64002a', width: w, height: h, bitrate, framerate: fps, latencyMode: 'realtime', avc: { format: 'avc' } } as VideoEncoderConfig);
  for (let i = 0; i < frames; i++) {
    draw(i);
    const f = new VideoFrame(canvas, { timestamp: (i * 1e6) / fps, duration: 1e6 / fps });
    enc.encode(f, { keyFrame: i % (fps * 2) === 0 }); f.close();
    while (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 1));
    if (err) throw err;
  }
  await enc.flush(); if (err) throw err;
  if (chunks.length !== frames) throw new Error(`images perdues : ${chunks.length}/${frames}`);
  return mux(chunks, avcC!, w, h, fps);
}
const u32 = (...v: number[]) => v.flatMap((n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const u16 = (...v: number[]) => v.flatMap((n) => [(n >> 8) & 255, n & 255]);
const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (t: string, ...b: number[][]) => { const d = b.flat(); return [...u32(d.length + 8), ...str(t), ...d]; };
const MAT = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
function mux(ch: { data: Uint8Array; key: boolean }[], avcC: Uint8Array, w: number, h: number, fps: number) {
  const n = ch.length, z = (k: number) => new Array(k).fill(0);
  const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2avc1mp41'));
  const moov = (off: number) => box('moov',
    box('mvhd', u32(0, 0, 0, fps, n, 0x10000), u16(0x100, 0), z(8), MAT, z(24), u32(2)),
    box('trak', box('tkhd', u32(3, 0, 0, 1, 0, n), z(8), u16(0, 0, 0, 0), MAT, u32(w << 16, h << 16)),
      box('mdia', box('mdhd', u32(0, 0, 0, fps, n), u16(0x55c4, 0)), box('hdlr', u32(0, 0), str('vide'), z(12), str('v\0')),
        box('minf', box('vmhd', u32(1), z(8)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
          box('stbl', box('stsd', u32(0, 1), box('avc1', z(6), u16(1), z(16), u16(w, h), u32(0x480000, 0x480000, 0), u16(1), z(32), u16(24, 0xffff), box('avcC', [...avcC]))),
            box('stts', u32(0, 1, n, 1)), box('stss', u32(0, ch.filter((c) => c.key).length), ch.flatMap((c, i) => (c.key ? u32(i + 1) : []))),
            box('stsc', u32(0, 1, 1, n, 1)), box('stsz', u32(0, 0, n), ch.flatMap((c) => u32(c.data.length))), box('stco', u32(0, 1, off)))))));
  const size = ch.reduce((s, c) => s + c.data.length, 0);
  const off = ftyp.length + moov(0).length + 8;
  const out = new Uint8Array(off + size);
  out.set([...ftyp, ...moov(off), ...u32(size + 8), ...str('mdat')]);
  let p = off; for (const c of ch) { out.set(c.data, p); p += c.data.length; }
  return out;
}
