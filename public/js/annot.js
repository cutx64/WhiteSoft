/**
 * The little whiteboard inside an annotation.
 *
 * A panel is a second editor laid exactly over the board the main canvas draws
 * under the annotation's title bar: same document, same rectangle, same fit.
 * The canvas underneath keeps showing that content, so thumbnails and exported
 * pictures have it too, and the panel is only the part that takes the pen.  A
 * panel exists while its note is open and on screen; closing the note, or
 * scrolling it away, keeps the document and drops the editor.
 */
import { Editor } from './editor.js';
import { InlineEditor } from './inlineeditor.js';
import { History } from './history.js';
import { TOOLS } from './tools.js';
import { el } from './util.js';
import { ICONS } from './ui.js';
import { SelectionBar } from './selectionbar.js';
import {
  T, elementBounds, annotBoardRect, annotBoardDoc, ANNOT_PAGE_W,
} from './elements.js';

/** Toolbar entries: the tool id, the tooltip and the icon name. */
const TOOL_BUTTONS = [
  ['select', '选择 · 移动与缩放', 'select'],
  ['pen', '笔', 'pen'],
  ['highlighter', '荧光笔', 'highlighter'],
  ['eraser', '橡皮', 'eraser'],
  ['shape', '形状', 'shape'],
  ['text', '文字', 'text'],
  ['table', '表格', 'table'],
];

const COLORS = ['#FF1F1F1F', '#FFE81123', '#FF0F6CBD', '#FF10893E', '#FFF2B01E', '#FF8A4FD8'];

function icon(name, size = 16) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none"`
    + ' stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'
    + `${ICONS[name] || ICONS.more || ''}</svg>`;
}

export class AnnotLayer {
  /** @param {any} app the application, for the parent editor and the dirty flag */
  constructor(app) {
    this.app = app;
    /** @type {Map<object, any>} annotation element -> open panel */
    this.panels = new Map();
    this.host = app.editor.host;
    /** The panel the pointer last went into, if any; see `keyTarget`. */
    this.focused = null;
    // Touching the board the notes sit on takes the keys back to it.
    app.editor.canvas.addEventListener('pointerdown', () => { this.focused = null; }, true);
  }

  get editor() { return this.app.editor; }

  /** The tools a note's board offers, in the order its toolbar shows them. */
  get toolOrder() { return TOOL_BUTTONS.map(([id]) => id); }

  /**
   * The panel that should receive the keyboard, or null.
   *
   * Keys go to a note's board only when the pointer went into it *and* the note
   * is still selected on the board behind: that is the one case where the user
   * clearly means "I am typing into this note".  Without the selection, or with
   * the pointer back on the board, every shortcut belongs to the board as it
   * always did.
   */
  keyTarget() {
    const rec = this.focused;
    if (!rec) return null;
    const e = rec.element;
    if (!e || !this.editor.selection.has(e)) return null;
    if (!this.panels.has(e)) return null;
    return rec;
  }

  /** Apply the document lock immediately, even if the parent does not repaint. */
  syncLock() {
    for (const rec of this.panels.values()) this.#syncPanelLock(rec);
  }

  #syncPanelLock(rec) {
    const ed = rec.ed;
    const locked = this.editor.locked;
    if (ed.locked === locked) return;
    ed.locked = locked;
    if (locked) {
      ed.cancelGesture();
      ed.setTool('select');
    }
  }

  /** The toolbar and keyboard must go through the same guarded history path. */
  changeHistory(rec, redo = false) {
    const ed = rec.ed;
    // Check the parent as well: the child may not have received its next frame.
    if (this.editor.blockedByLock() || ed.blockedByLock()) return;
    ed.commitInlineEditor();
    // Editor's history callback refreshes resources and notifies the parent
    // of successful undo/redo; do not invalidate or mark dirty twice.
    if (redo) ed.history.redo();
    else ed.history.undo();
  }

  /** Zoom one note's board around its middle; Ctrl+= / Ctrl+- while typing in it. */
  zoomBy(rec, factor) {
    const ed = rec?.ed;
    if (!ed) return;
    const fit = ed.view.w > 0 ? ed.view.w / ANNOT_PAGE_W : 1;
    const next = Math.min(fit * 4, Math.max(fit * 0.35, ed.camera.zoom * factor));
    const cx = ed.view.w / 2;
    const cy = ed.view.h / 2;
    const wx = ed.camera.x + cx / ed.camera.zoom;
    const wy = ed.camera.y + cy / ed.camera.zoom;
    ed.camera.zoom = next;
    ed.camera.x = wx - cx / next;
    ed.camera.y = wy - cy / next;
    ed.invalidate();
    ed.requestRender();
  }

  /** Bring the set of panels in line with what is open and on screen. */
  sync() {
    const ed = this.editor;
    const page = ed.page;
    if (!page) { this.destroy(); return; }
    const seen = new Set();
    for (const e of page.elements) {
      if (e.type !== T.ANNOT || e.hidden || !e.expanded) continue;
      const rect = annotBoardRect(e);
      if (!rect) continue;
      const x0 = (rect.x - ed.camera.x) * ed.camera.zoom;
      const y0 = (rect.y - ed.camera.y) * ed.camera.zoom;
      const x1 = x0 + rect.w * ed.camera.zoom;
      const y1 = y0 + rect.h * ed.camera.zoom;
      // A note that is off screen keeps its document, not its editor.
      if (x1 < -40 || y1 < -40 || x0 > ed.view.w + 40 || y0 > ed.view.h + 40) continue;
      seen.add(e);
      const rec = this.panels.get(e);
      if (rec) this.#place(rec, e);
      else this.#open(e);
    }
    for (const [e, rec] of this.panels) {
      if (!seen.has(e)) this.#close(e, rec);
    }
  }

  destroy() {
    for (const [e, rec] of [...this.panels]) this.#close(e, rec);
  }

  commitEditors() {
    for (const { ed } of this.panels.values()) {
      if (ed.mode !== 'idle') ed.cancelGesture();
      ed.commitInlineEditor();
    }
  }

  hasActiveGesture() {
    return [...this.panels.values()].some(({ ed }) => ed.mode !== 'idle');
  }

  #open(e) {
    const body = el('div', { class: 'wb-annot' });
    const canvas = el('canvas', { class: 'wb-annot-canvas' });
    const tools = el('div', { class: 'wb-annot-tools' });
    body.append(canvas, tools);
    this.host.append(body);

    const ed = new Editor(canvas, body);
    ed.inline = new InlineEditor(ed);
    ed.resources = this.editor.resources;
    ed.history = new History();
    ed.setDocument(annotBoardDoc(e), { resources: this.editor.resources, history: ed.history });
    ed.onLockedAction = () => this.editor.onLockedAction?.();
    ed.onResourceError = (err) => this.app.editor.onResourceError?.(err);

    const rec = { element: e, body, canvas, tools, ed, buttons: new Map(), bar: null };
    this.panels.set(e, rec);
    this.#place(rec, e);
    this.#buildTools(rec);

    // The note's board is a board: selecting something in it brings up the same
    // action bar the board behind has, bound to this editor — so a text box in
    // a note can be restyled with the same panel as a text box anywhere else.
    rec.bar = new SelectionBar(this.app.ui, ed);
    rec.bar.update();

    // A press inside the panel is what says "the keys belong to this board now".
    body.addEventListener('pointerdown', () => { this.focused = rec; }, true);

    ed.onContentChange = () => {
      // The parent's cached picture holds this content as well, so it has to go
      // when the note changes; the note itself is now unsaved.
      const parent = this.editor;
      parent.invalidate(elementBounds(e));
      parent.renderer.markStale();
      parent.requestRender();
      this.app.markModified?.();
    };
    ed.onToolChange = () => this.#syncTools(rec);
    ed.onSelectionChange = () => { this.#syncTools(rec); rec.bar?.update(); };
    // The bar rides above the selection, so it has to be repositioned wherever
    // the board scrolls, zooms or repaints.
    ed.onAfterRender = () => rec.bar?.update();
    this.#syncTools(rec);
  }

  #close(e, rec) {
    try { rec.ed?.inline?.commit?.(); } catch { /* the editor is going away */ }
    if (this.focused === rec) this.focused = null;
    rec.bar?.remove();
    rec.ed?.destroy?.();
    rec.body.remove();
    this.panels.delete(e);
  }

  /** Put the panel exactly over the board rectangle the canvas draws. */
  #place(rec, e) {
    const ed = this.editor;
    const rect = annotBoardRect(e);
    if (!rect) return;
    const z = ed.camera.zoom;
    const x = Math.round((rect.x - ed.camera.x) * z);
    const y = Math.round((rect.y - ed.camera.y) * z);
    const w = Math.max(1, Math.round(rect.w * z));
    const h = Math.max(1, Math.round(rect.h * z));
    const st = rec.body.style;
    if (rec.x !== x || rec.y !== y) {
      rec.x = x;
      rec.y = y;
      st.left = `${x}px`;
      st.top = `${y}px`;
      rec.ed.forgetCanvasPosition();
    }
    if (rec.w !== w || rec.h !== h) {
      const ratio = rec.w ? w / rec.w : null;
      rec.w = w;
      rec.h = h;
      st.width = `${w}px`;
      st.height = `${h}px`;
      rec.ed.resize();
      if (ratio == null) this.#fitCamera(rec);
      else rec.ed.camera.zoom *= ratio;
    }
    this.#syncPanelLock(rec);
  }

  /** The page fills the panel: one world unit is one CSS pixel at zoom 1. */
  #fitCamera(rec) {
    const ed = rec.ed;
    if (!ed) return;
    const k = ed.view.w > 0 ? ed.view.w / ANNOT_PAGE_W : 1;
    ed.camera.x = 0;
    ed.camera.y = 0;
    ed.camera.zoom = k;
    ed.invalidate();
    ed.requestRender();
  }

  #buildTools(rec) {
    const ed = rec.ed;
    for (const [id, title, ico] of TOOL_BUTTONS) {
      if (!TOOLS[id]) continue;
      const b = el('button', {
        class: 'wb-annot-tool', type: 'button', title, html: icon(ico),
        onpointerdown: (ev) => ev.preventDefault(),
        onclick: () => { ed.setTool(id); this.#syncTools(rec); },
      });
      rec.buttons.set(id, b);
      rec.tools.append(b);
    }
    rec.tools.append(el('span', { class: 'wb-annot-gap' }));

    const undo = el('button', {
      class: 'wb-annot-tool', type: 'button', title: '撤销', html: icon('undo'),
      onpointerdown: (ev) => ev.preventDefault(),
      onclick: () => this.changeHistory(rec),
    });
    const redo = el('button', {
      class: 'wb-annot-tool', type: 'button', title: '重做', html: icon('redo'),
      onpointerdown: (ev) => ev.preventDefault(),
      onclick: () => this.changeHistory(rec, true),
    });
    rec.tools.append(undo, redo);
    rec.tools.append(el('span', { class: 'wb-annot-gap' }));

    const swatches = el('div', { class: 'wb-annot-colors' });
    for (const c of COLORS) {
      swatches.append(el('button', {
        class: 'wb-annot-swatch', type: 'button', title: c,
        style: `background:#${c.slice(3)}`,
        onpointerdown: (ev) => ev.preventDefault(),
        onclick: () => {
          if (rec.ed.selection.size) { rec.ed.applySelectionColor(c); return; }
          rec.ed.pen.color = c;
          rec.ed.highlighter.color = '#5A' + c.slice(3);
          for (const n of swatches.children) n.classList.toggle('active', n.title === c);
        },
      }));
    }
    swatches.firstChild?.classList.add('active');
    rec.tools.append(swatches);

    rec.width = el('input', {
      class: 'wb-annot-width', type: 'range', min: '0.5', max: '12', step: '0.5',
      value: String(ed.pen.width), title: '粗细',
      onpointerdown: (ev) => ev.stopPropagation(),
      oninput: (ev) => {
        const v = Number(ev.target.value) || 1;
        ed.pen.width = v;
        ed.highlighter.width = Math.max(v * 4, 12);
      },
    });
    rec.tools.append(rec.width);
  }

  #syncTools(rec) {
    const ed = rec.ed;
    for (const [id, b] of rec.buttons) b.classList.toggle('active', ed.tool === id);
    if (rec.width) rec.width.value = String(ed.pen.width);
  }
}
