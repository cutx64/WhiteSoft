/**
 * PNG output for pages bigger than a canvas.
 *
 * A whiteboard page can easily be 10 000 px on a side once it is exported at a
 * readable scale, and a canvas that size is either refused outright or comes
 * back blank — the browser's limit on total pixels is around 268 million, and a
 * WebView gets far less before the allocation fails.  So a large export never
 * goes through one canvas: the page is painted in tiles, the tiles are stitched
 * into rows, and the rows are deflated into a PNG as they are produced.
 *
 * The result is an ordinary PNG file, limited by memory and patience rather than
 * by canvas size, and the peak memory is one band of rows plus the compressed
 * data — not the whole image.
 */

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/* CRC32, the one table-driven checksum every PNG chunk carries. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes, from, to) {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();

/** One PNG chunk: length, type, payload, CRC over type + payload. */
function chunk(type, data) {
  const typeBytes = encoder.encode(type);
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(typeBytes, 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

class Deflater {
  constructor(Zlib) {
    this.parts = [];
    if (Zlib) {
      this.fallback = new Zlib({ level: 6 }, (bytes) => {
        if (bytes.length) this.parts.push(bytes);
      });
    } else {
      const stream = new CompressionStream('deflate');
      this.writer = stream.writable.getWriter();
      this.draining = (async () => {
        const reader = stream.readable.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          this.parts.push(value);
        }
      })();
      this.draining.catch(() => {});
    }
  }

  async write(bytes) {
    if (this.fallback) { this.fallback.push(bytes); return; }
    await this.writer.write(bytes);
  }

  async finish() {
    if (this.fallback) {
      this.fallback.push(new Uint8Array(), true);
    } else {
      await this.writer.close();
      await this.draining;
    }
    return this.parts;
  }

  async abort() {
    if (this.writer) await this.writer.abort().catch(() => {});
  }
}

/**
 * Paint a page in tiles and encode its PNG-filtered rows as a zlib stream.
 *
 * @param {object} opts
 * @param {number} opts.width  output width in pixels
 * @param {number} opts.height output height in pixels
 * @param {Function} opts.paint
 *   paints the given rectangle of the output, in output pixels; the rectangle
 *   can return either a canvas or its RGBA pixels
 * @param {number} [opts.tileWidth] how wide one painted tile is, default 2048
 * @param {number} [opts.bandHeight] how many rows are assembled before they are
 *   compressed, default 512
 * @param {number} [opts.margin] extra pixels painted around a tile so that
 *   shadows and antialiasing cross the seam, default 96
 * @param {number} [opts.channels] 4 for RGBA (the default), 3 for opaque RGB
 *   (what the PDF image XObject embeds directly)
 * @param {(done:number, total:number) => void} [opts.onProgress]
 * @returns {Promise<{width:number, height:number, channels:number, parts:Uint8Array[]}>}
 */
export async function encodeImageRaster({
  width, height, paint, tileWidth = 2048, bandHeight = 512, margin = 96, channels = 4, onProgress = null,
}) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (channels !== 4 && channels !== 3) throw new Error('PNG channels must be 3 or 4');
  if (![w, h, tileWidth, bandHeight, margin].every(Number.isSafeInteger)
    || w > 0x7fffffff || h > 0x7fffffff || tileWidth < 1 || bandHeight < 1 || margin < 0) {
    throw new Error('PNG 尺寸无效');
  }
  const stride = w * channels + 1;
  bandHeight = Math.min(bandHeight, Math.max(1, Math.floor((8 << 20) / stride)));
  const cols = Math.ceil(w / tileWidth);
  const bands = Math.ceil(h / bandHeight);
  const rows = Math.min(bandHeight, h);

  const band = new Uint8Array(stride * rows);
  const previous = new Uint8Array(stride);
  const lastRow = new Uint8Array(stride);
  let Zlib;
  if (typeof CompressionStream !== 'function') {
    const { loadFflate } = await import('./zipread.js');
    ({ Zlib } = await loadFflate());
  }
  const deflate = new Deflater(Zlib);

  try {
    for (let bi = 0; bi < bands; bi++) {
      const y0 = bi * bandHeight;
      const bandRows = Math.min(bandHeight, h - y0);
      for (let ci = 0; ci < cols; ci++) {
        const x0 = ci * tileWidth;
        const tileW = Math.min(tileWidth, w - x0);
        const left = Math.min(margin, x0);
        const top = Math.min(margin, y0);
        const right = Math.min(margin, w - (x0 + tileW));
        const bottom = Math.min(margin, h - (y0 + bandRows));
        const cw = tileW + left + right;
        const ch = bandRows + top + bottom;
        const source = await paint(x0 - left, y0 - top, cw, ch);
        const canvas = typeof source?.getContext === 'function';
        const pixels = canvas
          ? source.getContext('2d').getImageData(left, top, tileW, bandRows).data : source;
        if (pixels?.length !== (canvas ? tileW * bandRows : cw * ch) * 4) {
          throw new Error('绘制的 PNG 图块尺寸不正确');
        }
        for (let r = 0; r < bandRows; r++) {
          const from = (canvas ? r * tileW : (top + r) * cw + left) * 4;
          let at = r * stride + 1 + x0 * channels;
          if (channels === 4) {
            band.set(pixels.subarray(from, from + tileW * 4), at);
          } else {
            for (let p = from; p < from + tileW * 4; p += 4) {
              band[at++] = pixels[p];
              band[at++] = pixels[p + 1];
              band[at++] = pixels[p + 2];
            }
          }
        }
      }
      const end = stride * bandRows;
      lastRow.set(band.subarray(end - stride, end));
      // Work from the bottom up: each row above is still unfiltered.
      for (let at = end - stride; at >= stride; at -= stride) {
        band[at] = 2;
        for (let i = at + 1; i < at + stride; i++) band[i] -= band[i - stride];
      }
      band[0] = y0 ? 2 : 0;
      if (y0) for (let i = 1; i < stride; i++) band[i] -= previous[i];
      previous.set(lastRow);
      await deflate.write(band.subarray(0, end));
      if (onProgress) {
        onProgress(y0 + bandRows, h);
        if (bi + 1 < bands) await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    return { width: w, height: h, channels, parts: await deflate.finish() };
  } catch (err) {
    await deflate.abort();
    throw err;
  }
}

export async function encodePng(options) {
  return pngBlob(await encodeImageRaster(options));
}

export function pngBlob({ width, height, channels, parts }) {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = channels === 4 ? 6 : 2;  // truecolour, with or without alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  // IDAT chunks are capped at 8 MB so no single chunk length is unusual.
  const pieces = [SIGNATURE, chunk('IHDR', ihdr)];
  for (const part of parts) {
    for (let start = 0; start < part.length; start += 8 << 20) {
      pieces.push(chunk('IDAT', part.subarray(start, start + (8 << 20))));
    }
  }
  pieces.push(chunk('IEND', new Uint8Array(0)));
  return new Blob(pieces, { type: 'image/png' });
}
