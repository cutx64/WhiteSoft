/**
 * Floating action bar for the current selection.
 *
 * Appears just below the selection's bounding box and carries the operations
 * that are useful once something is selected: opening a single text box or
 * sticky for editing, restyling sticky notes, recolouring, copying the
 * selection onto another page, clipboard actions and z-order.
 */
import { el, $, $$, argbToHex, argbToRgba, clamp } from './util.js';
import { T, PALETTE, IS_OBJECT, TEXT_FONTS } from './elements.js';
import { MATH_FONTS, DEFAULT_MATH_FONT } from './mathtext.js';
import { canTint } from './editor.js';
import { colorPicker } from './colorpicker.js';
import { splitImage, splitFractionAt, clampSplitFraction } from './imagesplit.js';

const ICON = {
  color: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 3v18"/><path d="M8 11l-2 2 2 2M16 11l2 2-2 2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  prev: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  page: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
  front: '<rect x="3" y="3" width="12" height="12" rx="1"/><path d="M9 21h12V9"/>',
  back: '<rect x="9" y="9" width="12" height="12" rx="1"/><path d="M15 3H3v12"/>',
  bottom: '<rect x="9" y="9" width="12" height="12" rx="1"/><path d="M15 3H3v12"/><path d="M3 21h18"/>',
  duplicate: '<rect x="3" y="3" width="12" height="12" rx="1"/><rect x="9" y="9" width="12" height="12" rx="1"/>',
  scissors: '<circle cx="6" cy="6" r="2.4"/><circle cx="6" cy="18" r="2.4"/><path d="M20 4L8.6 15.4M20 20L8.6 8.6"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M15 6l3 3"/>',
  style: '<rect x="3.5" y="4.5" width="17" height="15" rx="4"/><path d="M7.5 10h9M7.5 14h5"/>',
  font: '<path d="M5 19l6-14h2l6 14"/><path d="M8 13h8"/>',
};

const svg = (d, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export class SelectionBar {
  /**
   * @param {import('./ui.js').UI} ui
   * @param {import('./editor.js').Editor} [editor] the editor it acts on; a
   *   note's own board gets a bar of its own, bound to its own editor
   */
  constructor(ui, editor = ui.editor) {
    this.ui = ui;
    this.editor = editor;
    this.node = null;
    this.popover = null;
    this.hidden = false;
  }

  /** True for the bar of the board the window is showing. */
  get isMain() { return this.editor === this.ui.editor; }

  get visible() { return !!this.node && !this.node.classList.contains('hidden'); }

  /** Called on every render; keeps the bar glued to the selection. */
  update() {
    const ed = this.editor;
    const rect = ed.selection.size ? ed.selectionScreenRect() : null;
    // Hidden while a drag/transform is in flight so it can never swallow the
    // gesture, and while text is being edited inline.
    const busy = ed.mode !== 'idle';
    if (!rect || this.hidden || busy || ed.inline?.isEditing) { this.remove(); return; }
    // The bar's contents depend on what is selected, because a single text
    // box can be opened for editing and sticky notes can be restyled, so
    // rebuild it only when that shape changes.
    const shape = this.shape();
    if (!this.node || this.shapeKey !== shape) {
      this.shapeKey = shape;
      this.build();
    }
    this.position(rect);
  }

  /** Identity of the current selection as far as the bar's buttons are concerned. */
  shape() {
    const sel = [...this.editor.selection];
    const single = sel.length === 1 ? sel[0].type : 0;
    const sticky = sel.filter((e) => e.type === T.STICKY).length;
    const annot = sel.filter((e) => e.type === T.ANNOT).length;
    // The counts of the types that decide which buttons exist belong in the
    // key: one sticky note and one annotation are not the same bar.
    return `${sel.length}|${single}|${sticky}|${annot}`;
  }

  build() {
    const ed = this.editor;
    const sel = [...ed.selection];
    const only = sel.length === 1 ? sel[0] : null;
    const editable = only && (only.type === T.TEXT || only.type === T.STICKY) ? only : null;
    const stickies = sel.filter((e) => e.type === T.STICKY);
    const annots = sel.filter((e) => e.type === T.ANNOT);

    // Rebuilding detaches the buttons a popover/flyout may be anchored to.
    if (this.node && this.ui.flyoutAnchor && this.node.contains(this.ui.flyoutAnchor)) this.ui.closeFlyout();
    this.closePopover();
    this.node?.remove();

    const b = (icon, title, fn, cls = '') => el('button', {
      class: `wb-selbtn ${cls}`, type: 'button', title,
      html: svg(ICON[icon]),
      onpointerdown: (e) => e.stopPropagation(),
      onclick: (e) => { e.stopPropagation(); fn(e.currentTarget); },
    });

    this.node = el('div', { class: 'wb-selbar' },
      // Editing a single text box / sticky straight from the bar saves the
      // double click that would otherwise be needed.
      editable ? b('edit', only.type === T.STICKY ? '编辑便签文字' : '编辑文字',
        () => ed.editElement(only, { selectAll: false })) : null,
      only && only.type === T.ANNOT ? b('edit', '改注释标题 · 双击标题也可以',
        () => this.ui.app.renameAnnotation(only)) : null,
      // Right beside the edit button: the typeface and the size of the box that
      // is about to be edited, for the text and the formulas in it separately.
      only && only.type === T.TEXT ? b('font', '改变字体大小 · 字体与字号',
        (btn) => this.openFontPanel(btn)) : null,
      editable ? el('div', { class: 'wb-selbar-sep' }) : null,
      b('color', '改变颜色', (btn) => this.openColorPicker(btn)),
      // Cut in two: only offered for a single picture, where it means something.
      (only && only.type === T.IMAGE)
        ? b('split', '切割图片 · 水平或竖直切成两半', (btn) => this.openSplitImage(btn))
        : null,
      stickies.length ? b('style', `便签样式 · 圆角 / 颜色 / 透明度 — 已选 ${stickies.length} 张`,
        (btn) => this.ui.openStickyStyleFlyout(btn, ed)) : null,
      !stickies.length && annots.length ? b('style', '注释样式 · 标题 / 字体 / 颜色 / 透明度',
        (btn) => this.ui.openAnnotStyleFlyout(btn, ed)) : null,
      // Copying onto another page is a board command: a note's board has one
      // page, and offering it there would only be a button that does nothing.
      this.isMain ? el('div', { class: 'wb-selbar-sep' }) : null,
      this.isMain ? b('prev', '复制到上一页', () => this.copyTo(-1)) : null,
      this.isMain ? b('next', '复制到下一页', () => this.copyTo(1)) : null,
      this.isMain ? b('page', '复制到指定页…', () => this.openPagePrompt()) : null,
      el('div', { class: 'wb-selbar-sep' }),
      b('copy', '复制 · Ctrl+C', () => { ed.copySelection(false); this.ui.toast('已复制'); }),
      b('duplicate', '再制 · Ctrl+D', () => ed.duplicateSelection()),
      b('trash', '删除 · Delete', () => {
        // The window's own delete knows about pages and inline editors; the bar
        // of a note's board deletes from that board and nothing else.
        if (this.isMain) { this.ui.app.deleteSelection(); return; }
        if (ed.inline?.isEditing) ed.inline.commit(true);
        ed.deleteSelection();
        this.ui.app?.markModified?.();
      }, 'danger'),
      el('div', { class: 'wb-selbar-sep' }),
      b('front', '置于顶层', () => ed.reorderSelection('front')),
      b('back', '置于底层', () => ed.reorderSelection('back')),
      b('bottom', '移到图层最底层', () => { ed.reorderSelection('back'); this.ui.toast('已移到最底层', 'ok', 1400); }),
      b('close', this.isMain ? '隐藏操作栏 · 工具栏「操作栏」按钮可恢复' : '隐藏这块的操作栏', () => {
        this.hidden = true;
        if (this.isMain) this.ui.showSelectionBar(true);
        this.remove();
      }),
    );
    this.node.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.editor.host.append(this.node);
  }

  remove() {
    this.closePopover();
    this.node?.remove();
    this.node = null;
    this.shapeKey = null;
  }

  position(rect) {
    const host = this.editor.host.getBoundingClientRect();
    const w = this.node.offsetWidth || 300;
    const h = this.node.offsetHeight || 34;
    const left = rect.x + rect.w / 2 - w / 2;
    // Below the selection by default: the rotate grip lives directly above it.
    let top = rect.y + rect.h + 16;
    if (top + h > host.height - 6) top = rect.y - h - 40;
    this.node.style.left = clamp(left, 6, Math.max(6, host.width - w - 6)) + 'px';
    this.node.style.top = clamp(top, 6, Math.max(6, host.height - h - 6)) + 'px';
  }

  /* ---------------------------------------------------------------- */
  copyTo(delta) {
    const ed = this.editor;
    const target = ed.pageIndex + delta;
    if (target < 0 || target >= ed.pageCount) {
      this.ui.toast(delta < 0 ? '已经是第一页' : '已经是最后一页', 'warn', 1600);
      return;
    }
    const n = ed.copySelectionToPage(target);
    if (n) this.ui.toast(`已复制 ${n} 个对象到第 ${target + 1} 页`, 'ok');
  }

  copyToPage(index) {
    const ed = this.editor;
    const n = ed.copySelectionToPage(index);
    if (n) this.ui.toast(`已复制 ${n} 个对象到第 ${index + 1} 页`, 'ok');
    return n;
  }

  openPagePrompt() {
    const ed = this.editor;
    const input = el('input', {
      class: 'wb-input wb-selpage-input', type: 'text', inputmode: 'numeric',
      placeholder: `1 – ${ed.pageCount}`, value: String(ed.pageIndex + 1),
    });
    const hint = el('div', { class: 'wb-hint', text: `复制到第几页？共 ${ed.pageCount} 页` });
    const pop = el('div', { class: 'wb-selpopover' },
      hint,
      el('div', { class: 'wb-row' }, input,
        el('button', {
          class: 'wb-primary', type: 'button', text: '复制',
          onclick: () => {
            const n = parseInt(input.value, 10);
            if (!Number.isFinite(n) || n < 1 || n > ed.pageCount) { hint.textContent = `请输入 1 – ${ed.pageCount} 之间的页码`; return; }
            if (n - 1 === ed.pageIndex) { hint.textContent = '这就是当前页，请换一个页码'; return; }
            this.copyToPage(n - 1);
            this.closePopover();
          },
        }),
      ),
    );
    this.openPopover(pop);
    requestAnimationFrame(() => { input.focus(); input.select(); });
  }

  /**
   * "，图片与反应不受影响" when the selection also holds objects a colour
   * cannot touch, so the count in the toast is never a surprise.
   */
  #untouchedNote(changed) {
    return changed < this.editor.selection.size ? '，图片与反应不受影响' : '';
  }

  /* ---------------------------------------------------------------- */
  /** Which palette makes sense for what is selected right now. */
  paletteForSelection() {
    const sel = [...this.editor.selection];
    if (sel.length && sel.every((e) => e.type === T.STICKY)) return { colors: PALETTE.note, cols: 6, label: '便签颜色' };
    if (sel.length && sel.every((e) => e.type === T.ANNOT)) return { colors: PALETTE.note, cols: 6, label: '注释颜色' };
    if (sel.length && sel.every((e) => e.type === T.TEXT)) return { colors: PALETTE.text, cols: 5, label: '文字颜色' };
    if (sel.length && sel.every((e) => e.type === T.HIGHLIGHTER)) return { colors: PALETTE.highlighter, cols: 5, label: '荧光笔颜色' };
    return { colors: PALETTE.pen, cols: 5, label: '颜色' };
  }

  currentColor() {
    const sel = [...this.editor.selection];
    if (!sel.length) return null;
    const e = sel[0];
    if (e.type === T.TEXT) return e.textColor;
    if (e.type === T.STICKY) return e.color;
    if (e.type === T.ANNOT) return e.color;
    return e.stroke || null;
  }

  /* ---------------------------------------------------------------- */
  /**
   * Typeface, formula typeface and size for the selected text box.
   *
   * The two typefaces are separate choices because they come from different
   * places: the text is a system font, while formulas are drawn by MathJax from
   * one of its own font packages.  The size is one number for both, which is
   * what keeps a line of mixed text and math even.
   */
  openFontPanel(anchor) {
    const ed = this.editor;
    const targets = () => [...ed.selection].filter((e) => e.type === T.TEXT);
    const sample = targets()[0];
    if (!sample) return;
    const zoom = ed.camera.zoom;
    const sizes = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 96];
    const currentSize = Math.round((sample.fontSize || 20) * zoom);
    // A size that is not on the list still has to be shown, otherwise the
    // selector would read as empty for a box sized by a resize or by zooming.
    const sizeList = sizes.includes(currentSize) ? sizes : [...sizes, currentSize].sort((a, b) => a - b);

    const select = (items, value, onChange) => {
      const s = el('select', { class: 'wb-select' });
      for (const it of items) s.append(el('option', { value: it.value, text: it.label }));
      s.value = value;
      s.addEventListener('change', () => onChange(s.value));
      return s;
    };
    const row = (label, control) => el('label', { class: 'wb-fieldrow' },
      el('span', { class: 'wb-fieldname', text: label }), control);

    const apply = (fn, label) => {
      if (ed.blockedByLock()) return;
      const before = ed.snapshot();
      for (const e of targets()) fn(e);
      ed.commitSnapshot(before, label);
      ed.requestRender();
      this.ui.app?.markModified?.();
    };

    const pop = el('div', { class: 'wb-selpopover wb-fontpanel' },
      el('div', { class: 'wb-flyout-label', text: '字体与字号' }),
      row('正文', select(TEXT_FONTS.map((f) => ({ value: f.id, label: f.label })),
        sample.fontFamily || 'sans', (v) => {
          ed.textStyle.fontFamily = v;
          apply((e) => { e.fontFamily = v; }, '修改字体');
        })),
      row('公式', select(MATH_FONTS.map((m) => ({ value: m.id, label: m.label })),
        sample.mathFont || DEFAULT_MATH_FONT, (v) => {
          ed.textStyle.mathFont = v;
          apply((e) => { e.mathFont = v; }, '修改公式字体');
        })),
      row('字号', select(sizeList.map((n) => ({ value: String(n), label: String(n) })), String(currentSize), (v) => {
        const n = Number(v);
        ed.textStyle.fontSize = n;
        apply((e) => { e.fontSize = n / zoom; }, '修改字号');
      })),
      el('p', { class: 'wb-hint', text: '字号同时作用于正文和公式，两者共用一条基线。' }),
    );
    this.openPopover(pop);
    void anchor;
  }

  openColorPicker(anchor) {
    const ed = this.editor;
    const { colors, cols, label } = this.paletteForSelection();
    const cur = this.currentColor();
    const grid = el('div', { class: 'wb-swatches' });
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    for (const c of colors) {
      grid.append(el('button', {
        // Compare on RGB: a translucent sticky still shows its hue as active.
        class: 'wb-swatch' + (cur && argbToHex(c.argb).toUpperCase() === argbToHex(cur).toUpperCase() ? ' active' : ''),
        type: 'button', title: c.name, style: { background: argbToHex(c.argb) },
        // Kept on the button so Tab / Shift+Tab can apply the same colour
        // without going through a click, see ui.cyclePaletteColor.
        dataset: { argb: c.argb },
        onclick: () => {
          const n = ed.applySelectionColor(c.argb);
          this.ui.toast(`已修改 ${n} 个对象的颜色${this.#untouchedNote(n)}`, 'ok', 1400);
          this.closePopover();
        },
      }));
    }

    // The full-spectrum picker paints the selection live and writes a single
    // undo step when the value settles — dragging must not fill the history.
    let pending = null;
    const paint = (argb) => {
      if (!pending) pending = ed.snapshot();
      ed.applySelectionColor(argb, { snapshot: false });
      ed.invalidate();
    };
    const commit = (argb) => {
      paint(argb);
      if (pending) {
        const snap = pending;
        pending = null;
        ed.commitSnapshot(snap, '修改颜色');
      }
      const n = ed.colorableSelectionSize();
      if (n) this.ui.toast(`已修改 ${n} 个对象的颜色${this.#untouchedNote(n)}`, 'ok', 1400);
    };
    const sel = [...ed.selection];
    // The custom picker is offered whenever the selection has a colour of its
    // own to take.  Asking canTint keeps this in step with the palette itself:
    // a type added to the palette but missed here used to lose the picker.
    const noColor = sel.length > 0 && !sel.some(canTint);
    const pop = el('div', { class: 'wb-selpopover' },
      el('div', { class: 'wb-flyout-label', text: label }),
      grid,
      noColor
        ? el('p', { class: 'wb-hint', text: '图片与反应不支持改颜色。' })
        : el('div', { class: 'wb-color-custom' }, colorPicker({
          color: cur || '#FF000000',
          allowAlpha: false,
          label: '自定义',
          onInput: (argb) => paint(argb),
          onCommit: (argb) => commit(argb),
        })),
      el('p', { class: 'wb-hint', text: '调色盘可拖动取色，也支持输入十六进制；Tab / Shift+Tab 切换相邻颜色，拖完只记一步撤销。' }),
    );
    this.openPopover(pop);
    void anchor;
  }

  /**
   * "切割图片": pick the cut direction, then place the cut line on the picture.
   *
   * Choosing a direction does not cut straight away: the canvas switches to
   * placing the line, which follows the pointer, clamped to the picture so a
   * click that misses still cuts at the nearest edge, and snaps to the
   * middle.  A click cuts there, Esc or a right-click cancels.
   *
   * The two halves take the original's place on the page, same layer, and the
   * pair is left selected, so a second cut can be made straight away.
   */
  openSplitImage(anchor) {
    const ed = this.editor;
    const img = [...ed.selection].find((e) => e.type === T.IMAGE);
    if (!img) return;
    this.closePopover();

    const choose = (axis) => {
      dlg.close();
      this.beginSplitPick(img, axis);
    };
    const body = el('div', {},
      el('p', { class: 'wb-hint', text: '把这张图片切成两半。选好方向后，在图片上点一下决定从哪里切开；这条线会吸附到中间，也可以按 Esc 取消。' }),
      el('div', { class: 'wb-filelist' },
        el('button', {
          class: 'wb-filerow', type: 'button',
          onclick: () => choose('vertical'),
        },
          el('span', { class: 'wb-fileicon', text: '⬍' }),
          el('span', { class: 'wb-filename' },
            el('b', { text: '竖直切 · 左右两半' }),
            el('div', { class: 'wb-pagedesc', text: '在图片上选一个点，沿竖直方向切开，得到左、右两张' }))),
        el('button', {
          class: 'wb-filerow', type: 'button',
          onclick: () => choose('horizontal'),
        },
          el('span', { class: 'wb-fileicon', text: '⬌' }),
          el('span', { class: 'wb-filename' },
            el('b', { text: '水平切 · 上下两半' }),
            el('div', { class: 'wb-pagedesc', text: '在图片上选一个点，沿水平方向切开，得到上、下两张' }))),
      ),
    );
    let dlg = null;
    dlg = this.ui.dialog('切割图片', body);
    void anchor;
  }

  /** How close to the middle the cut line snaps, as a fraction of the picture. */
  static SNAP = 0.02;

  /**
   * Let the user place the cut line: the guide follows the pointer on the
   * canvas until a click confirms it.
   */
  beginSplitPick(img, axis) {
    const ed = this.editor;
    const ui = this.ui;
    this.cancelSplitPick();
    // Keep the guide clear of the action bar and of any tool that would use the
    // click for itself.  The bar comes back with the selection afterwards.
    this.splitPickHidden = this.hidden;
    this.hidden = true;
    this.remove();
    ui.closeFlyout();
    ui.closeDialog();

    const state = { img, axis, at: 0.5, moved: false };
    this.splitPick = state;
    ui.imageSplitPick = state;

    const host = ed.canvas;
    const onMove = (ev) => {
      // Client coordinates have to lose the canvas offset first, which is
      // what the editor's own #localPoint does too: screenToWorld works in
      // canvas space, so skipping this puts the guide wherever the canvas
      // happens to sit.
      const r = ed._canvasRect || ed.refreshCanvasRect();
      const world = ed.screenToWorld(ev.clientX - r.left, ev.clientY - r.top);
      state.at = splitFractionAt(img, world, axis);
      // Snapping to the middle is what makes an even cut easy to hit.
      if (Math.abs(state.at - 0.5) <= SelectionBar.SNAP) state.at = 0.5;
      state.moved = true;
      ed.requestRender();
    };
    const onDown = (ev) => {
      if (ev.button !== undefined && ev.button !== 0) { this.cancelSplitPick(); return; }
      // Claim the gesture: the editor's tools must not also see this click.
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      if (!state.moved) onMove(ev);
      const at = state.at;
      this.cancelSplitPick();
      void this.commitSplit(img, axis, at);
    };
    const onLeave = () => { /* keep the last position; the guide stays visible */ };
    const pickListeners = { onMove, onDown, onLeave };
    this.splitPickListeners = pickListeners;

    host.addEventListener('pointermove', onMove, true);
    host.addEventListener('pointerdown', onDown, true);
    host.addEventListener('pointerleave', onLeave, true);

    ui.toast(axis === 'vertical'
      ? '在图片上点一下，决定竖直切线放在哪里 · Esc 取消'
      : '在图片上点一下，决定水平切线放在哪里 · Esc 取消', 'info', 3200);
    ed.requestRender();
  }

  /** Leave cut-placement mode, called on confirm, cancel and teardown. */
  cancelSplitPick() {
    if (!this.splitPick) return;
    const l = this.splitPickListeners;
    const host = this.editor.canvas;
    if (l) {
      host.removeEventListener('pointermove', l.onMove, true);
      host.removeEventListener('pointerdown', l.onDown, true);
      host.removeEventListener('pointerleave', l.onLeave, true);
    }
    this.splitPick = null;
    this.splitPickListeners = null;
    this.ui.imageSplitPick = null;
    // Bring the action bar back the way the user had it.
    this.hidden = this.splitPickHidden || false;
    this.splitPickHidden = false;
    this.editor.requestRender();
  }

  /** True while the cut line is being placed, used by the Esc handler. */
  get pickingSplit() { return !!this.splitPick; }

  /** Cut the picture at `at`, a 0..1 fraction along the cut axis. */
  async commitSplit(img, axis, at) {
    const ed = this.editor;
    const res = await splitImage(ed, img, axis, clampSplitFraction(at));
    if (!res.ok) {
      this.ui.toast(res.error || '切割失败', 'warn', 2400);
      // Put the picture back under the pointer's eye and let it be worked on.
      ed.selection.clear();
      ed.selection.add(img);
      ed.onSelectionChange?.();
      return;
    }
    const which = at < 0.5 ? '前' : at > 0.5 ? '后' : '';
    this.ui.toast(`已切成两张图片${which ? `（${which}一段较小）` : ''}，图层位置不变`, 'ok', 1800);
    ed.requestRender();
  }

  openPopover(content) {
    this.closePopover();
    this.ui.flyoutLayer.append(content);
    const r = this.node.getBoundingClientRect();
    const w = content.offsetWidth, h = content.offsetHeight;
    content.style.left = clamp(r.left + r.width / 2 - w / 2, 8, window.innerWidth - w - 8) + 'px';
    const above = r.top - h - 10;
    content.style.top = clamp(above > 8 ? above : r.bottom + 10, 8, window.innerHeight - h - 8) + 'px';
    this.popover = content;
  }

  closePopover() {
    this.popover?.remove();
    this.popover = null;
  }
}
