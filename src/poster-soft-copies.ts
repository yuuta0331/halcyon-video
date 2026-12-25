// Thumbnail copies of the covers that live only on the GPU.
//
// The cheap (Quest) graph used to mirror every poster array in JS memory:
// up to 144 MB for the shelves and 39 MB for the near tier, on a device where
// the browser tab, the GPU and the system share the same RAM. The mirror was
// read for one purpose: a soft cover to show for the frame or two until a
// picked-up case has its full-size art. A 48x72 RGB565 copy does that job.

import { boxFilterPosterHalf } from './poster-mip-chain.ts';

export const SOFT_COPY_WIDTH = 48;
export const SOFT_COPY_HEIGHT = 72;
const TEXELS = SOFT_COPY_WIDTH * SOFT_COPY_HEIGHT;

export class PosterSoftCopies {
  private copies = new Map<number, Uint16Array>();
  private scratch = new Uint8Array(TEXELS * 4);

  set(index: number, pixels: Uint8Array, width: number, height: number): void {
    const s = this.scratch;
    boxFilterPosterHalf(pixels, width, height, s, SOFT_COPY_WIDTH, SOFT_COPY_HEIGHT);
    let copy = this.copies.get(index);
    if (!copy) this.copies.set(index, copy = new Uint16Array(TEXELS));
    for (let i = 0, o = 0; i < TEXELS; i++, o += 4) {
      copy[i] = ((s[o]! >> 3) << 11) | ((s[o + 1]! >> 2) << 5) | (s[o + 2]! >> 3);
    }
  }

  get(index: number): { data: Uint8Array; w: number; h: number } | null {
    const copy = this.copies.get(index);
    if (!copy) return null;
    const data = new Uint8Array(TEXELS * 4);
    for (let i = 0, o = 0; i < TEXELS; i++, o += 4) {
      const v = copy[i]!;
      const r = v >> 11;
      const g = (v >> 5) & 63;
      const b = v & 31;
      data[o] = (r << 3) | (r >> 2);
      data[o + 1] = (g << 2) | (g >> 4);
      data[o + 2] = (b << 3) | (b >> 2);
      data[o + 3] = 255;
    }
    return { data, w: SOFT_COPY_WIDTH, h: SOFT_COPY_HEIGHT };
  }

  clear(): void {
    this.copies.clear();
  }

  get byteLength(): number {
    return this.copies.size * TEXELS * 2;
  }
}
