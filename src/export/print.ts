import type { BadgeStyle } from '../model/types';
import { ACRYLIC_FACE, BADGE_FACE } from '../render/geometry';

export interface PrintSpec {
  trim: number;
  bleed: number;
  dpi: number;
}

export function printDimensions(spec: PrintSpec, style: BadgeStyle) {
  const face = style === 'acrylic' ? ACRYLIC_FACE : BADGE_FACE;
  const side = spec.trim + 2 * spec.bleed;
  const pixels = Math.round(side * spec.dpi / 25.4);
  return { side, pixels, margin: face.w * spec.bleed / spec.trim };
}

// Canvas encoders may emit their own 96 dpi pHYs. Replace it before IDAT,
// without decoding the PNG or recompressing the artwork.
export async function withDensity(blob: Blob, dpi: number): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const chunk = new Uint8Array(21);
  const data = new DataView(chunk.buffer);
  data.setUint32(0, 9);
  data.setUint32(4, 0x70485973); // pHYs
  const perMeter = Math.round(dpi / 0.0254);
  data.setUint32(8, perMeter);
  data.setUint32(12, perMeter);
  chunk[16] = 1;
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 17)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  data.setUint32(17, ~crc);
  let offset = 33; // signature + IHDR
  while (offset + 12 <= bytes.length) {
    const type = view.getUint32(offset + 4);
    if (type === 0x49444154 || type === 0x70485973) {
      const end = type === 0x49444154 ? offset : offset + 12 + view.getUint32(offset);
      return new Blob([blob.slice(0, offset), chunk, blob.slice(end)], { type: 'image/png' });
    }
    offset += view.getUint32(offset) + 12;
  }
  throw new Error('PNG 数据不完整');
}
