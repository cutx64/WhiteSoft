/**
 * Minimal streaming ZIP writer, used to save a locally opened `.note` back
 * into its own file.
 *
 * fflate can build archives, but it always recompresses what you hand it.  A
 * `.note` may hold hundreds of megabytes of images that are *already*
 * compressed, so recompressing them wastes seconds and — if the source had
 * them deflated and we store them instead — inflates the file.  This writer
 * therefore has one extra move: `addRaw` copies an entry's compressed bytes,
 * method and CRC across untouched, so saving a board in place leaves the size
 * of everything the user did not touch exactly as it was.
 *
 * Layout follows the project's server-side writer, server.mjs: UTF-8 names,
 * no data descriptors, deflate or store per entry.  Archives above 4 GB are
 * rejected rather than written with truncated fields.
 */
import { loadFflate } from './zipread.js';

const LOC_SIG = 0x04034b50;
const CEN_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const DOS_TIME = 0;
const DOS_DATE = 0x21; // 1980-01-01
const encoder = new TextEncoder();

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export class ZipWriter {
  /** @param {FileSystemWritableFileStream} stream */
  constructor(stream) {
    this.stream = stream;
    this.offset = 0;
    this.central = [];
  }

  async #write(data) {
    const length = data instanceof Blob ? data.size : data.length;
    if (this.offset + length >= 0xffffffff) throw new Error('白板超过普通 ZIP 的容量上限');
    await this.stream.write(data);
    this.offset += length;
  }

  /** Add an entry from memory, compressing it when that actually helps. */
  async add(name, bytes, { compress = true } = {}) {
    const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let method = 0;
    let payload = raw;
    if (compress && raw.length > 128) {
      const { deflate, deflateSync } = await loadFflate();
      const deflated = raw.length >= 256 * 1024 && typeof Worker === 'function' && deflate
        ? await new Promise((resolve, reject) => {
          deflate(raw, { level: 6 }, (err, data) => err ? reject(err) : resolve(data));
        })
        : deflateSync(raw, { level: 6 });
      if (deflated.length < raw.length) { method = 8; payload = deflated; }
    }
    await this.#emit(name, method, crc32(raw), payload, raw.length);
  }

  /** Copy an entry that this save did not change, byte for byte. */
  addRaw(name, { method, crc, usize, data }) {
    return this.#emit(name, method, crc, data, usize);
  }

  async #emit(name, method, crc, payload, usize) {
    const nameBuf = encoder.encode(name);
    const csize = payload instanceof Blob ? payload.size : payload.length;
    if (nameBuf.length > 0xffff || this.central.length >= 0xfffe || usize >= 0xffffffff
      || this.offset + 30 + nameBuf.length + csize >= 0xffffffff) {
      throw new Error('条目超过普通 ZIP 的容量上限');
    }
    const head = new Uint8Array(30 + nameBuf.length);
    const dv = new DataView(head.buffer);
    dv.setUint32(0, LOC_SIG, true);
    dv.setUint16(4, 20, true);        // version needed
    dv.setUint16(6, 0x0800, true);    // UTF-8 names
    dv.setUint16(8, method, true);
    dv.setUint16(10, DOS_TIME, true);
    dv.setUint16(12, DOS_DATE, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, csize, true);
    dv.setUint32(22, usize, true);
    dv.setUint16(26, nameBuf.length, true);
    dv.setUint16(28, 0, true);
    head.set(nameBuf, 30);
    this.central.push({ nameBuf, method, crc, csize, usize, offset: this.offset });
    await this.#write(head);
    if (csize) await this.#write(payload);
  }

  /** Write the central directory and the end-of-central-directory record. */
  async finish() {
    const dirStart = this.offset;
    const dirSize = this.central.reduce((size, entry) => size + 46 + entry.nameBuf.length, 0);
    if (dirStart + dirSize + 22 >= 0xffffffff) throw new Error('白板超过普通 ZIP 的容量上限');
    const directory = new Uint8Array(dirSize + 22);
    let offset = 0;
    for (const e of this.central) {
      const dv = new DataView(directory.buffer, offset, 46);
      dv.setUint32(0, CEN_SIG, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 20, true);
      dv.setUint16(8, 0x0800, true);
      dv.setUint16(10, e.method, true);
      dv.setUint16(12, DOS_TIME, true);
      dv.setUint16(14, DOS_DATE, true);
      dv.setUint32(16, e.crc, true);
      dv.setUint32(20, e.csize, true);
      dv.setUint32(24, e.usize, true);
      dv.setUint16(28, e.nameBuf.length, true);
      dv.setUint32(42, e.offset, true);
      directory.set(e.nameBuf, offset + 46);
      offset += 46 + e.nameBuf.length;
    }
    const dv = new DataView(directory.buffer, dirSize, 22);
    dv.setUint32(0, EOCD_SIG, true);
    dv.setUint16(8, this.central.length, true);
    dv.setUint16(10, this.central.length, true);
    dv.setUint32(12, dirSize, true);
    dv.setUint32(16, dirStart, true);
    await this.#write(directory);
    await this.stream.close();
    return this.offset;
  }

  /** Discard whatever was written so far, the original file stays intact. */
  async abort() {
    try { await this.stream.abort?.(); } catch { /* already closed */ }
  }
}
