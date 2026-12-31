/**
 * Image resource store.
 *
 * Images come from:
 *   - entries inside an opened `.note` archive
 *   - files pasted or inserted since the archive was last written
 */
import { uuid } from './util.js';
import { T } from './elements.js';

const MAX_ENTRIES = 160;
const MAX_PIXELS = 32 * 1024 * 1024;
const IMAGE_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml' };

export function pageImageNames(page) {
  const names = new Set();
  const visit = (pg) => {
    for (const e of pg.elements || []) {
      if (e.type === T.IMAGE && e.fileName) names.add(e.fileName);
      for (const inner of e.board?.pages || []) visit(inner);
    }
  };
  visit(page);
  return names;
}

export class ResourceStore {
  constructor() {
    /** @type {Map<string, HTMLImageElement>} */
    this.images = new Map();
    this.imagePixels = 0;
    /** @type {Map<string, Uint8Array>} raw bytes of the pasted files */
    this.bytes = new Map();
    /** ZipReader of the `.note` the board was opened from. */
    this.archive = null;
    this.pending = new Map();
    this.onLoad = null;
  }

  /** Adopt the saved archive and keep the images that are already decoded. */
  swapArchive(archive) {
    this.archive = archive || null;
    for (const name of this.bytes.keys()) {
      if (archive?.has('Resources/Images/' + name)) this.bytes.delete(name);
    }
  }

  setLocalArchive(archive) {
    this.clear();            // clear() drops the archive too, so set it after
    this.archive = archive || null;
  }

  clear() {
    this.bytes.clear();
    this.images.clear();
    this.imagePixels = 0;
    this.pending = new Map();
    this.archive = null;
  }

  /** Synchronously fetch an already-decoded image, may be undefined. */
  get(fileName) { return this.images.get(fileName); }

  imageSource(fileName) {
    const name = 'Resources/Images/' + fileName;
    const bytes = this.bytes.get(fileName);
    const archive = this.archive;
    if (bytes) return async () => bytes;
    if (archive?.has(name)) return () => (this.archive?.has(name) ? this.archive : archive).read(name);
    return null;
  }

  load(fileName) {
    const hit = this.images.get(fileName);
    if (hit) {
      this.images.delete(fileName);
      this.images.set(fileName, hit);
      return Promise.resolve(hit);
    }
    const pending = this.pending;
    if (pending.has(fileName)) return pending.get(fileName);
    const read = this.imageSource(fileName);
    if (!read) return Promise.resolve(null);
    const p = (async () => {
      let url;
      try {
        const bytes = await read();
        if (!bytes) return null;
        const blob = new Blob([bytes], { type: imageType(fileName) });
        if (this.pending !== pending) return null;
        url = URL.createObjectURL(blob);
        const img = await new Promise((resolve) => {
          const el = new Image();
          el.decoding = 'async';
          el.onload = () => resolve(el);
          el.onerror = () => resolve(null);
          el.src = url;
        });
        if (!img || this.pending !== pending) return null;
        this.images.set(fileName, img);
        this.imagePixels += img.naturalWidth * img.naturalHeight;
        this.#evict();
        if (this.onLoad) this.onLoad(fileName);
        return img;
      } catch (err) {
        console.warn('本地归档里的图片读取失败', fileName, err);
        return null;
      } finally {
        if (url) URL.revokeObjectURL(url);
        pending.delete(fileName);
      }
    })();
    pending.set(fileName, p);
    return p;
  }

  async loadForPage(page) {
    const names = [...pageImageNames(page)];
    const images = new Map();
    let next = 0;
    const load = async () => {
      while (next < names.length) {
        const name = names[next++];
        const image = await this.load(name);
        if (image) images.set(name, image);
      }
    };
    await Promise.all(Array.from({ length: Math.min(names.length, 6) }, load));
    return images;
  }

  /** Register raw bytes as a new resource; returns the generated file name. */
  addBytes(bytes, ext = 'png') {
    const fileName = `${uuid()}.${ext}`;
    this.bytes.set(fileName, bytes);
    void this.load(fileName);
    return fileName;
  }

  discardNewImage(fileName) {
    if (!this.bytes.delete(fileName)) return;
    const img = this.images.get(fileName);
    if (img) this.imagePixels -= img.naturalWidth * img.naturalHeight;
    this.images.delete(fileName);
  }

  /** Raw bytes of the files added during this session, for a local save. */
  newFilesBytes() {
    const out = {};
    for (const [name, bytes] of this.bytes) out['Resources/Images/' + name] = bytes;
    return out;
  }

  #evict() {
    for (const [name, image] of this.images) {
      if (this.images.size <= MAX_ENTRIES && (this.images.size <= 1 || this.imagePixels <= MAX_PIXELS)) break;
      this.images.delete(name);
      this.imagePixels -= image.naturalWidth * image.naturalHeight;
    }
  }
}

function imageType(name) {
  return IMAGE_TYPES[name.split('.').pop().toLowerCase()] || '';
}
