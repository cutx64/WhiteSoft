/**
 * Editor — application state, camera, input dispatch and element operations.
 */
import { Rect, rotatePoint, rectFromPoints, boundsOfRotatedRect, handlePositions, rotateHandlePosition } from './geometry.js';
import { clamp, clone, argbToRgba, argbToHex, hexToArgb, argbAlpha } from './util.js';
import {
  T, elementBounds, localBounds, elementCenter, translateElement, scaleElement,
  rotateElement, hitTest, intersectsRect, insideLasso, IS_OBJECT, elementPoints,
  STICKY_RADIUS, annotToggleRect, annotHeaderHeight, annotBoardDoc, annotBoardRect,
  annotOpenHeight, ANNOT_PAGE_W, ANNOT_PAGE_H,
} from './elements.js';
import { SceneRenderer, screenToWorld, worldToScreen, elementPaintBounds } from './render.js';
import { History } from './history.js';
import { ResourceStore, pageImageNames } from './resources.js';
import { hasPdfRaster, PdfManager } from './pdfmanager.js';
import { createDocument, createPage } from './document.js';
import { TOOLS } from './tools.js';
import { subscribeRasters } from './mathtext.js';

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 32;
/** The zoom every board starts at, and the value the view resets to. */
export const DEFAULT_ZOOM = 0.8;

/**
 * Tools a locked board still hands out.
 *
 * They read the board instead of writing to it: selecting and the marquee to
 * copy something out of it, panning to move around, the laser to point at it
 * while talking.  Everything else would add or change content.
 */
const READ_ONLY_TOOLS = new Set(['select', 'marquee', 'pan', 'laser']);

export class Editor {
  constructor(canvas, host) {
    this.canvas = canvas;
    this.host = host;               // element that receives the DOM overlays
    this.renderer = new SceneRenderer(canvas, () => this.requestRender());
    this.resources = new ResourceStore();
    this.pdf = new PdfManager();
    this.history = new History();
    // LaTeX bitmaps arrive asynchronously, MathJax typesets synchronously
    // while the SVG decode does not, so a late one must repaint the cached
    // layer — the same path a late image takes.
    this._unsubscribeRasters = subscribeRasters(() => this.#scheduleSoftInvalidate());
    // Any undo/redo, or a new entry, must repaint straight away: the history
    // closures mutate the page directly, so nothing else would invalidate the
    // render cache and the change would only appear on the next interaction.
    this.history.onChange = (action) => this.#historyChanged(action);
    this.doc = createDocument();
    this.pageIndex = 0;
    this._visitedPage = this.page;
    // One camera for the whole document: the zoom is global, so changing it on
    // one page changes it on every page; only the scroll position moves.
    this.camera = { x: 0, y: 0, zoom: DEFAULT_ZOOM };
    this.defaultZoom = DEFAULT_ZOOM;
    this.version = 0;

    this.tool = 'pen';
    this.prevTool = 'pen';
    this.tools = Object.fromEntries(Object.entries(TOOLS).map(([name, tool]) => [name, { ...tool }]));
    this.shapeKind = T.RECT;
    /** Which curve family the 'curve' shape kind draws, see curvePointsFor. */
    this.shapeCurve = 'parabola';
    this.selection = new Set();
    this.live = null;
    this.overlayExtra = null;
    this.clipboard = null;

    // Whiteboard keeps three independently customisable pens.
    const makePen = (color) => ({ color, width: 3, opacity: 1, arrow: 'none', inkGradient: null });
    this.pens = [makePen('#FF1F1F1F'), makePen('#FFE71125'), makePen('#FF0169BF')];
    this.activePen = 0;
    this.pen = this.pens[0];
    this.highlighter = { color: '#5AFED42F', width: 24, opacity: 1, straight: false };
    this.eraserSize = 12;
    this.textStyle = {
      fontSize: 20, color: '#FF000000', bold: false, italic: false, underline: false,
      align: 'left', fill: null, radius: STICKY_RADIUS, fontFamily: 'sans', mathFont: 'newcm',
    };
    this.noteStyle = { color: '#FFFFE6A0', fontSize: 18, color2: '#FF000000', radius: STICKY_RADIUS };
    this.shapeStyle = { stroke: '#FF1F1F1F', width: 1.6, dash: false, filled: false, rounded: false };
    this.reactionEmoji = '⭐';
    this.toolbarLocation = 'bottom';
    this.enhanceInk = false;
    this.snapEnabled = true;
    this.laser = null;
    this.guides = null;

    this.ruler = { active: false, angle: 0, cx: 0, cy: 0, length: 900, dragging: false };
    this.background = { style: 'none', spacing: 25, lineColor: 'rgba(0,0,0,0.10)' };

    this.view = { w: 1, h: 1 };
    this.dpr = window.devicePixelRatio || 1;
    this._renderScheduled = false;
    this._pdfKey = null;
    this._pdfRequest = null;
    this.pointers = new Map();
    this.mode = 'idle';             // idle | draw | pan | pinch | handle
    /**
     * The board is on show, not on the table: it scrolls, zooms, selects and
     * lights up with the laser, and every operation that would change it is
     * refused by `blockedByLock()`.
     */
    this.locked = false;
    this.onLockedAction = null;
    this.onRenameAnnotation = null;
    this.onAfterRender = null;
    this.onChange = null;
    this.onContentChange = null;
    this.onSelectionChange = null;
    this.onStatus = null;
    this.onCameraChange = null;
    this.onToolChange = null;
    this.inline = null;
    this._pendingResize = false;

    this.#bindEvents();
    this.resize();
    this._onScroll = () => this.forgetCanvasPosition();
    this._onWindowPointerUp = (event) => {
      if (event.target !== this.canvas) this.#onPointerUp(event);
    };
    this._onWindowBlur = () => {
      if (this.spaceDown) { this.spaceDown = false; this.refreshCursor(); }
      if (this.pointers.size) this.cancelGesture();
    };
    window.addEventListener('scroll', this._onScroll, true);
    window.addEventListener('pointerup', this._onWindowPointerUp, true);
    window.addEventListener('blur', this._onWindowBlur);
  }

  /**
   * Let go of everything outside this editor.
   *
   * A second editor is created for every open annotation, and those come and
   * go as the board is panned; without this the scroll listener of each one
   * would outlive its canvas.
   */
  destroy() {
    this._destroyed = true;
    this._unsubscribeRasters();
    this.cancelGesture();
    clearTimeout(this._settleTimer);
    window.removeEventListener('scroll', this._onScroll, true);
    window.removeEventListener('pointerup', this._onWindowPointerUp, true);
    window.removeEventListener('blur', this._onWindowBlur);
    if (this._frame) cancelAnimationFrame(this._frame);
    this._frame = null;
    this.onChange = null;
    this.onContentChange = null;
    this.onSelectionChange = null;
    this.onToolChange = null;
    this.onCameraChange = null;
    this.onAfterRender = null;
    this.onLockedAction = null;
    this.onRenameAnnotation = null;
    this.inline = null;
  }

  /* ---------------------------------------------------------------- *
   * Doc / page accessors
   * ---------------------------------------------------------------- */
  get page() { return this.doc.pages[this.pageIndex] || createPage(); }
  get pageCount() { return this.doc.pages.length; }

  /**
   * Show `doc` in the editor.
   *
   * Each open board owns its own image cache and its own undo stack, and those
   * are passed in here, so switching documents does not throw away either one.
   * A caller that does not pass them gets fresh instances, which is what a
   * plain "open a file and forget the last one" flow wants.
   */
  setDocument(doc, { keepView = false, resources = null, history = null } = {}) {
    this.cancelGesture();
    this.doc = doc;
    if (resources) this.resources = resources;
    if (history) {
      this.history = history;
      this.history.onChange = (action) => this.#historyChanged(action);
    }
    this.pageIndex = clamp(doc.currentPage || 0, 0, doc.pages.length - 1);
    this._visitedPage = this.page;
    this.selection.clear();
    // A tab that hands in its own history keeps it; a fresh one just got an
    // empty stack anyway.
    if (!history) this.history.clear();
    this.version++;
    // The PDF layer is page state, exactly like `gotoPage` treats it: leaving it
    // in place painted the *previous* board's PDF page as the first frame of the
    // new document, and since `syncPdf()` only clears the cache after that frame
    // was drawn, the stale picture stayed on screen until the user touched
    // something, as `Shift+N` on a PDF-backed board does.
    this._pdfPages = null;
    this._pdfKey = null;
    this._pdfRequest = null;
    // Whatever the renderer cached belongs to the document that was just closed.
    this.renderer?.invalidate?.();
    if (keepView) {
      this.camera.zoom = clamp(this.camera.zoom, MIN_ZOOM, MAX_ZOOM);
    } else {
      // A freshly opened board starts at the document-wide default zoom.
      this.camera.zoom = clamp(this.defaultZoom, MIN_ZOOM, MAX_ZOOM);
    }
    this.centerPage();
    this.onChange?.();
    this.requestRender();
    this.loadPageResources();
  }

  /**
   * Put the current page in view without touching the zoom, so the zoom the
   * user picked on one page carries over to every other page.
   *
   * A sheet of paper is centred, exactly as it always was.  A page without a
   * backdrop is a collage whose width is whatever was drawn, so when it is
   * *wider than the window* centring would push its beginning off-screen: that
   * one is aligned to its **top-left corner** and the rest runs off to the
   * right/bottom.
   */
  centerPage({ align = 'top' } = {}) {
    const target = this.boundsOfPage(this.pageIndex);
    if (!target || !target.w) return;
    const z = this.camera.zoom;
    const anchor = this.anchorOfPage(this.pageIndex) || target;
    this.camera.x = align === 'top' && !anchor.centred
      ? anchor.left - 12 / z
      : target.cx - this.view.w / 2 / z;
    this.camera.y = align === 'middle'
      ? target.cy - this.view.h / 2 / z
      : anchor.top - 12 / z;
    this.onCameraChange?.();
  }

  /**
   * Kick off loading of the bitmaps this page needs.  Each one that arrives
   * triggers a re-render, so a page fills in progressively instead of blocking.
   */
  loadPageResources() {
    // Several images can land in the same frame; coalesce them into a single
    // cache rebuild instead of one per image.
    const page = this.page;
    const resources = this.resources;
    if (!resources.onLoad) resources.onLoad = () => {
      if (this.resources === resources) this.#scheduleSoftInvalidate();
    };
    if (this._pageImageOwner !== page) this._pageImages = null;
    this._pageImageOwner = page;
    const request = resources.loadForPage(page);
    this._pageImageRequest = request;
    request.then((images) => {
      if (this._pageImageRequest !== request) return;
      this._pageImages = images;
      if (images.size) this.#scheduleSoftInvalidate();
    }).catch(console.warn);
  }

  /**
   * Coalesced soft invalidation for content that arrives asynchronously
   * image bitmaps, MathJax rasters, sharper PDF pages.  Bumping `version`
   * makes the renderer treat the cached raster as stale, but the rebuild is
   * deferred while the user is mid-gesture so interactions never stall.
   */
  #scheduleSoftInvalidate() {
    if (this._resInvalidateScheduled) return;
    this._resInvalidateScheduled = true;
    requestAnimationFrame(() => {
      this._resInvalidateScheduled = false;
      this.version++;
      this.renderer.markStale();
      this.requestRender();
    });
  }

  requestRender() {
    if (this._destroyed || this._renderScheduled) return;
    this._renderScheduled = true;
    this._frame = requestAnimationFrame(() => {
      this._frame = null;
      this._renderScheduled = false;
      this.draw();
    });
  }

  /** Force the world-space cache to be rebuilt, content or zoom changed. */
  /**
   * Content changed.
   *
   * With a `region`, only that part of the cached raster is redrawn, which is
   * what keeps a stroke from costing a full page repaint. Without one, the
   * whole raster is rebuilt, which is what a structural change needs.
   *
   * A region may also arrive through `regionFor` on the editor, which lets an
   * operation describe its change once even when the repaint is requested by a
   * hook it does not control, such as the undo stack.
   */
  invalidate(region = null) {
    this.version++;
    const r = region || this.regionFor;
    if (r) this.renderer.invalidateRegion(r);
    else this.renderer.invalidate();
    this.requestRender();
  }

  #historyChanged(action) {
    this.invalidate();
    if (action === 'undo' || action === 'redo') {
      this.loadPageResources();
      this.onContentChange?.();
    }
    this.onSelectionChange?.();
    this.onChange?.();
  }

  recordPageChange(page, label, undo, redo) {
    const onPage = (apply) => () => {
      const index = this.doc.pages.indexOf(page);
      if (index < 0) return;
      this.gotoPage(index);
      apply();
    };
    this.history.push(label, onPage(undo), onPage(redo));
  }

  /**
   * Run `fn` with `region` standing in for the area this operation changes.
   *
   * Inside the call, any repaint request without a region of its own is patched
   * into that box instead of rebuilding the page. Used around a history push,
   * whose change notification arrives before the caller gets a chance to
   * describe what changed.
   */
  withRegion(region, fn) {
    const prev = this.regionFor;
    this.regionFor = region;
    try { return fn(); } finally { this.regionFor = prev; }
  }

  draw() {
    const s = {
      page: this.page,
      camera: this.camera,
      view: this.view,
      dpr: this.dpr,
      version: this.version,
      images: { get: (name) => this.resources.get(name) || this._pageImages?.get(name) },
      backgroundColor: argbToRgba(this.doc.backgroundColor || '#FFFFFFFF'),
      background: { ...this.background, _zoom: this.camera.zoom },
      pdfPages: this._pdfPages || this.page.pdfPages,
      // While a gesture is running the renderer blits a slightly stale raster
      // instead of rebuilding it, and rebuilds once everything settles.
      interacting: this.mode !== 'idle' || (performance.now() - (this._lastCameraChange || 0) < 120),
      live: this.live,
      // The element currently open in the DOM inline editor draws its raw text
      // on the canvas, the transparent textarea sits right on top of it.
      editing: this.inline?.current || null,
      overlay: (ctx, env) => {
        this.currentTool?.overlay?.(this, ctx, env);
        this.overlayExtra?.(ctx, env);
        this.#drawSnapGuides(ctx, env);
        this.#drawSelection(ctx, env);
        this.#drawRuler(ctx, env);
        this.#drawLaser(ctx, env);
      },
    };
    this.renderer.render(s);
    this.syncPdf();
    // Anything that floats over the canvas and has to stay glued to a world
    // position hears about it here, once per painted frame.
    this.onAfterRender?.();
    // The renderer never asks for a frame of its own, so a rebuild it postponed
    // has to be requested again once the gesture is over.  A rebuild it wanted
    // while nothing was in flight has already happened, which keeps this from
    // turning into a loop.
    if (this.renderer.needsRebuild && !s.interacting && !this.renderer.lastStats.direct) this.requestRender();
  }

  /* ---------------------------------------------------------------- *
   * PDF backdrop
   * ---------------------------------------------------------------- */
  syncPdf() {
    const page = this.page;
    const frames = page.pdfPages;
    const pdf = this.pdf;
    if (!frames?.length || !pdf.isOpen) return;
    if (this._pdfRequest) return;
    const scale = this.camera.zoom * this.dpr;
    const { x, y, zoom } = this.camera;
    const { w, h } = this.view;
    let viewport = this._pdfViewport;
    if (viewport?.pdf !== pdf) {
      pdf.onRasterLost = (bitmap) => {
        if (this.pdf !== pdf) return;
        if (this._pdfRequest) this._pdfRequest.rasterLost = true;
        else if (!this._pdfPages?.some((frame) => frame.bitmap === bitmap || frame.detail?.bitmap === bitmap)) return;
        this._pdfKey = null;
        this.renderer.invalidate();
        this.requestRender();
      };
    }
    if (viewport?.pdf !== pdf || viewport.frames !== frames || viewport.x !== x || viewport.y !== y
      || viewport.zoom !== zoom || viewport.scale !== scale || viewport.w !== w || viewport.h !== h) {
      const view = new Rect(x, y, w / zoom, h / zoom);
      viewport = { pdf, frames, x, y, zoom, scale, w, h, ...pdf.viewportPlan(frames, view, scale) };
      this._pdfViewport = viewport;
    }
    const { plans, key } = viewport;
    if (this._pdfKey === key) {
      this._pdfDeferredForInk = false;
      return;
    }
    const now = performance.now();
    const inking = this.mode === 'draw' && (this.tool === 'pen' || this.tool === 'highlighter');
    const inkSettling = now - (this._lastInkFinish ?? -Infinity) < 120;
    const hasVisiblePreviews = plans.every(({ frame, width }, i) => {
      const old = this._pdfPages?.[i];
      return !width || (old?.pageNumber === frame.pageNumber && old.bounds === frame.bounds && hasPdfRaster(old.bitmap));
    });
    if ((inking || inkSettling) && hasVisiblePreviews) {
      this._pdfDeferredForInk = true;
      if (!inking && !this._settleTimer) this.#scheduleSettleRender();
      return;
    }
    // Show the first detailed view promptly and reuse it during follow-up motion.
    const changingCamera = now - (this._lastCameraChange ?? -Infinity) < 120;
    if (changingCamera && hasVisiblePreviews && plans.some((plan) => plan.detail)
      && this._pdfPages?.some((frame) => hasPdfRaster(frame.detail?.bitmap))) return;
    this._pdfDeferredForInk = false;
    const request = { page };
    this._pdfRequest = request;
    const stillCurrent = () => this._pdfRequest === request && this.page === page
      && page.pdfPages === frames && this.pdf === pdf;
    let previewShown = false;
    const showRasters = (list) => {
      if (!stillCurrent() || this._pdfPages === list) return;
      this._pdfPages = list;
      if (!hasVisiblePreviews && !previewShown) this.renderer.invalidate();
      else this.renderer.markStale();
      previewShown = true;
      this.requestRender();
    };
    pdf.bitmapsForViewport(plans, this._pdfPages, stillCurrent, showRasters)
      .then((list) => {
        if (!stillCurrent()) return;
        showRasters(list);
        if (!request.rasterLost) this._pdfKey = key;
        this.#checkBlankBackdrop(page, frames, pdf, list).catch(console.warn);
      })
      .catch((error) => { if (stillCurrent()) this._pdfKey = key; console.warn(error); })
      .finally(() => {
        if (this._pdfRequest !== request) return;
        this._pdfRequest = null;
        this.requestRender();
      });
  }

  /* ---------------------------------------------------------------- *
   * Camera
   * ---------------------------------------------------------------- */
  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    this.view = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
    this.dpr = window.devicePixelRatio || 1;
    this.refreshCanvasRect();
    this.requestRender();
  }

  zoomAt(newZoom, sx, sy) {
    newZoom = clamp(newZoom, MIN_ZOOM, MAX_ZOOM);
    const w = screenToWorld(this.camera, sx, sy);
    this.camera.zoom = newZoom;
    this.camera.x = w.x - sx / newZoom;
    this.camera.y = w.y - sy / newZoom;
    this._lastCameraChange = performance.now();
    this.onCameraChange?.();
    this.requestRender();
    this.#scheduleSettleRender();
  }

  panBy(dxScreen, dyScreen) {
    this.camera.x -= dxScreen / this.camera.zoom;
    this.camera.y -= dyScreen / this.camera.zoom;
    this._lastCameraChange = performance.now();
    this.onCameraChange?.();
    this.requestRender();
    this.#scheduleSettleRender();
  }

  /**
   * One more paint once a camera gesture has stopped.
   *
   * While a gesture is in flight the renderer is allowed to leave the cached
   * raster alone and rebuild it afterwards.  Nothing else would ask for that
   * frame, so without this the board keeps showing the unused raster until the
   * next thing the user touches.
   */
  #scheduleSettleRender() {
    clearTimeout(this._settleTimer);
    this._settleTimer = setTimeout(() => {
      this._settleTimer = null;
      this.requestRender();
    }, 160);
  }

  zoomBy(factor, anchor) {
    const a = anchor || { x: this.view.w / 2, y: this.view.h / 2 };
    this.zoomAt(this.camera.zoom * factor, a.x, a.y);
  }

  /** World rect that should be framed for the current page. */
  contentBounds() {
    return this.boundsOfPage(this.pageIndex);
  }

  /**
   * The page's paper, its PDF backdrop, and its content, in world units.
   *
   * A PDF page that renders as a blank white sheet is *not* paper: boards whose
   * scans were pasted over an empty PDF would otherwise be framed around an
   * empty rectangle.  `blankBackdrop` is filled in once the page has been
   * rasterised, see `syncPdf`, and is undefined while that is unknown — an
   * unknown backdrop counts as paper, i.e. the view a PDF page always had.
   */
  #pageRects(index) {
    const p = this.doc.pages[index];
    let paper = null;
    let content = null;
    if (p && (p.pdfPages || []).length && p.blankBackdrop !== true) {
      for (const pp of p.pdfPages || []) {
        const b = Rect.parse(pp.bounds);
        if (b.w > 0 && b.h > 0) paper = paper ? paper.union(b) : b;
      }
    }
    if (p) {
      for (const e of p.elements) {
        const b = elementBounds(e);
        content = content ? content.union(b) : b;
      }
    }
    return { paper, content };
  }

  /**
   * Where the current page begins: the top-left of its sheet, or the world
   * origin for a page the view is framed around from there instead — a new
   * page, or one whose PDF sheet turned out to be a blank white page and is
   * therefore not a backdrop at all, see `#pageRects`.  Pasting into an empty
   * page puts the picture here, so that it lands where the page itself starts
   * rather than wherever the sheet happens to sit in the world.
   */
  pageStart() {
    if (!this.page || this.page.blankBackdrop === true) return { x: 0, y: 0 };
    let r = null;
    for (const pp of this.page.pdfPages || []) {
      const b = Rect.parse(pp.bounds);
      if (b.w > 0 && b.h > 0) r = r ? r.union(b) : b;
    }
    return r ? { x: r.left, y: r.top } : { x: 0, y: 0 };
  }

  /**
   * Learn whether the current page's PDF sheet is blank, and re-frame the view
   * if that changes how the page should be displayed.  Runs once per PDF page.
   */
  async #checkBlankBackdrop(page, frames, pdf, rasters) {
    if (page._blankProbe === frames || rasters.some((frame) => !hasPdfRaster(frame.bitmap))) return;
    page._blankProbe = frames;
    let blank = true;
    for (const { pageNumber, bitmap } of rasters) {
      if (!(await pdf.pageIsBlank(pageNumber, bitmap))) { blank = false; break; }
    }
    if (this.pdf !== pdf || page.pdfPages !== frames) {
      delete page._blankProbe;
      return;
    }
    if (page.blankBackdrop === blank) return;
    page.blankBackdrop = blank;
    if (this.page !== page) return;
    if (!this._lastCameraChange || performance.now() - this._lastCameraChange > 500) this.centerPage();
    this.renderer.invalidate();
    this.requestRender();
    this.onChange?.();
  }

  /**
   * World rect worth framing for an arbitrary page.
   *
   * A page with an imported PDF is framed by its **paper** — the sheet the
   * annotations were made on — whether or not anything was drawn on it, and
   * whether or not something was pasted past its edge: that is the view such a
   * page has always had.  A page *without* a backdrop has no paper at all, so
   * its content is the page.
   */
  boundsOfPage(index) {
    const { paper, content } = this.#pageRects(index);
    if (!this.doc.pages[index]) return new Rect(0, 0, 1280, 720);
    if (paper) return paper;
    if (content) return content;
    return new Rect(-this.view.w / 2, -this.view.h / 2, this.view.w, this.view.h);
  }

  /**
   * Where a page starts when the view is put on it.
   *
   * A sheet of paper starts at its own top-left and is centred left-right,
   * see `centerPage`, giving the display that a PDF-backed page always had.
   *
   * A page without a backdrop has no paper to frame, so it starts at its
   * **leftmost content**, and at the top of that leftmost column rather than at
   * the global top of the page: a column further right, or a single tall
   * picture, may reach higher, and anchoring there would push the page's real
   * beginning down and leave a blank strip in the top-left corner.
   */
  anchorOfPage(index) {
    const { paper, content } = this.#pageRects(index);
    if (paper) return { left: paper.left, top: paper.top, w: paper.w, centred: true };
    // A page without a backdrop has no sheet to centre: its area starts where
    // its content starts, or — while it is still empty — at the world origin,
    // which is where a new page begins and where pasted content is put.
    if (!content) return { left: 0, top: 0, w: this.view.w / this.camera.zoom, centred: false };
    // Everything that starts at the left edge, give or take a sliver, counts as
    // the leftmost column, scans pasted side by side rarely line up exactly.
    const strip = Math.max(4, Math.min(content.w * 0.04, 160));
    let top = null;
    for (const e of this.doc.pages[index].elements) {
      const b = elementBounds(e);
      if (b.left > content.left + strip) continue;
      top = top == null ? b.top : Math.min(top, b.top);
    }
    // `top` is null only for a page whose elements vanished between the two
    // passes; the content top is then the best answer available.
    return { left: content.left, top: top == null ? content.top : top, w: content.w, centred: false };
  }

  fitPageWidth() {
    const target = this.boundsOfPage(this.pageIndex);
    if (!target.w) return;
    this.setZoom((this.view.w * 0.98) / target.w);
    this.centerPage();
    this.requestRender();
  }

  fitPage() {
    const target = this.boundsOfPage(this.pageIndex);
    if (!target.w || !target.h) return;
    this.setZoom(Math.min(this.view.w / target.w, this.view.h / target.h) * 0.94);
    this.centerPage({ align: 'middle' });
    this.requestRender();
  }

  /** Set the document-wide zoom, keeping the viewport centre fixed. */
  setZoom(z) {
    this.camera.zoom = clamp(z, MIN_ZOOM, MAX_ZOOM);
    const c = this.screenToWorld(this.view.w / 2, this.view.h / 2);
    this.camera.x = c.x - this.view.w / 2 / this.camera.zoom;
    this.camera.y = c.y - this.view.h / 2 / this.camera.zoom;
    this.onCameraChange?.();
    this.onChange?.();
    return this.camera.zoom;
  }

  zoomTo100() {
    const cx = this.camera.x + this.view.w / 2 / this.camera.zoom;
    const cy = this.camera.y + this.view.h / 2 / this.camera.zoom;
    this.camera.zoom = 1;
    this.camera.x = cx - this.view.w / 2;
    this.camera.y = cy - this.view.h / 2;
    this.onCameraChange?.();
    this.onChange?.();
    this.requestRender();
  }

  /* ---------------------------------------------------------------- *
   * Pages
   * ---------------------------------------------------------------- */
  gotoPage(i, { fit = false, align = 'top' } = {}) {
    i = clamp(i, 0, this.pageCount - 1);
    const page = this.doc.pages[i];
    if (i === this.pageIndex && this._visitedPage === page) return;
    this.commitInlineEditor();
    this.cancelGesture();
    this.pageIndex = i;
    this.doc.currentPage = i;
    this._visitedPage = page;
    this.selection.clear();
    this.live = null;
    this._pdfPages = null;
    this._pdfKey = null;
    this.version++;
    if (fit) this.fitPageWidth(); else { this.centerPage({ align }); this.requestRender(); }
    this.onSelectionChange?.();
    this.onChange?.();
    this.loadPageResources();
  }
  nextPage() { this.gotoPage(this.pageIndex + 1); }
  prevPage() { this.gotoPage(this.pageIndex - 1); }

  /**
   * Refuse a change because the board is locked.
   *
   * Every operation that would alter the board asks here first, so locking
   * means one thing everywhere — the pen, the keyboard, the action bar, the
   * menus and the page list all land on the same answer.  Anything that only
   * moves the view or the pointer, such as panning, zooming, selecting and the
   * laser, keeps working, which is the point of locking a board for reading.
   */
  blockedByLock() {
    if (!this.locked) return false;
    this.onLockedAction?.();
    return true;
  }

  addPage(after = this.pageIndex) {
    if (this.blockedByLock()) return;
    this.commitInlineEditor();
    this.cancelGesture();
    const p = createPage({ scale: 1 });
    this.doc.pages.splice(after + 1, 0, p);
    this.history.push('添加画纸',
      () => { this.doc.pages.splice(after + 1, 1); this.gotoPage(Math.max(0, after), { fit: false }); },
      () => { this.doc.pages.splice(after + 1, 0, p); this.gotoPage(after + 1, { fit: false }); });
    this.gotoPage(after + 1);
    this.onContentChange?.();
    this.onChange?.();
  }

  /** Insert a blank page immediately before the current one. */
  addPageBefore(index = this.pageIndex) {
    if (this.blockedByLock()) return;
    this.commitInlineEditor();
    this.cancelGesture();
    const at = Math.max(0, index);
    const p = createPage({ scale: 1 });
    this.doc.pages.splice(at, 0, p);
    this.history.push('在之前插入画纸',
      () => { const i = this.doc.pages.indexOf(p); if (i >= 0) this.doc.pages.splice(i, 1); this.gotoPage(Math.min(at, this.pageCount - 1), { fit: false }); },
      () => { this.doc.pages.splice(at, 0, p); this.gotoPage(at, { fit: false }); });
    this.gotoPage(at);
    this.onContentChange?.();
    this.onChange?.();
  }

  /** Insert a blank page immediately after the current one. */
  addPageAfter(index = this.pageIndex) {
    if (this.blockedByLock()) return;
    this.commitInlineEditor();
    this.cancelGesture();
    const at = Math.min(this.pageCount, index + 1);
    const p = createPage({ scale: 1 });
    this.doc.pages.splice(at, 0, p);
    this.history.push('在之后插入画纸',
      () => { const i = this.doc.pages.indexOf(p); if (i >= 0) this.doc.pages.splice(i, 1); this.gotoPage(Math.min(at - 1, this.pageCount - 1), { fit: false }); },
      () => { this.doc.pages.splice(at, 0, p); this.gotoPage(at, { fit: false }); });
    this.gotoPage(at);
    this.onContentChange?.();
    this.onChange?.();
  }

  duplicatePage(index = this.pageIndex) {
    if (this.blockedByLock()) return;
    this.commitInlineEditor();
    this.cancelGesture();
    const copy = JSON.parse(JSON.stringify(this.doc.pages[index]));
    this.doc.pages.splice(index + 1, 0, copy);
    this.history.push('复制画纸',
      () => { this.doc.pages.splice(index + 1, 1); this.gotoPage(index, { fit: false }); },
      () => { this.doc.pages.splice(index + 1, 0, copy); this.gotoPage(index + 1, { fit: false }); });
    this.gotoPage(index + 1, { fit: false });
    this.onContentChange?.();
    this.onChange?.();
  }

  deletePage(index = this.pageIndex) {
    if (this.pageCount <= 1) return;
    if (this.blockedByLock()) return;
    this.commitInlineEditor();
    this.cancelGesture();
    const [removed] = this.doc.pages.splice(index, 1);
    this.history.push('删除画纸',
      () => { this.doc.pages.splice(index, 0, removed); this.gotoPage(index, { fit: false }); },
      () => { this.doc.pages.splice(index, 1); this.gotoPage(Math.min(index, this.pageCount - 1), { fit: false }); });
    this.gotoPage(Math.min(index, this.pageCount - 1), { fit: false });
    this.onContentChange?.();
    this.onChange?.();
  }

  movePage(from, to) {
    if (!Number.isInteger(from) || !Number.isInteger(to)
      || from === to || from < 0 || to < 0 || from >= this.pageCount || to >= this.pageCount) return;
    if (this.blockedByLock()) return;
    this.commitInlineEditor();
    this.cancelGesture();
    const move = (source, target) => {
      const [page] = this.doc.pages.splice(source, 1);
      this.doc.pages.splice(target, 0, page);
      this.gotoPage(target, { fit: false });
    };
    move(from, to);
    this.history.push('移动画纸', () => move(to, from), () => move(from, to));
    this.onContentChange?.();
    this.onChange?.();
  }

  /* ---------------------------------------------------------------- *
   * Elements
   * ---------------------------------------------------------------- */
  addElement(e, { select = false, record = true, label = '添加' } = {}) {
    if (this.blockedByLock()) return null;
    const page = this.page;
    page.elements.push(e);
    // A new element only changes its own box, so the box is handed to the
    // history push as well: that push asks for a repaint on its own, before the
    // line below runs, and without this it would force a full page rebuild.
    const region = elementPaintBounds(e);
    if (record) {
      this.withRegion(region, () => this.recordPageChange(page, label,
        () => { const i = page.elements.indexOf(e); if (i >= 0) page.elements.splice(i, 1); this.selection.delete(e); },
        () => { page.elements.push(e); }));
    }
    if (select) { this.selection.clear(); this.selection.add(e); this.onSelectionChange?.(); }
    this.invalidate(region);
    this.onContentChange?.();
    this.onChange?.();
    return e;
  }

  /**
   * Add several elements as one shape, a hyperbola is two branches: a single
   * history entry, one undo, and all of them selected together.
   */
  addElements(list, { select = false, record = true, label = '添加' } = {}) {
    if (this.blockedByLock()) return [];
    const items = (list || []).filter(Boolean);
    if (!items.length) return [];
    if (items.length === 1) return [this.addElement(items[0], { select, record, label })];
    const page = this.page;
    for (const e of items) page.elements.push(e);
    if (record) {
      this.recordPageChange(page, label,
        () => {
          for (const e of items) {
            const i = page.elements.indexOf(e);
            if (i >= 0) page.elements.splice(i, 1);
            this.selection.delete(e);
          }
        },
        () => { for (const e of items) page.elements.push(e); });
    }
    if (select) {
      this.selection.clear();
      for (const e of items) this.selection.add(e);
      this.onSelectionChange?.();
    }
    this.invalidate();
    this.onContentChange?.();
    this.onChange?.();
    return items;
  }

  removeElements(list, label = '删除') {
    if (this.blockedByLock()) return;
    const page = this.page;
    const indices = new Map(page.elements.map((e, i) => [e, i]));
    const items = [...new Set(list)].filter((e) => indices.has(e));
    if (!items.length) return;

    // Remember where each element sat so undo can restore the z-order.
    const indexed = items
      .map((e) => ({ e, i: indices.get(e) }))
      .sort((a, b) => a.i - b.i);
    const selectionBefore = new Set(this.selection);

    const detach = () => {
      const removed = new Set(items);
      page.elements = page.elements.filter((e) => !removed.has(e));
      for (const e of items) this.selection.delete(e);
    };
    const reattach = () => {
      for (const { e, i } of indexed) {
        page.elements.splice(i, 0, e);
      }
      this.selection = new Set(selectionBefore);
    };

    detach();
    this.recordPageChange(page, label, reattach, detach);
    this.invalidate();
    this.onContentChange?.();
    this.onSelectionChange?.();
    this.onChange?.();
  }

  deleteSelection() {
    if (!this.selection.size) return;
    this.removeElements([...this.selection]);
  }

  /**
   * Put a copy of the current selection onto another page, keeping the world
   * coordinates so it lands in the same place on the target page.
   */
  copySelectionToPage(target, { move = false } = {}) {
    if (this.blockedByLock()) return 0;
    target = clamp(target, 0, this.pageCount - 1);
    if (target === this.pageIndex) return 0;
    const src = this.page;
    const indexed = src.elements.flatMap((element, index) => this.selection.has(element) ? [{ element, index }] : []);
    if (!indexed.length) return 0;
    const items = clone(indexed.map(({ element }) => element));
    const dst = this.doc.pages[target];
    if (!dst) return 0;

    const add = () => { dst.elements.push(...items); this.onOtherPageChange?.(dst); };
    const remove = () => {
      for (const e of items) {
        const i = dst.elements.indexOf(e);
        if (i >= 0) dst.elements.splice(i, 1);
      }
      this.onOtherPageChange?.(dst);
    };
    const detachSource = () => {
      for (let i = indexed.length - 1; i >= 0; i--) {
        const { element, index } = indexed[i];
        src.elements.splice(index, 1);
        this.selection.delete(element);
      }
    };
    const reattachSource = () => {
      for (const { element, index } of indexed) src.elements.splice(index, 0, element);
      this.selection = new Set(indexed.map(({ element }) => element));
    };

    add();
    if (move) detachSource();
    const label = move ? `移动到第 ${target + 1} 页` : `复制到第 ${target + 1} 页`;
    this.recordPageChange(src, label,
      () => { remove(); if (move) reattachSource(); this.invalidate(); },
      () => { add(); if (move) detachSource(); this.invalidate(); });
    if (move) this.selection.clear();
    this.invalidate();
    this.onSelectionChange?.();
    this.onContentChange?.();
    this.onChange?.();
    return items.length;
  }

  /**
   * Change the primary colour of every selected element.
   *
   * `snapshot: false` paints without writing a history entry, which is what a
   * live colour-picker drag needs: the caller keeps the "before" snapshot and
   * commits it once when the value settles.
   */
  applySelectionColor(argb, { snapshot = true } = {}) {
    if (!this.selection.size) return 0;
    if (this.blockedByLock()) return 0;
    const before = snapshot ? this.snapshot() : null;
    let n = 0;
    for (const e of this.selection) if (tintElement(e, argb)) n++;
    if (n && before) this.commitSnapshot(before, '修改颜色');
    return n;
  }

  /** How many selected elements a colour change would actually touch. */
  colorableSelectionSize() {
    let n = 0;
    for (const e of this.selection) if (canTint(e)) n++;
    return n;
  }

  /**
   * Recolour the selection with one palette swatch.
   *
   * This is what a click on a palette button does.  It is also what Tab /
   * Shift+Tab does while the selection's colour popover is open, which is why
   * the button's element type is irrelevant here: each selected object is
   * tinted in its own way, and the swatch only contributes a hue.
   *
   * @param {string} argb the swatch colour, `#AARRGGBB`
   * @returns {number} how many selected elements changed
   */
  applyPaletteColor(argb) {
    return this.applySelectionColor(argb);
  }

  /** The selection's bounding box in CSS pixels relative to the canvas. */
  selectionScreenRect() {
    const b = this.selectionBounds();
    if (!b) return null;
    const tl = this.worldToScreen(b.left, b.top);
    const br = this.worldToScreen(b.right, b.bottom);
    return { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y };
  }

  /**
   * Snapshot the current page elements for a compound edit.
   *
   * An annotation's little board is **shared** with the snapshot rather than
   * copied.  Its content changes outside this undo stack — the note has an
   * editor of its own, and every stroke in it is an edit to that document — so a
   * snapshot that carried a copy would put a stale drawing back the moment the
   * user undid something else on the page, and a note deleted and brought back
   * with Ctrl+Z would come back as it was however long ago the snapshot was
   * taken.  Everything else is copied as it always was.
   */
  snapshot(selection = null) {
    const page = this.page;
    const elements = selection ? null : page.elements.slice();
    const states = [...(selection || elements)].map((element) => {
      if (element.type !== T.ANNOT) return { element, state: clone(element) };
      const { board, ...fields } = element;
      return { element, state: clone(fields), board };
    });
    return { page, elements, states };
  }

  /** Push a history entry that restores a snapshot taken before an edit. */
  commitSnapshot(before, label) {
    // The last line of defence: a caller that skipped its own check still must
    // not leave a mark, so the page is put back exactly as it was.
    if (this.locked) {
      this.restore(before);
      this.blockedByLock();
      return;
    }
    if (this.page !== before.page) return;
    const after = this.snapshot(before.elements ? null : before.states.map(({ element }) => element));
    this.recordPageChange(before.page, label,
      () => { this.restore(before); },
      () => { this.restore(after); });
    this.invalidate();
    this.onContentChange?.();
    this.onChange?.();
  }

  restore(snap) {
    // Keep element identities so earlier add, delete and edit commands still
    // point at these objects after an undo of a later transform.
    for (const { element, state, board } of snap.states) {
      const liveBoard = element.board || board;
      for (const key of Object.keys(element)) delete element[key];
      Object.assign(element, clone(state));
      if (element.type === T.ANNOT && liveBoard) element.board = liveBoard;
    }
    if (snap.elements) {
      snap.page.elements = snap.elements.slice();
      const present = new Set(snap.elements);
      this.selection = new Set([...this.selection].filter((e) => present.has(e)));
    }
    this.loadPageResources();
    this.invalidate();
  }

  /* ---- annotations ---- */
  /**
   * The annotation whose open/close button is under a world point, if any.
   *
   * The search runs from the top of the page down, and stops at the first
   * annotation that covers the point: a button belongs to the note it is drawn
   * on, so a note underneath cannot steal the click.
   */
  annotToggleAt(p) {
    const tol = 2 / this.camera.zoom;
    const list = this.page.elements;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.type !== T.ANNOT || e.hidden) continue;
      if (!elementBounds(e).expand(tol).containsPoint(p.x, p.y)) continue;
      const t = annotToggleRect(e);
      return t.expand(tol).containsPoint(p.x, p.y) ? e : null;
    }
    return null;
  }

  /**
   * Open or close an annotation.
   *
   * Opening is how a locked board is *read*, so this one is allowed while the
   * board is locked: it changes the footprint of the note, not the content.  The
   * little board inside it is locked with the board it lives on, so nothing can
   * be written into it while the board is locked.
   */
  /** Ask the UI layer to rename an annotation; the dialog is not the editor's. */
  renameAnnotation(e) {
    if (e && e.type === T.ANNOT) this.onRenameAnnotation?.(e);
  }

  toggleAnnotation(e) {
    if (!e || e.type !== T.ANNOT) return;
    annotBoardDoc(e);
    const b = localBounds(e);
    const header = annotHeaderHeight(e);
    const closed = new Rect(b.x, b.y, b.w, header);
    // The board is inset in the note's frame, so the open height carries the gap
    // on both sides of it as well.
    const opened = new Rect(b.x, b.y, b.w, annotOpenHeight(e));
    const wasOpen = !!e.expanded;
    const open = !wasOpen;
    const set = (isOpen) => {
      const next = isOpen ? opened : closed;
      const before = elementBounds(e);
      e.expanded = isOpen;
      e.bounds = next.toString();
      this.invalidate(before);
      this.invalidate(elementBounds(e));
      this.onSelectionChange?.();
      if (!this.locked) this.onContentChange?.();
      this.onChange?.();
      this.requestRender();
    };
    set(open);
    if (!this.locked) this.recordPageChange(this.page, open ? '展开注释' : '收起注释',
      () => set(wasOpen), () => set(open));
  }

  /* ---- selection helpers ---- */
  selectAll() {
    this.selection = new Set(this.page.elements.filter((e) => !e.locked && !e.hidden));
    this.onSelectionChange?.();
    this.requestRender();
  }
  clearSelection() {
    if (!this.selection.size) return;
    this.selection.clear();
    this.onSelectionChange?.();
    this.requestRender();
  }
  toggleSelection(e, add) {
    if (!add) this.selection.clear();
    if (this.selection.has(e)) this.selection.delete(e); else this.selection.add(e);
    this.onSelectionChange?.();
    this.requestRender();
  }
  selectionBounds() {
    let r = new Rect(); let any = false;
    for (const e of this.selection) { const b = elementBounds(e); r = any ? r.union(b) : b; any = true; }
    return any ? r : null;
  }

  /**
   * The frame the selection handles live in: for a single rotated object the
   * un-rotated box plus its rotation; for a multi-selection the plain AABB.
   */
  selectionFrame() {
    const sel = [...this.selection];
    const single = sel.length === 1 ? sel[0] : null;
    const rot = single ? (single.rotation || 0) : 0;
    const local = single ? localBounds(single) : this.selectionBounds();
    return {
      sel, rot, local,
      aabb: rot && local ? boundsOfRotatedRect(local, rot) : local,
    };
  }
  selectInRect(rect, add) {
    if (!add) this.selection.clear();
    for (const e of this.page.elements) {
      if (e.locked || e.hidden) continue;
      if (intersectsRect(e, rect, 2 / this.camera.zoom)) this.selection.add(e);
    }
    this.onSelectionChange?.();
    this.requestRender();
  }
  selectInLasso(pts, add) {
    if (!add) this.selection.clear();
    if (pts.length < 3) return;
    for (const e of this.page.elements) {
      if (e.locked || e.hidden) continue;
      if (insideLasso(e, pts)) this.selection.add(e);
    }
    this.onSelectionChange?.();
    this.requestRender();
  }

  /* ---- z-order ---- */
  reorderSelection(mode) {
    if (this.blockedByLock()) return;
    const list = this.page.elements;
    const sel = list.filter((e) => this.selection.has(e));
    if (!sel.length) return;
    const before = list.slice();
    let rest = list.filter((e) => !this.selection.has(e));
    if (mode === 'front') rest = [...rest, ...sel];
    else if (mode === 'back') rest = [...sel, ...rest];
    else if (mode === 'forward') {
      rest = list.slice();
      for (let i = rest.length - 2; i >= 0; i--) {
        if (this.selection.has(rest[i]) && !this.selection.has(rest[i + 1])) {
          [rest[i], rest[i + 1]] = [rest[i + 1], rest[i]];
        }
      }
    } else if (mode === 'backward') {
      rest = list.slice();
      for (let i = 1; i < rest.length; i++) {
        if (this.selection.has(rest[i]) && !this.selection.has(rest[i - 1])) {
          [rest[i], rest[i - 1]] = [rest[i - 1], rest[i]];
        }
      }
    }
    if (rest.every((element, index) => element === before[index])) return;
    const page = this.page;
    page.elements = rest;
    this.recordPageChange(page, '调整顺序', () => { page.elements = before.slice(); }, () => { page.elements = rest.slice(); });
    this.invalidate();
    this.onContentChange?.();
    this.onChange?.();
  }

  /* ---- clipboard ---- */
  copySelection(cut = false) {
    if (!this.selection.size) return;
    // Copying a locked board is fine and useful — it is how a page of notes is
    // quoted somewhere else — but cutting takes the objects away.
    if (cut && this.blockedByLock()) return;
    const elements = clone([...this.selection]);
    const files = new Map([...pageImageNames({ elements })].map((name) => [name, this.resources.imageSource(name)]));
    this.clipboard = { elements, files, resources: this.resources };
    if (cut) this.deleteSelection();
  }

  async paste(offset = 16) {
    if (!this.clipboard || !this.clipboard.elements.length) return;
    if (this.blockedByLock()) return;
    const clipboard = this.clipboard;
    const page = this.page;
    const resources = this.resources;
    const copies = clone(clipboard.elements);
    if (resources !== clipboard.resources && clipboard.files.size) {
      let files;
      try {
        files = await Promise.all([...clipboard.files].map(async ([name, read]) => [name, await read?.()]));
      } catch (err) {
        this.onResourceError?.(err);
        return;
      }
      if (this.page !== page || this.resources !== resources || this.locked) return;
      if (files.some(([, bytes]) => !bytes)) {
        this.onResourceError?.(new Error('剪贴板中的图片资源缺失'));
        return;
      }
      const names = new Map(files.map(([name, bytes]) => [name, resources.addBytes(bytes, name.split('.').pop())]));
      const updateNames = (elements) => {
        for (const element of elements) {
          if (element.type === T.IMAGE && names.has(element.fileName)) element.fileName = names.get(element.fileName);
          for (const inner of element.board?.pages || []) updateNames(inner.elements);
        }
      };
      updateNames(copies);
    }
    const d = offset / this.camera.zoom;
    for (const element of copies) translateElement(element, d, d);
    this.addElements(copies, { select: true, label: '粘贴' });
    this.loadPageResources();
  }

  duplicateSelection() {
    if (!this.selection.size) return;
    this.copySelection(false);
    this.paste();
  }

  /* ---- transforms on the current selection ---- */
  nudgeSelection(dx, dy) {
    if (!this.selection.size) return;
    if (this.blockedByLock()) return;
    const before = this.snapshot(this.selection);
    for (const e of this.selection) translateElement(e, dx, dy);
    this.commitSnapshot(before, '移动');
  }

  /* ---------------------------------------------------------------- *
   * Tools
   * ---------------------------------------------------------------- */
  /**
   * The toolbar's whole state, as one value.
   *
   * Every open board keeps its own copy: the tool in hand, the three pen slots
   * and their colours, the highlighter, the eraser, the shape and text styles.
   * Switching tabs swaps the lot, so a board left on the pen comes back on the
   * pen even when another board was put on the select tool in between.  What is
   * *not* here belongs to the board itself rather than to the toolbar: the grid
   * style and the camera live with the view, the elements with the document.
   */
  captureToolState() {
    return {
      tool: this.tool,
      prevTool: this.prevTool,
      shapeKind: this.shapeKind,
      shapeCurve: this.shapeCurve,
      pens: this.pens.map((p) => ({ ...p })),
      activePen: this.activePen,
      highlighter: { ...this.highlighter },
      eraserSize: this.eraserSize,
      textStyle: { ...this.textStyle },
      noteStyle: { ...this.noteStyle },
      shapeStyle: { ...this.shapeStyle },
      reactionEmoji: this.reactionEmoji,
      enhanceInk: this.enhanceInk,
      snapEnabled: this.snapEnabled,
      rulerActive: !!this.ruler.active,
    };
  }

  /** Put a toolbar state back, the counterpart of `captureToolState`. */
  applyToolState(state) {
    if (!state) return;
    this.cancelGesture();
    this.tool = state.tool || 'pen';
    this.prevTool = state.prevTool || 'pen';
    this.shapeKind = state.shapeKind;
    this.shapeCurve = state.shapeCurve;
    if (Array.isArray(state.pens) && state.pens.length) this.pens = state.pens.map((p) => ({ ...p }));
    this.activePen = Math.min(Math.max(state.activePen | 0, 0), this.pens.length - 1);
    this.pen = this.pens[this.activePen];
    if (state.highlighter) this.highlighter = { ...state.highlighter };
    if (state.textStyle) this.textStyle = { ...state.textStyle };
    if (state.noteStyle) this.noteStyle = { ...state.noteStyle };
    if (state.shapeStyle) this.shapeStyle = { ...state.shapeStyle };
    if (state.eraserSize != null) this.eraserSize = state.eraserSize;
    if (state.reactionEmoji) this.reactionEmoji = state.reactionEmoji;
    this.enhanceInk = !!state.enhanceInk;
    this.snapEnabled = state.snapEnabled !== false;
    this.ruler.active = !!state.rulerActive;
    this.live = null;
    this.cursor = null;
    this.refreshCursor();
    this.onToolChange?.(this.tool);
    this.requestRender();
  }

  /** Switch between the three pen slots, Alt+1/2/3 in Whiteboard. */
  selectPen(i) {
    if (i < 0 || i >= this.pens.length) return;
    this.activePen = i;
    this.pen = this.pens[i];
    this.setTool('pen');
    this.refreshCursor();
    this.onToolChange?.('pen');
    this.onChange?.();
  }

  setTool(name) {
    if (name === this.tool) return;
    // A locked board only lends the tools that read it: selecting, the marquee,
    // panning and the laser.  Everything else would leave a mark.
    if (this.locked && !READ_ONLY_TOOLS.has(name)) { this.blockedByLock(); return; }
    this.cancelGesture();
    this.prevTool = this.tool;
    this.tool = name;
    this.live = null;
    this.cursor = null;
    this.onToolChange?.(name);
    this.requestRender();
  }

  get currentTool() { return this.tools[this.tool]; }

  cancelGesture() {
    this.currentTool?.cancel?.(this);
    this.mode = 'idle';
    this.live = null;
    this.guides = null;
    this._pinch = null;
    this._rulerDrag = null;
    const pointers = [...this.pointers.keys()];
    this.pointers.clear();
    for (const id of pointers) {
      if (this.canvas.hasPointerCapture?.(id)) this.canvas.releasePointerCapture(id);
    }
    this.canvas.classList.remove('panning');
    this.requestRender();
  }

  /* ---------------------------------------------------------------- *
   * Pointer / keyboard plumbing
   * ---------------------------------------------------------------- */
  #bindEvents() {
    const c = this.canvas;
    c.style.touchAction = 'none';

    c.addEventListener('pointerdown', (ev) => this.#onPointerDown(ev));
    c.addEventListener('pointermove', (ev) => this.#onPointerMove(ev));
    c.addEventListener('pointerup', (ev) => this.#onPointerUp(ev));
    const cancel = (ev) => { if (this.pointers.has(ev.pointerId)) this.cancelGesture(); };
    c.addEventListener('pointercancel', cancel);
    // WebView2 can release capture without ending the gesture. Pointer up,
    // cancellation, leaving the canvas and window blur settle the gesture.
    c.addEventListener('pointerleave', (ev) => {
      if (!c.hasPointerCapture?.(ev.pointerId)) this.#onPointerUp(ev);
    });
    c.addEventListener('dblclick', (ev) => this.#onDblClick(ev));
    c.addEventListener('contextmenu', (ev) => ev.preventDefault());
    c.addEventListener('wheel', (ev) => this.#onWheel(ev), { passive: false });
  }

  #localPoint(ev) {
    const r = this._canvasRect || this.refreshCanvasRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  /** Re-measure the canvas position; cached because pointermove fires often. */
  refreshCanvasRect() {
    this._canvasRect = this.canvas.getBoundingClientRect();
    return this._canvasRect;
  }

  forgetCanvasPosition() { this._canvasRect = null; }

  #onPointerDown(ev) {
    if (ev.button === 2) return;
    if (this.host.querySelector('.wb-inline-editor')) this.commitInlineEditor();
    // Capture keeps the stroke alive when the pointer leaves the canvas. The
    // call throws for a pointer id the browser does not consider active, which
    // happens when the pen was lifted somewhere else first, and letting that
    // escape would abort the whole gesture before it starts.
    try { this.canvas.setPointerCapture?.(ev.pointerId); } catch { /* not captured */ }
    const sp = this.#localPoint(ev);
    const wp = screenToWorld(this.camera, sp.x, sp.y);
    this.pointers.set(ev.pointerId, sp);
    if (this.pointers.size === 2) {
      this.currentTool?.cancel?.(this);
      this.mode = 'pinch';
      this.live = null;
      this.canvas.classList.remove('panning');
      this._pinch = pinchState(this.pointers);
      return;
    }
    const wantsPan = ev.button === 1 || this.spaceDown || this.tool === 'pan';
    if (wantsPan) {
      this.mode = 'pan';
      this._panLast = sp;
      this.canvas.classList.add('panning');
      return;
    }
    const rHit = this.rulerAt(sp);
    if (rHit) {
      this.mode = 'ruler';
      this._rulerDrag = { part: rHit, from: sp, cx: this.ruler.cx, cy: this.ruler.cy };
      this.canvas.style.cursor = rHit === 'rotate' ? 'grab' : 'move';
      return;
    }
    this.mode = 'draw';
    this.currentTool?.down?.(this, wp, ev, sp);
    this.requestRender();
  }

  #onPointerMove(ev) {
    // A fast drag is delivered as one pointermove per frame: the browser folds
    // every sample it could not deliver in time into that event.  Drawing the
    // frame-aligned positions alone leaves the line between two of them as a
    // straight facet, which is exactly the polygon look a quick stroke gets.
    // `getCoalescedEvents` hands the folded samples back, so they all reach the
    // tool and the curve keeps the shape the pointer actually took.
    if (this.mode === 'draw' && typeof ev.getCoalescedEvents === 'function') {
      const burst = ev.getCoalescedEvents();
      if (burst && burst.length) {
        // Only the last sample of the burst is drawn, so the live preview is
        // rebuilt once, at the end: rebuilding it for every folded sample is
        // copying a whole stroke several times per frame for nothing.
        this._bursting = true;
        try {
          for (const sub of burst) {
            if (sub !== ev) this.#pointerMoved(sub);
          }
        } finally {
          this._bursting = false;
        }
      }
    }
    this.#pointerMoved(ev);
  }

  #pointerMoved(ev) {
    const sp = this.#localPoint(ev);
    if (this.mode === 'idle') {
      this.#updateCursor(sp);
      return;
    }
    if (!this.pointers.has(ev.pointerId)) return;
    this.pointers.set(ev.pointerId, sp);

    if (this.mode === 'pinch' && this.pointers.size >= 2) {
      const next = pinchState(this.pointers);
      if (this._pinch) {
        const factor = next.dist / (this._pinch.dist || 1);
        this.zoomAt(this.camera.zoom * factor, this._pinch.cx, this._pinch.cy);
        this.panBy(next.cx - this._pinch.cx, next.cy - this._pinch.cy);
      }
      this._pinch = next;
      return;
    }
    if (this.mode === 'pan') {
      this.panBy(sp.x - this._panLast.x, sp.y - this._panLast.y);
      this._panLast = sp;
      return;
    }
    if (this.mode === 'ruler' && this._rulerDrag) {
      const d = this._rulerDrag;
      const w1 = screenToWorld(this.camera, sp.x, sp.y);
      if (d.part === 'rotate') {
        let a = Math.atan2(w1.y - this.ruler.cy, w1.x - this.ruler.cx);
        if (ev.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
        this.ruler.angle = a;
      } else {
        const w0 = screenToWorld(this.camera, d.from.x, d.from.y);
        this.ruler.cx = d.cx + (w1.x - w0.x);
        this.ruler.cy = d.cy + (w1.y - w0.y);
      }
      this.requestRender();
      return;
    }
    const wp = screenToWorld(this.camera, sp.x, sp.y);
    this.currentTool?.move?.(this, wp, ev, sp);
    this.requestRender();
  }

  #onPointerUp(ev) {
    if (!this.pointers.has(ev.pointerId)) return;
    const sp = this.#localPoint(ev);
    const wp = screenToWorld(this.camera, sp.x, sp.y);
    this.pointers.delete(ev.pointerId);
    try { this.canvas.releasePointerCapture?.(ev.pointerId); } catch { /* never captured */ }
    if (this.mode === 'pinch') {
      if (this.pointers.size < 2) { this.mode = 'idle'; this._pinch = null; }
      return;
    }
    if (this.mode === 'pan') { this.canvas.classList.remove('panning'); this.mode = 'idle'; return; }
    if (this.mode === 'ruler') {
      this.mode = 'idle';
      this._rulerDrag = null;
      this.#updateCursor(sp);
      return;
    }
    if (this.mode === 'draw') {
      this.currentTool?.up?.(this, wp, ev, sp);
      this.mode = 'idle';
      if (this.tool === 'pen' || this.tool === 'highlighter') {
        this._lastInkFinish = performance.now();
        if (this._pdfDeferredForInk) this.#scheduleSettleRender();
      }
    }
    this.requestRender();
  }

  /**
   * Topmost element under a world point.  Text, notes, tables, images and
   * reactions are picked anywhere inside their box; strokes and shapes need
   * the pointer to be near their outline.
   */
  pickAt(p, tol) {
    const t = tol == null ? 6 / this.camera.zoom : tol;
    const list = this.page.elements;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.locked || e.hidden) continue;
      if (IS_OBJECT.has(e.type)) {
        const b = localBounds(e);
        let px = p.x, py = p.y;
        if (e.rotation) { const q = rotatePoint(px, py, b.cx, b.cy, -e.rotation); px = q.x; py = q.y; }
        if (b.containsPoint(px, py)) return e;
        continue;
      }
      if (hitTest(e, p.x, p.y, t)) return e;
    }
    return null;
  }

  /** Elements whose contents can be edited in place. */
  static isEditable(e) {
    return !!e && (e.type === T.TEXT || e.type === T.STICKY || e.type === T.TABLE);
  }

  /**
   * Where a screen point falls on the ruler, if it is showing:
   * 'rotate', the grip at the right end, 'body', or null.
   * The ruler lives above the drawing surface, so it is grabbed before the
   * active tool ever sees the event — exactly like Whiteboard.
   */
  rulerAt(screenPt) {
    const r = this.ruler;
    if (!r.active) return null;
    const w = screenToWorld(this.camera, screenPt.x, screenPt.y);
    const dx = w.x - r.cx, dy = w.y - r.cy;
    const cos = Math.cos(-r.angle), sin = Math.sin(-r.angle);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;
    const k = this.camera.zoom;
    const h = 46 / k;
    const halfW = r.length / 2;
    const grab = 12 / k;
    if (lx < -halfW - grab || lx > halfW + grab) return null;
    if (ly > grab || ly < -h - grab) return null;
    if (lx > halfW - 46 / k) return 'rotate';
    return 'body';
  }

  #onDblClick(ev) {
    const sp = this.#localPoint(ev);
    const wp = screenToWorld(this.camera, sp.x, sp.y);
    const tool = this.currentTool;
    // Tools may handle double-click themselves; otherwise fall back to opening
    // the inline editor for whatever editable object is under the pointer, so
    // double-click works no matter which tool happens to be active.
    if (tool?.dblclick) { tool.dblclick(this, wp, ev, sp); return; }
    const hit = this.pickAt(wp);
    if (Editor.isEditable(hit)) {
      this.selection.clear();
      this.selection.add(hit);
      this.onSelectionChange?.();
      this.editElement(hit, {});
    }
  }

  #onWheel(ev) {
    ev.preventDefault();
    const sp = this.#localPoint(ev);
    if (this.rulerAt(sp)) {
      // Hovering the ruler and scrolling rotates it.
      this.ruler.angle += (ev.deltaY > 0 ? 1 : -1) * (ev.shiftKey ? 0.002 : 0.01);
      this.requestRender();
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      const factor = Math.exp(-ev.deltaY * 0.0022);
      this.zoomAt(this.camera.zoom * factor, sp.x, sp.y);
      return;
    }
    if (ev.shiftKey) this.panBy(-ev.deltaY - ev.deltaX, 0);
    else this.panBy(-ev.deltaX, -ev.deltaY);
  }

  /* ---------------------------------------------------------------- *
   * Selection chrome
   * ---------------------------------------------------------------- */
  #drawSelection(ctx, env) {
    if (!this.selection.size) return;
    const k = env.zoom;
    const frame = this.selectionFrame();
    if (!frame.local) return;
    ctx.save();
    ctx.strokeStyle = '#0F6CBD';
    ctx.lineWidth = 1.4 / k;
    for (const e of this.selection) {
      const b = localBounds(e);
      if (e.rotation && IS_OBJECT.has(e.type)) {
        ctx.save();
        ctx.translate(b.cx, b.cy);
        ctx.rotate(e.rotation);
        ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.restore();
      } else {
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      }
    }
    if (!this._hideHandles) {
      const s = 7 / k;
      ctx.fillStyle = '#FFFFFF';
      ctx.lineWidth = 1.4 / k;
      ctx.strokeStyle = '#0F6CBD';
      for (const h of handlePositions(frame.aabb, frame.rot, frame.local)) {
        ctx.beginPath();
        ctx.rect(h.x - s / 2, h.y - s / 2, s, s);
        ctx.fill();
        ctx.stroke();
      }
      const rh = rotateHandlePosition(frame.aabb, frame.rot, frame.local, 26 / k);
      ctx.beginPath();
      ctx.arc(rh.x, rh.y, s * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(
        frame.rot ? rotatePoint(frame.local.cx, frame.local.top, frame.local.cx, frame.local.cy, frame.rot).x : frame.local.cx,
        frame.rot ? rotatePoint(frame.local.cx, frame.local.top, frame.local.cx, frame.local.cy, frame.rot).y : frame.local.top,
      );
      ctx.lineTo(rh.x, rh.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ---------------------------------------------------------------- *
   * Laser pointer
   * ---------------------------------------------------------------- */
  startLaser(pts) {
    this.laser = { pts: pts ? pts.slice() : [], t: performance.now() };
    this.#laserTick();
  }

  pulseLaser(pts) {
    if (pts && pts.length) this.laser = { pts: pts.slice(), t: performance.now() };
    this.#laserTick();
  }

  clearLaser() { this.laser = null; this.requestRender(); }

  #laserTick() {
    if (this._laserRunning) return;
    this._laserRunning = true;
    const step = () => {
      if (!this.laser) { this._laserRunning = false; this.requestRender(); return; }
      const age = performance.now() - this.laser.t;
      if (age > 1800) { this.laser = null; this._laserRunning = false; this.requestRender(); return; }
      this.requestRender();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  #drawLaser(ctx, env) {
    if (!this.laser || this.laser.pts.length < 2) return;
    const age = performance.now() - this.laser.t;
    const alpha = clamp(1 - age / 1800, 0, 1);
    const k = env.zoom;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(232,17,37,0.30)';
    ctx.lineWidth = 12 / k;
    ctx.beginPath();
    ctx.moveTo(this.laser.pts[0].x, this.laser.pts[0].y);
    for (const p of this.laser.pts) ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,60,80,0.95)';
    ctx.lineWidth = 4 / k;
    ctx.stroke();
    const tip = this.laser.pts[this.laser.pts.length - 1];
    const g = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, 16 / k);
    g.addColorStop(0, 'rgba(255,120,130,0.95)');
    g.addColorStop(1, 'rgba(255,60,80,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(tip.x, tip.y, 16 / k, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /* ---------------------------------------------------------------- *
   * Snap guides
   * ---------------------------------------------------------------- */
  #drawSnapGuides(ctx, env) {
    if (!this.guides || !this.guides.length) return;
    const k = env.zoom;
    const pad = 40 / k;
    ctx.save();
    ctx.strokeStyle = '#E71125';
    ctx.lineWidth = 1 / k;
    ctx.setLineDash([5 / k, 4 / k]);
    for (const g of this.guides) {
      ctx.beginPath();
      if (g.axis === 'x') { ctx.moveTo(g.at, g.from - pad); ctx.lineTo(g.at, g.to + pad); }
      else { ctx.moveTo(g.from - pad, g.at); ctx.lineTo(g.to + pad, g.at); }
      ctx.stroke();
    }
    ctx.restore();
  }

  #drawRuler(ctx, env) {    const r = this.ruler;
    if (!r.active && !this._showRulerGhost) return;
    const k = env.zoom;
    ctx.save();
    ctx.translate(r.cx, r.cy);
    ctx.rotate(r.angle);
    const h = 46, w = r.length;
    const grd = ctx.createLinearGradient(0, -h, 0, 0);
    grd.addColorStop(0, 'rgba(250,250,250,0.97)');
    grd.addColorStop(1, 'rgba(214,222,232,0.97)');
    ctx.fillStyle = grd;
    ctx.strokeStyle = 'rgba(90,100,115,0.85)';
    ctx.lineWidth = 1 / k;
    ctx.beginPath();
    ctx.rect(-w / 2, -h, w, h);
    ctx.fill();
    ctx.stroke();
    // ticks
    ctx.strokeStyle = 'rgba(70,80,95,0.75)';
    ctx.beginPath();
    for (let x = -w / 2; x <= w / 2; x += 5) {
      const big = Math.round(x) % 25 === 0;
      ctx.moveTo(x, -h);
      ctx.lineTo(x, -h + (big ? 12 : 6));
    }
    ctx.stroke();
    ctx.restore();
  }

  handleAt(screenPt) {
    if (!this.selection.size || this._hideHandles) return null;
    const frame = this.selectionFrame();
    if (!frame.local) return null;
    const s = 9;
    for (const h of handlePositions(frame.aabb, frame.rot, frame.local)) {
      const sp = worldToScreen(this.camera, h.x, h.y);
      if (Math.abs(sp.x - screenPt.x) <= s && Math.abs(sp.y - screenPt.y) <= s) return h.id;
    }
    const rh = rotateHandlePosition(frame.aabb, frame.rot, frame.local, 26 / this.camera.zoom);
    const sp = worldToScreen(this.camera, rh.x, rh.y);
    if (Math.hypot(sp.x - screenPt.x, sp.y - screenPt.y) <= s) return 'rotate';
    return null;
  }

  /** Which cursor to show for a hovered handle id. */
  static handleCursor(id) {
    return { nw: 'nwse-resize', n: 'ns-resize', ne: 'nesw-resize', e: 'ew-resize', se: 'nwse-resize', s: 'ns-resize', sw: 'nesw-resize', w: 'ew-resize', rotate: 'grab' }[id] || 'default';
  }

  /* ---------------------------------------------------------------- *
   * Inline editors are provided by the UI layer
   * ---------------------------------------------------------------- */
  commitInlineEditor() { this.inline?.commit(true); }

  /** Open the inline DOM editor for a text box, sticky note or table. */
  editElement(e, opts = {}) {
    if (!this.inline) return;
    if (this.blockedByLock()) return;
    this.inline.onCommit = (target, info) => {
      if (info.changed) return;
      // A brand-new, still-empty object is discarded instead of left behind.
      const empty = (target.type === T.TEXT || target.type === T.STICKY) && !String(target.text || '').trim();
      if (empty) this.removeElements([target], '取消添加');
    };
    this.inline.edit(e, opts);
  }

  screenToWorld(sx, sy) { return screenToWorld(this.camera, sx, sy); }
  worldToScreen(wx, wy) { return worldToScreen(this.camera, wx, wy); }

  #updateCursor(sp) {
    const h = this.handleAt(sp);
    if (h) { this.canvas.style.cursor = Editor.handleCursor(h); return; }
    if (this.spaceDown) { this.canvas.style.cursor = 'grab'; return; }
    const r = this.rulerAt(sp);
    if (r) { this.canvas.style.cursor = r === 'rotate' ? 'grab' : 'move'; return; }
    // The open/close button of an annotation is a button wherever the pointer
    // is: it says so with the pointer cursor even on a locked board.
    if (this.tool === 'select' || this.tool === 'marquee') {
      const wp = this.screenToWorld(sp.x, sp.y);
      if (this.annotToggleAt(wp)) { this.canvas.style.cursor = 'pointer'; return; }
    }
    this.canvas.style.cursor = this.currentTool?.cursor || 'default';
  }

  refreshCursor() { this.canvas.style.cursor = this.currentTool?.cursor || 'default'; }
}

/* ------------------------------------------------------------------ *
 * Recolouring
 * ------------------------------------------------------------------ */
/** Elements that have a colour of their own a palette click can change. */
const TINTABLE = new Set([
  T.INK, T.HIGHLIGHTER, T.LINE, T.RECT, T.ELLIPSE, T.ARROW, T.DOUBLE_ARROW,
  T.POLYLINE, T.TRIANGLE, T.DIAMOND, T.PENTAGON, T.HEXAGON, T.STAR,
  T.PARALLELOGRAM, T.BLOCK_ARROW, T.TEXT, T.STICKY, T.TABLE, T.ANNOT,
]);

export function canTint(e) { return TINTABLE.has(e.type); }

/**
 * Give one element the picked colour, in that element's own way.
 *
 * A palette click chooses a **hue** and nothing else, so a mixed selection is
 * recoloured per object rather than stamped with one value: a pen stroke takes
 * the colour at the transparency it was drawn with, and so stays solid; a
 * straight or freehand highlighter keeps the transparency of its band; a sticky
 * note keeps its own alpha; text recolours its glyphs; a filled shape recolours
 * its outline and its fill.  Pictures and reactions have no colour of their own
 * and are left completely alone.
 *
 * @returns {boolean} whether this element changed
 */
export function tintElement(e, argb) {
  if (!canTint(e)) return false;
  const hue = argbToHex(argb);
  switch (e.type) {
    case T.INK:
      // reading the alpha off the stroke keeps a translucent pen translucent
      e.stroke = hexToArgb(hue, argbAlpha(e.stroke));
      if (e.inkGradient) delete e.inkGradient;
      return true;
    case T.HIGHLIGHTER:
      e.stroke = hexToArgb(hue, argbAlpha(e.stroke));
      return true;
    case T.TEXT:
      e.textColor = hexToArgb(hue, argbAlpha(e.textColor));
      return true;
    case T.STICKY:
      e.color = hexToArgb(hue, argbAlpha(e.color));
      return true;
    case T.ANNOT:
      // The card of an annotation, exactly like a sticky note's paper.
      e.color = hexToArgb(hue, argbAlpha(e.color));
      return true;
    case T.TABLE:
      e.stroke = hexToArgb(hue, argbAlpha(e.stroke));
      return true;
    default:
      // shapes and lines: the outline, plus the fill when the shape has one
      e.stroke = hexToArgb(hue, argbAlpha(e.stroke));
      if (e.filled && e.fill) e.fill = hexToArgb(hue, argbAlpha(e.fill));
      return true;
  }
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */
function bucket(z) {
  return Math.round(Math.log2(Math.max(z, 0.01)) * 2) / 2;
}

function pinchState(pointers) {
  const [a, b] = [...pointers.values()];
  return {
    dist: Math.hypot(a.x - b.x, a.y - b.y),
    cx: (a.x + b.x) / 2,
    cy: (a.y + b.y) / 2,
  };
}

export { screenToWorld, worldToScreen, rotatePoint, rectFromPoints, boundsOfRotatedRect, hitTest, elementPoints, elementBounds, elementCenter, translateElement, scaleElement, rotateElement };
export { handlePositions, rotateHandlePosition };
