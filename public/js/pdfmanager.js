/**
 * PDF support: opens a PDF once and hands out rasterised page bitmaps on
 * demand, scaled to whatever resolution the current zoom level needs.
 */
import { Rect } from './geometry.js';

/** CJK / CID font data — required for the Chinese text in most imported PDFs. */
const CMAP_URL = new URL('../vendor/pdfjs/cmaps/', import.meta.url).href;
const STANDARD_FONTS_URL = new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href;

const MAX_CACHE_ENTRIES = 24;
const MAX_CACHE_PIXELS = 32 * 1024 * 1024;
const RASTER_WIDTHS = [96, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096, 6144, 8192, 12288, 16384];

/**
 * A ceiling for one PDF raster, so a request can never be absurd.
 *
 * Browsers do not fail loudly on an oversized canvas: they hand back a canvas
 * of the requested size that simply never received the drawing commands.  That
 * is how a PDF backdrop used to "disappear" when the page was zoomed in — the
 * raster came back as a blank white sheet.  The ceiling keeps the first attempt
 * sane, and `getPageBitmap` then halves the raster until the browser really
 * paints it, so the answer adapts to the machine instead of trusting a limit.
 */
const MAX_RASTER_AREA = 24 * 1024 * 1024;
const MAX_RASTER_DIM = 16384;
const MAX_DETAIL_PIXELS = 8 * 1024 * 1024;
const MAX_DETAIL_DIM = 8192;

function rasterWidth(targetWidth) {
  return RASTER_WIDTHS.find((width) => width >= targetWidth) || MAX_RASTER_DIM;
}

/** The largest scale whose whole-page raster stays under the ceiling. */
function ceilingScale(base) {
  const byDim = MAX_RASTER_DIM / Math.max(base.width, base.height);
  const byArea = Math.sqrt(MAX_RASTER_AREA / (base.width * base.height));
  return Math.min(byDim, byArea);
}

function canvasIsBlank(canvas) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d', { alpha: false });
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < 253 || data[i + 1] < 253 || data[i + 2] < 253) return false;
  }
  return true;
}

export class PdfManager {
  constructor() {
    this.doc = null;
    this.docKey = null;
    this.pageCount = 0;
    this.generation = 0;
    this.loadingTask = null;
    this.cachePixels = 0;
    this.cache = new Map();
    this.loading = new Map();
    this.pageSizes = new Map();
    /** @type {Map<number, boolean>} pageNumber -> "this page is blank white" */
    this.blankPages = new Map();
  }

  get isOpen() { return !!this.doc; }

  async open(src, key = null) {
    if (this.doc && key && this.docKey === key) return this;
    const closed = this.close();
    const generation = this.generation;
    await closed;
    const pdfjsLib = await import('../vendor/pdfjs/pdf.min.mjs');
    if (generation !== this.generation) return null;
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    const params = typeof src === 'string'
      ? { url: src }
      : { data: src instanceof Uint8Array ? src.slice() : new Uint8Array(src) };
    const task = pdfjsLib.getDocument({
      ...params,
      isEvalSupported: false,
      cMapUrl: CMAP_URL,
      cMapPacked: true,
      standardFontDataUrl: STANDARD_FONTS_URL,
      useSystemFonts: true,
    });
    this.loadingTask = task;
    let doc;
    try {
      doc = await task.promise;
    } catch (err) {
      if (generation !== this.generation) return null;
      await this.close();
      throw err;
    }
    if (generation !== this.generation) return null;
    this.doc = doc;
    this.docKey = key || (typeof src === 'string' ? src : 'local');
    this.pageCount = this.doc.numPages;
    return this;
  }

  async close() {
    this.generation++;
    const task = this.loadingTask;
    this.loadingTask = null;
    this.doc = null; this.docKey = null; this.pageCount = 0;
    this.cache.clear(); this.loading.clear(); this.pageSizes.clear();
    this.cachePixels = 0;
    this.blankPages.clear();
    if (task) { try { await task.destroy(); } catch {} }
  }

  /**
   * Is this PDF page just a blank white sheet?
   *
   * A scanned board can carry a PDF whose page is empty — the real drawings on
   * it are images pasted over the sheet — and such a page should be treated
   * like one without any backdrop at all.  The page is rasterised small once
   * and its pixels sampled; the answer is cached for the document's lifetime.
   */
  async pageIsBlank(pageNumber, bitmap) {
    if (!this.doc) return false;
    if (this.blankPages.has(pageNumber)) return this.blankPages.get(pageNumber);
    const doc = this.doc;
    try {
      const canvas = bitmap || await this.getPageBitmap(pageNumber, 128);
      if (!canvas || this.doc !== doc) return false;
      const blank = canvasIsBlank(canvas);
      this.blankPages.set(pageNumber, blank);
      return blank;
    } catch (err) {
      console.warn('pdf blank check failed', pageNumber, err);
      return false;
    }
  }

  async getPageSize(pageNumber) {
    if (!this.doc) return null;
    if (this.pageSizes.has(pageNumber)) return this.pageSizes.get(pageNumber);
    const doc = this.doc;
    const page = await doc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    const size = { width: vp.width, height: vp.height };
    if (this.doc === doc) this.pageSizes.set(pageNumber, size);
    return size;
  }

  /** The same size, for callers that cannot wait for it yet. */
  pageSizeSync(pageNumber) { return this.pageSizes.get(pageNumber) || null; }

  /**
   * Returns a canvas holding `pageNumber` rasterised at approximately
   * `targetWidth` device pixels.  Results are cached per resolution bucket.
   *
   * A canvas the browser silently refused to paint, too large for the machine
   * is retried at half the resolution, so the backdrop may be softer than
   * asked but is never missing.
   */
  getPageBitmap(pageNumber, targetWidth) {
    const width = rasterWidth(targetWidth);
    return this.#getRaster(pageNumber, `page:${width}`, width, null);
  }

  async #getRaster(pageNumber, variant, width, detail) {
    const doc = this.doc;
    if (!doc) return null;
    const key = `${pageNumber}@${variant}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    if (this.loading.has(key)) return this.loading.get(key);

    const job = (async () => {
      const page = await doc.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      let scale = detail ? width / base.width : Math.min(width / base.width, ceilingScale(base));
      try {
        for (let attempt = 0; attempt < 6 && this.doc === doc; attempt++, scale /= 2) {
          const vp = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.ceil(vp.width * (detail?.w ?? 1)));
          canvas.height = Math.max(1, Math.ceil(vp.height * (detail?.h ?? 1)));
          try {
            const ctx = canvas.getContext('2d', { alpha: false });
            if (!ctx) throw new Error('无法分配 PDF 画布');
            const transform = detail ? [
              canvas.width / (vp.width * detail.w), 0, 0, canvas.height / (vp.height * detail.h),
              -canvas.width * detail.x / detail.w, -canvas.height * detail.y / detail.h,
            ] : undefined;
            await page.render({ canvasContext: ctx, viewport: vp, transform, intent: 'display' }).promise;
            if (this.doc !== doc) return null;
            if (!ctx.getImageData(0, 0, 1, 1).data[3]) throw new Error('PDF 画布不可读');
            this.cache.set(key, canvas);
            this.cachePixels += canvas.width * canvas.height;
            this.#evict();
            return canvas;
          } catch (err) {
            canvas.width = canvas.height = 0;
            if (this.doc !== doc) return null;
            if (attempt === 5) throw err;
          }
        }
        return null;
      } finally {
        if (this.doc === doc) page.cleanup();
      }
    })();
    this.loading.set(key, job);
    try { return await job; }
    finally { if (this.loading.get(key) === job) this.loading.delete(key); }
  }

  #evict() {
    for (const [key, canvas] of this.cache) {
      if (this.cache.size <= MAX_CACHE_ENTRIES && this.cachePixels <= MAX_CACHE_PIXELS) break;
      this.cache.delete(key);
      this.cachePixels -= canvas.width * canvas.height;
    }
  }

  /** At a deep zoom keep a small whole-page preview and rasterise the visible region. */
  viewportPlan(frames, view, scale) {
    const plans = frames.map((frame) => {
      const bounds = Rect.parse(frame.bounds);
      const width = rasterWidth(frameWidth(frame) * scale);
      const height = width * bounds.h / bounds.w;
      if (!(bounds.w > 0 && bounds.h > 0)) return { frame, width, key: width };
      if (!bounds.intersects(view)) return { frame, key: 'offscreen' };
      const screenPixels = view.w * view.h * scale * scale;
      if (width * height <= Math.max(4 * 1024 * 1024, 3 * screenPixels)
        && Math.max(width, height) <= 6144) return { frame, width, key: width };

      // Pan in half-viewport steps. The extra margin keeps the high-resolution
      // patch on screen during small pans without asking PDF.js to render again.
      const bucket = Math.ceil(Math.log2(scale) * 4);
      const bucketScale = 2 ** (bucket / 4);
      const cellW = Math.max(1, Math.ceil(view.w * scale / bucketScale / 2));
      const cellH = Math.max(1, Math.ceil(view.h * scale / bucketScale / 2));
      const cellX = Math.floor((view.cx - bounds.x) / cellW);
      const cellY = Math.floor((view.cy - bounds.y) / cellH);
      const left = Math.max(0, (cellX - 1) * cellW);
      const top = Math.max(0, (cellY - 1) * cellH);
      const right = Math.min(bounds.w, (cellX + 2) * cellW);
      const bottom = Math.min(bounds.h, (cellY + 2) * cellH);
      if (right <= left || bottom <= top) return { frame, width: 1024, key: 1024 };
      const w = right - left, h = bottom - top;
      const detailScale = Math.min(bucketScale, Math.sqrt(MAX_DETAIL_PIXELS / (w * h)), MAX_DETAIL_DIM / Math.max(w, h));
      const detail = { x: left / bounds.w, y: top / bounds.h, w: w / bounds.w, h: h / bounds.h };
      const detailBounds = new Rect(bounds.x + left, bounds.y + top, w, h);
      const detailKey = `detail:${bounds.w},${bounds.h}:${bucket}:${left},${top},${w},${h}`;
      return { frame, width: 1024, detail, detailBounds, detailWidth: bounds.w * detailScale, key: detailKey };
    });
    return { plans, key: plans.map(({ frame, key }) => `${frame.pageNumber}:${frame.bounds}@${key}`).join('|') };
  }

  async bitmapsForViewport(plans, previous, isCurrent) {
    const out = [];
    for (let i = 0; i < plans.length && isCurrent(); i++) {
      const { frame, width, detail, detailBounds, detailWidth, key } = plans[i];
      const old = previous?.[i];
      const sameFrame = old?.pageNumber === frame.pageNumber && old.bounds === frame.bounds;
      let bitmap = sameFrame ? old.bitmap : null;
      let detailBitmap = null;
      try {
        if (width && (!detail || !bitmap || bitmap.width > width)) {
          bitmap = await this.getPageBitmap(frame.pageNumber, width) || bitmap;
        }
        if (detail && isCurrent()) detailBitmap = await this.#getRaster(frame.pageNumber, key, detailWidth, detail);
      } catch (err) {
        console.warn('pdf render failed', frame.pageNumber, err);
      }
      out.push({ ...frame, bitmap, detail: detailBitmap ? { bitmap: detailBitmap, bounds: detailBounds } : null });
    }
    return out;
  }

  /** Bitmaps for every page referenced by a whiteboard page. */
  async bitmapsFor(pdfPages, zoom, dpr) {
    const out = [];
    for (const pp of pdfPages) {
      const target = frameWidth(pp) * zoom * dpr;
      let bitmap = null;
      try { bitmap = await this.getPageBitmap(pp.pageNumber, target); } catch (err) { console.warn('pdf render failed', pp.pageNumber, err); }
      out.push({ ...pp, bitmap });
    }
    return out;
  }
}

function frameWidth(frame) {
  const width = Number(frame.bounds?.split(',')[2]);
  return width > 0 && Number.isFinite(width) ? width : 96;
}
