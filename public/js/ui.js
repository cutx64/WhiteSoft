/**
 * User interface.
 *
 * Layout follows Microsoft Whiteboard for Windows: a slim title bar, an
 * infinite canvas, a floating toolbar that sits bottom-centre by default and
 * can move to any edge like the local app's "toolbar location" setting, and a
 * status strip whose right-hand side carries the zoom control and the page
 * navigator with its page-number box.
 */
import { el, $, $$, argbToHex, hexToArgb, argbAlpha, formatBytes, clamp, argbToRgba } from './util.js';
import { SceneRenderer, drawElement, preparePageMath, renderOptions } from './render.js';
import { SelectionBar } from './selectionbar.js';
import { T, PALETTE, GRADIENTS, REACTIONS, TEXT_FONTS } from './elements.js';
import { MATH_FONTS, DEFAULT_MATH_FONT } from './mathtext.js';
import { colorPicker, parseColor } from './colorpicker.js';
import { drawSplitPreview } from './imagesplit.js';
import { AUTO_SAVE_CHOICES, autoSaveLabel } from './prefs.js';

export const ICONS = {
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  select: '<path d="M4 3l7 17 2.2-6.8L20 11z"/>',
  marquee: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M9 9h6v6H9z"/>',
  pen: '<path d="M3 21l3.5-1 11-11a2.5 2.5 0 0 0-3.5-3.5l-11 11z"/><path d="M14 6l4 4"/>',
  highlighter: '<path d="M4 20h5"/><path d="M13 3l7 7-6.5 6.5H8L6.5 15z"/><path d="M9 20h11"/>',
  laser: '<path d="M10 3h4l1 9-3 2-3-2z"/><path d="M12 14v3"/><path d="M12 20l-3 2M12 20l3 2M12 20v2"/>',
  eraser: '<path d="M8 20H4l-1-1 12-12 6 6-6.5 6.5z"/><path d="M10 11l6 6"/>',
  hand: '<path d="M9 11.5V5.6a1.55 1.55 0 0 1 3.1 0v5.4"/><path d="M12.1 11V4.6a1.55 1.55 0 0 1 3.1 0V11"/><path d="M15.2 11.4V7.6a1.55 1.55 0 0 1 3.1 0V15a7 7 0 0 1-7 7h-.9a7 7 0 0 1-7-7v-2.4a1.55 1.55 0 0 1 3.1 0"/>',
  scissors: '<circle cx="6" cy="6" r="2.4"/><circle cx="6" cy="18" r="2.4"/><path d="M20 4L8.6 15.4M20 20L8.6 8.6"/>',
  ruler: '<path d="M3 15L15 3l6 6L9 21z"/><path d="M8 10l2 2M11 7l2 2M5 13l2 2"/>',
  shape: '<rect x="3" y="4" width="8" height="8" rx="1"/><circle cx="17" cy="8" r="4"/><path d="M8 21l3.5-7 3.5 7z"/>',
  text: '<path d="M5 5h14M12 5v14M9 19h6"/>',
  sticky: '<path d="M5 3h14v11l-5 5H5z"/><path d="M19 14h-5v5"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-6 6-3-3-4 4"/>',
  reaction: '<path d="M12 21s-7-4.4-7-9.5A3.9 3.9 0 0 1 12 8.6a3.9 3.9 0 0 1 7 2.9C19 16.6 12 21 12 21z"/>',
  pages: '<rect x="3" y="3" width="7" height="8" rx="1"/><rect x="14" y="3" width="7" height="8" rx="1"/><rect x="3" y="13" width="7" height="8" rx="1"/><rect x="14" y="13" width="7" height="8" rx="1"/>',
  background: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a1.7 1.7 0 0 0-1.6-1H1a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 3 8.6a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 7 4.2h.1A1.7 1.7 0 0 0 8.6 3V3a2 2 0 1 1 4 0v.1A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.6 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M8 11h6"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  fitPage: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 8h8v8H8z"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>',
  open: '<path d="M3 6h6l2 2h10v11H3z"/>',
  pdf: '<path d="M6 2h8l4 4v16H6z"/><path d="M14 2v4h4"/><path d="M9 13h6M9 17h6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevronL: '<path d="M15 5l-7 7 7 7"/>',
  chevronR: '<path d="M9 5l7 7-7 7"/>',
  chevronU: '<path d="M5 15l7-7 7 7"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  front: '<rect x="3" y="3" width="12" height="12" rx="1"/><path d="M9 21h12V9"/>',
  back: '<rect x="9" y="9" width="12" height="12" rx="1"/><path d="M15 3H3v12"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/>',
  wand: '<path d="M4 20L16 8"/><path d="M14 3l1 3 3 1-3 1-1 3-1-3-3-1 3-1z"/><path d="M19 13l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
  compress: '<path d="M3 3l7 7M21 3l-7 7M3 21l7-7M21 21l-7-7"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/>',
  curve: '<path d="M3 18c3-2 6 1 9-1s6-3 9-1"/><circle cx="12" cy="16.2" r="1.3"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 3v18"/>',
  dots: '<circle cx="6" cy="6" r="1.4"/><circle cx="12" cy="6" r="1.4"/><circle cx="18" cy="6" r="1.4"/><circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/><circle cx="6" cy="18" r="1.4"/><circle cx="12" cy="18" r="1.4"/><circle cx="18" cy="18" r="1.4"/>',
  lines: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  none: '<rect x="3" y="3" width="18" height="18" rx="2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4v.6"/><circle cx="12" cy="17" r=".6"/>',
  export: '<path d="M12 3v12"/><path d="M8 11l4 4 4-4"/><path d="M4 17v3h16v-3"/>',
  eraserSm: '<path d="M8 20H4l-1-1 12-12 6 6-6.5 6.5z"/>',
};

function svg(paths, size = 20) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

/** CSS size of a page preview in the pages panel; rasters are 2× that. */
const THUMB_W = 56;
const THUMB_H = 74;

const pageDescription = (page) => page.pdfPages?.length
  ? `PDF p${page.pdfPages[0].pageNumber}`
  : (page.elements.length ? `${page.elements.length} 项` : '空白');

const btn = (icon, title, onClick, cls = '') =>
  el('button', { class: `wb-btn ${cls}`, title, html: svg(ICONS[icon] || icon), onclick: onClick, type: 'button' });

export class UI {
  constructor(app, shell) {
    this.app = app;
    this.editor = app.editor;
    this.shell = shell;
    this.flyout = null;
    this.flyoutAnchor = null;
    this.build();
    this.editor.onToolChange = () => this.syncTools();
    this.editor.onSelectionChange = () => this.syncSelection();
    this.editor.onChange = () => this.syncStatus();
    this.editor.onOtherPageChange = (page) => this.notePageEdit(page);
    this.editor.onCameraChange = () => this.syncZoom();
  }

  /* ---------------------------------------------------------------- */
  build() {
    const app = this.app;
    const root = $('#wb-app');

    /* ---- menu bar ---- */
    this.titleInput = el('input', {
      class: 'wb-title', value: app.editor.doc.name, spellcheck: 'false',
      onchange: (e) => {
        const doc = app.editor.doc;
        const next = e.target.value || '未命名白板';
        // The name is part of the file, so renaming is editing like any other.
        if (app.editor.locked && next !== doc.name) {
          e.target.value = doc.name;
          app.editor.blockedByLock();
          return;
        }
        if (doc.name === next) return;
        doc.name = next;
        doc._customName = true;
        app.markModified();
        app.syncWorkspace();
      },
    });
    this.saveState = el('span', { class: 'wb-savestate', text: '' });

    const menuBtn = (label, items) => el('button', {
      class: 'wb-menu-btn', type: 'button', text: label,
      onclick: (e) => this.openMenu(e.currentTarget, items()),
    });

    this.menubar = el('header', { class: 'wb-menubar' },
      el('div', { class: 'wb-brand' },
        el('img', { class: 'wb-logo', src: 'brand.svg', alt: 'WhiteSoft', width: 17, height: 17 }),
        el('span', { class: 'wb-brandname', text: 'WhiteSoft' }),
      ),
      menuBtn('文件', () => this.fileMenu()),
      menuBtn('编辑', () => this.editMenu()),
      menuBtn('视图', () => this.viewMenu()),
      menuBtn('插入', () => this.insertMenu()),
      el('div', { class: 'wb-menubar-spacer' }),
      el('div', { class: 'wb-menubar-actions' }, this.titleInput, this.saveState),
      el('div', { class: 'wb-sep' }),
      el('div', { class: 'wb-group' },
        btn('settings', '设置', (e) => this.openSettingsFlyout(e.currentTarget)),
        btn('help', '键盘快捷键 · F1', () => this.showShortcuts()),
      ),
    );

    /* ---- document tabs ---- */
    this.tabstrip = el('div', { class: 'wb-tabstrip' });

    /* ---- toolbar ---- */
    this.toolButtons = {};
    const defs = [
      ['select', 'select', '套索选择 · V / Alt+Q'],
      ['marquee', 'marquee', '矩形框选 · M'],
      ['pan', 'hand', '移动画布 · G — 拖动平移；任何工具下也可按住空格拖动'],
      ['pen', 'pen', '笔 · P / Alt+W'],
      ['highlighter', 'highlighter', '荧光笔 · H / Alt+H'],
      ['laser', 'laser', '激光笔 · L / Alt+L'],
      ['eraser', 'eraser', '橡皮擦 · E / Alt+X'],
      ['ruler', 'ruler', '直尺 · R / Alt+R — 沿尺边画直线'],
      ['shape', 'shape', '形状 · S'],
      ['text', 'text', '文本框 · T'],
      ['annot', 'sticky', '注释 · 一块可以展开的小白板'],
      ['reaction', 'reaction', '反应 · Alt+E'],
    ];
    const toolEls = defs.map(([id, icon, title], i) => {
      const shortcut = i < 9 ? String(i + 1) : i === 9 ? '0' : null;
      // the number key is drawn on the button itself as a badge, so the tooltip
      // only carries the tool's name and its letter shortcut
      const b = btn(icon, title, () => this.selectTool(id), id === 'pen' || id === 'shape' ? 'has-caret' : '');
      b.dataset.tool = id;
      if (shortcut) {
        b.dataset.shortcut = shortcut;
        b.append(el('span', { class: 'wb-keybadge', text: shortcut }));
      }
      this.toolButtons[id] = b;
      return b;
    });
    this.toolOrder = defs.map(([id]) => id);

    this.undoBtn = btn('undo', '撤销 · Ctrl+Z', () => app.undo());
    this.redoBtn = btn('redo', '重做 · Ctrl+Y', () => app.redo());
    this.beautifyBtn = btn('wand', '墨迹转形状 · Alt+B', () => this.app.beautify());
    this.deleteBtn = btn('trash', '删除所选 · Delete', () => this.app.deleteSelection());
    this.selbarBtn = btn('select', '显示 / 隐藏所选操作栏', () => this.showSelectionBar());

    this.moreBtn = btn('more', '更多', (e) => this.openMoreFlyout(e.currentTarget));

    // File and view commands live in the menu bar so the strip at the bottom
    // stays the drawing toolbar. Only drawing and object actions stay here.
    this.toolbar = el('div', { class: 'wb-toolbar loc-bottom' },
      el('div', { class: 'wb-group' }, this.undoBtn, this.redoBtn),
      el('div', { class: 'wb-sep' }),
      el('div', { class: 'wb-group' }, toolEls),
      el('div', { class: 'wb-sep' }),
      el('div', { class: 'wb-group' }, this.beautifyBtn, this.deleteBtn, this.selbarBtn, this.moreBtn),
      el('div', { class: 'wb-sep' }),
      el('div', { class: 'wb-group' },
        btn('table', '插入表格 · B', () => { this.editor.setTool('table'); this.syncTools(); }),
        btn('image', '插入图片 · Ctrl+V 粘贴', () => this.app.pickImage()),
        btn('background', '画布背景', (e) => this.openBackgroundFlyout(e.currentTarget)),
      ),
    );

    /* ---- canvas ---- */
    this.canvas = this.shell.canvas;
    this.overlay = this.shell.overlay;
    this.canvasWrap = this.shell.canvasWrap;

    /* ---- zoom control ---- */
    this.zoomInput = el('input', {
      class: 'wb-zoominput', type: 'text', inputmode: 'decimal', value: '100%',
      title: '输入任意缩放比例后回车，例如 137 或 42.5；留空回车恢复 100%',
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { this.applyZoomInput(); e.target.blur(); }
        if (e.key === 'Escape') { this.syncZoom(); e.target.blur(); }
      },
      onfocus: (e) => e.target.select(),
      onblur: () => this.syncZoom(),
    });
    this.zoomBar = el('div', { class: 'wb-zoom' },
      btn('zoomOut', '缩小 · Ctrl+−', () => this.editor.zoomBy(1 / 1.25), 'sm'),
      this.zoomInput,
      btn('zoomIn', '放大 · Ctrl++', () => this.editor.zoomBy(1.25), 'sm'),
      btn('fit', '适应页面宽度 · Ctrl+0', () => this.editor.fitPageWidth(), 'sm'),
      btn('fitPage', '显示整页 · Ctrl+Shift+0', () => this.editor.fitPage(), 'sm'),
      btn('fullscreen', '全屏 · F11', () => this.app.toggleFullscreen(), 'sm'),
    );

    /* ---- page navigation, bottom-right corner, ---- */
    this.pageInput = el('input', {
      class: 'wb-pageinput', type: 'text', inputmode: 'numeric', value: '1',
      title: '输入页码后回车跳转到该画纸',
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { this.jumpToInput(); e.target.blur(); }
        if (e.key === 'Escape') { this.syncPageNav(); e.target.blur(); }
      },
      onblur: () => this.syncPageNav(),
      onfocus: (e) => e.target.select(),
    });
    this.pageTotal = el('span', { class: 'wb-pagetotal', text: '/ 1' });
    this.pageNav = el('div', { class: 'wb-pagenav', title: '页面导航' },
      btn('chevronL', '上一页 · Page Up', () => this.editor.prevPage(), 'sm'),
      el('div', { class: 'wb-pagebox' }, this.pageInput, this.pageTotal),
      btn('chevronR', '下一页 · Page Down', () => this.editor.nextPage(), 'sm'),
    );

    /* ---- pages panel ---- */
    this.pagesPanel = el('aside', { class: 'wb-pages hidden' });
    this.pagesList = el('div', { class: 'wb-pageslist' });
    this.pagesPanel.append(
      el('div', { class: 'wb-panelhead' },
        el('span', { text: '页面' }),
        el('div', { class: 'wb-panelactions' },
          btn('plus', '新建画纸 · Ctrl+Alt+N', () => this.editor.addPage(), 'sm'),
          btn('close', '关闭面板', () => this.togglePages(false), 'sm'),
        ),
      ),
      this.pagesList,
    );

    /* ---- status bar ---- */
    this.statusLeft = el('div', { class: 'wb-status-left' });
    this.statusRight = el('div', { class: 'wb-status-right', text: '' });

    root.append(
      this.menubar,
      this.tabstrip,
      el('div', { class: 'wb-stage' },
        this.canvasWrap,
        this.pagesPanel,
        this.toolbar,
        el('div', { class: 'wb-statusbar' },
          this.zoomBar,
          el('div', { class: 'wb-status-mid' }, this.statusLeft, this.statusRight),
          this.pageNav,
        ),
      ),
    );

    this.flyoutLayer = el('div', { class: 'wb-flyout-layer' });
    root.append(this.flyoutLayer);

    document.addEventListener('pointerdown', (e) => {
      if (this.menu && !this.menu.contains(e.target)) this.closeContextMenu();
      if (!this.flyout) return;
      if (this.flyoutLayer.contains(e.target) || this.flyoutAnchor?.contains(e.target)) return;
      this.closeFlyout();
    }, true);

    this.canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      this.openContextMenu(ev.clientX - rect.left, ev.clientY - rect.top, ev.clientX, ev.clientY);
    });

    this.selectionBar = new SelectionBar(this);
    this.editor.overlayExtra = (ctx, env) => {
      // While the cut line is being placed the action bar stays out of the way,
      // so it is not rebuilt on every one of those frames.
      if (!this.imageSplitPick) this.selectionBar.update();
      // The guide for the pending cut line rides on top of everything else.
      if (this.imageSplitPick) drawSplitPreview(ctx, this.imageSplitPick);
    };
    this.editor.onSelectionChange = () => { this.syncSelection(); this.selectionBar.update(); };

    this.applyToolbarLocation('bottom');
    this.selectTool('pen');
  }

  applyToolbarLocation(loc) {
    this.editor.toolbarLocation = loc;
    this.toolbar.className = 'wb-toolbar loc-' + loc;
  }

  /* ---------------------------------------------------------------- *
   * Tools
   * ---------------------------------------------------------------- */
  selectTool(id) {
    const ed = this.editor;
    if (id === 'image') return this.app.pickImage();
    if (id === 'ruler') {
      ed.ruler.active = !ed.ruler.active;
      if (ed.ruler.active && ed.ruler.cx === 0 && ed.ruler.cy === 0) {
        const c = ed.screenToWorld(ed.view.w / 2, ed.view.h * 0.6);
        ed.ruler.cx = c.x; ed.ruler.cy = c.y;
      }
      this.syncTools();
      ed.requestRender();
      return;
    }
    ed.setTool(id);
    ed.refreshCursor();
    this.syncTools();
    const anchor = this.toolButtons[id];
    if (id === 'pen') this.openPenFlyout(anchor, false);
    else if (id === 'highlighter') this.openHighlighterFlyout(anchor, false);
    else if (id === 'eraser') this.openEraserFlyout(anchor, false);
    else if (id === 'laser') this.closeFlyout();
    else if (id === 'shape') this.openShapeFlyout(anchor);
    else if (id === 'text') this.openTextFlyout(anchor);
    else if (id === 'reaction') this.openReactionFlyout(anchor);
    else this.closeFlyout();
  }

  syncTools() {
    const ed = this.editor;
    for (const [id, node] of Object.entries(this.toolButtons)) {
      let on = ed.tool === id;
      if (id === 'ruler') on = ed.ruler.active;
      node.classList.toggle('active', on);
    }
    const hasInk = [...ed.selection].some((e) => e.type === T.INK || e.type === T.HIGHLIGHTER);
    this.beautifyBtn.disabled = !hasInk;
    this.deleteBtn.disabled = ed.selection.size === 0;
  }

  syncSelection() {
    const n = this.editor.selection.size;
    this.statusLeft.textContent = n ? `已选择 ${n} 个对象` : '';
    this.syncTools();
  }

  syncStatus() {
    this.undoBtn.disabled = !this.editor.history.canUndo;
    this.redoBtn.disabled = !this.editor.history.canRedo;
    this.undoBtn.title = this.editor.history.canUndo ? `撤销：${this.editor.history.undoLabel} · Ctrl+Z` : '撤销 · Ctrl+Z';
    this.redoBtn.title = this.editor.history.canRedo ? `重做：${this.editor.history.redoLabel} · Ctrl+Y` : '重做 · Ctrl+Y';
    this.syncPageNav();
    this.syncZoom();
    this.syncPages();
  }

  /** Show or hide the floating selection action bar. */
  showSelectionBar(force) {
    const bar = this.selectionBar;
    if (!bar) return;
    bar.hidden = force != null ? !force : !bar.hidden;
    this.selbarBtn.classList.toggle('active', !bar.hidden);
    if (bar.hidden) bar.remove(); else bar.update();
  }

  setSaveState(text) {
    this.saveState.textContent = text || '';
    this.saveState.classList.toggle('dirty', !!text);
  }

  syncZoom() {
    const percent = Math.round(this.editor.camera.zoom * 100);
    const value = `${percent}%`;
    if (document.activeElement !== this.zoomInput && this.zoomInput.value !== value) this.zoomInput.value = value;
    this.#syncPageStatus();
  }

  /** Apply whatever percentage the user typed into the zoom box. */
  applyZoomInput() {
    const raw = String(this.zoomInput.value).trim().replace('%', '').replace('％', '');
    if (raw === '') { this.editor.zoomTo100(); this.syncZoom(); return; }
    const pct = Number(raw);
    if (!Number.isFinite(pct) || pct <= 0) {
      this.toast('请输入一个大于 0 的比例，例如 150', 'warn');
      this.syncZoom();
      return;
    }
    const ed = this.editor;
    ed.zoomAt(
      clamp(pct / 100, 0.05, 32),
      ed.view.w / 2,
      ed.view.h / 2,
    );
    this.syncZoom();
  }

  syncPageNav() {
    const ed = this.editor;
    const number = String(ed.pageIndex + 1);
    if (document.activeElement !== this.pageInput && this.pageInput.value !== number) this.pageInput.value = number;
    const total = `/ ${ed.pageCount}`;
    if (this.pageTotal.textContent !== total) this.pageTotal.textContent = total;
    this.#syncPageStatus();
  }

  #syncPageStatus() {
    const ed = this.editor;
    const p = ed.page;
    const pdfPage = p.pdfPages && p.pdfPages.length ? ` · PDF 第 ${p.pdfPages[0].pageNumber} 页` : '';
    // The idle countdown restarts on every edit, so it is announced here: this
    // line is repainted on each change, so the time shown is always current.
    let idle = '';
    if (this.app?.autoSaveMinutes && this.app.modified && this.app.autoSaveDeadline) {
      const minute = Math.floor(this.app.autoSaveDeadline / 60000);
      if (minute !== this._idleMinute) {
        this._idleMinute = minute;
        this._idleTime = new Date(minute * 60000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      }
      idle = ` · 自动保存 ${this._idleTime}`;
    } else if (this.app?.autoSaveMinutes) {
      idle = ` · 自动保存（空闲 ${autoSaveLabel(this.app.autoSaveMinutes)}）`;
    }
    const status =
      `画纸 ${ed.pageIndex + 1}/${ed.pageCount}${pdfPage} · ${p.elements.length} 个元素 · ${Math.round(ed.camera.zoom * 100)}%${idle}`;
    if (this.statusRight.textContent !== status) this.statusRight.textContent = status;
  }

  jumpToInput() {
    const n = parseInt(this.pageInput.value, 10);
    if (!Number.isFinite(n)) return this.syncPageNav();
    this.editor.gotoPage(clamp(n - 1, 0, this.editor.pageCount - 1));
  }

  /* ---------------------------------------------------------------- *
   * Pages panel
   * ---------------------------------------------------------------- */
  togglePages(force) {
    const show = force != null ? force : this.pagesPanel.classList.contains('hidden');
    this.pagesPanel.classList.toggle('hidden', !show);
    if (show) { this.invalidateThumbs(); this._pagesSig = null; this.syncPages(); }
  }

  /* ---------------------------------------------------------------- *
   * Menu bar
   * ---------------------------------------------------------------- */

  /** One entry of a dropdown. */
  #menuItem({ label, key = '', run, disabled = false }) {
    return el('button', {
      class: 'wb-menu-item', type: 'button', disabled,
      onclick: () => { this.closeMenus(); if (run) run(); },
    },
      el('span', { text: label }),
      key ? el('span', { class: 'wb-menu-key', text: key }) : null,
    );
  }

  #menuSep() { return el('div', { class: 'wb-menu-sep' }); }

  /** Show `items` under `anchor`. Opening a menu closes the previous one. */
  openMenu(anchor, items, { align = 'left' } = {}) {
    const already = this.menu && this.menuAnchor === anchor;
    this.closeMenus();
    if (already) return;
    const box = el('div', { class: 'wb-menu' }, items.filter(Boolean));
    document.body.append(box);
    const r = anchor.getBoundingClientRect();
    const w = box.offsetWidth;
    const left = align === 'right' ? r.right - w : r.left;
    box.style.left = `${clamp(left, 6, window.innerWidth - w - 6)}px`;
    box.style.top = `${Math.round(r.bottom + 4)}px`;
    this.menu = box;
    this.menuAnchor = anchor;
    anchor.classList.add('open');
    if (!this._menuGlobal) {
      this._menuGlobal = true;
      window.addEventListener('pointerdown', (e) => {
        if (!this.menu) return;
        if (this.menu.contains(e.target) || this.menuAnchor?.contains(e.target)) return;
        this.closeMenus();
      }, true);
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.menu) { e.stopPropagation(); this.closeMenus(); }
      }, true);
      window.addEventListener('resize', () => this.closeMenus());
    }
  }

  closeMenus() {
    this.menu?.remove();
    this.menu = null;
    this.menuAnchor?.classList.remove('open');
    this.menuAnchor = null;
  }

  fileMenu() {
    const app = this.app;
    return [
      this.#menuItem({ label: '新建白板', key: 'Ctrl+T', run: () => app.newTab() }),
      this.#menuItem({ label: '打开 .note 白板…', key: 'Ctrl+O', run: () => app.showOpenDialog() }),
      this.#menuItem({ label: '最近使用的文件', run: () => app.showRecentDialog() }),
      this.#menuSep(),
      this.#menuItem({ label: '保存', key: 'Ctrl+S', run: () => app.save() }),
      this.#menuItem({ label: '另存为…', key: 'Ctrl+Shift+S', run: () => app.saveAs() }),
      this.#menuSep(),
      this.#menuItem({ label: '导入 PDF…', key: 'Ctrl+Shift+I', run: () => app.pickPdf() }),
      this.#menuItem({ label: '插入图片…', run: () => app.pickImage() }),
      this.#menuItem({ label: '导出…', run: () => this.openExportDialog() }),
      this.#menuItem({ label: '一键压缩 .note', run: () => app.compactCurrentNote() }),
      this.#menuSep(),
      this.#menuItem({ label: '关闭当前标签', key: 'Ctrl+W', run: () => app.closeActiveTab() }),
    ];
  }

  editMenu() {
    const app = this.app;
    const ed = this.editor;
    return [
      this.#menuItem({ label: '撤销', key: 'Ctrl+Z', disabled: !ed.history.canUndo, run: () => app.undo() }),
      this.#menuItem({ label: '重做', key: 'Ctrl+Y', disabled: !ed.history.canRedo, run: () => app.redo() }),
      this.#menuSep(),
      this.#menuItem({ label: '复制', key: 'Ctrl+C', run: () => { ed.copySelection(false); this.toast('已复制'); } }),
      this.#menuItem({ label: '剪切', key: 'Ctrl+X', run: () => ed.copySelection(true) }),
      this.#menuItem({ label: '再制', key: 'Ctrl+D', run: () => ed.duplicateSelection() }),
      this.#menuItem({ label: '删除所选', key: 'Delete', run: () => app.deleteSelection() }),
      this.#menuItem({ label: '全选', key: 'Ctrl+A', run: () => ed.selectAll() }),
      this.#menuSep(),
      this.#menuItem({ label: '墨迹转形状', key: 'Alt+B', run: () => app.beautify() }),
      this.#menuItem({ label: '置于顶层', key: 'Ctrl+Shift+]', run: () => ed.reorderSelection('front') }),
      this.#menuItem({ label: '置于底层', key: 'Ctrl+Shift+[', run: () => ed.reorderSelection('back') }),
    ];
  }

  viewMenu() {
    const ed = this.editor;
    return [
      this.#menuItem({ label: '适应页面宽度', key: 'Ctrl+0', run: () => ed.fitPageWidth() }),
      this.#menuItem({ label: '显示整页', key: 'Ctrl+Shift+0', run: () => ed.fitPage() }),
      this.#menuItem({ label: '放大', key: 'Ctrl++', run: () => ed.zoomBy(1.25) }),
      this.#menuItem({ label: '缩小', key: 'Ctrl+−', run: () => ed.zoomBy(1 / 1.25) }),
      this.#menuSep(),
      this.#menuItem({ label: '页面面板', key: 'Ctrl+Shift+P', run: () => this.togglePages() }),
      this.#menuItem({ label: '所选操作栏', run: () => this.showSelectionBar() }),
      this.#menuItem({ label: '全屏', key: 'F11', run: () => this.app.toggleFullscreen() }),
      this.#menuSep(),
      this.#menuItem({ label: '快捷键一览', key: 'F1', run: () => this.showShortcuts() }),
    ];
  }

  insertMenu() {
    const ed = this.editor;
    const app = this.app;
    return [
      this.#menuItem({ label: '文本框', key: 'T', run: () => { ed.setTool('text'); this.syncTools(); } }),
      this.#menuItem({ label: '表格', key: 'B', run: () => { ed.setTool('table'); this.syncTools(); } }),
      this.#menuItem({ label: '反应', run: () => { ed.setTool('reaction'); this.syncTools(); } }),
      this.#menuSep(),
      this.#menuItem({ label: '图片…', run: () => app.pickImage() }),
      this.#menuItem({ label: 'PDF…', key: 'Ctrl+Shift+I', run: () => app.pickPdf() }),
      this.#menuItem({ label: '新画纸', run: () => ed.addPageAfter() }),
      this.#menuSep(),
      this.#menuItem({ label: '画布背景…', run: () => this.openBackgroundFlyout(this.menubar) }),
    ];
  }

  /* ---------------------------------------------------------------- *
   * Document tabs
   * ---------------------------------------------------------------- */

  /** Repaint the strip from the workspace. */
  syncTabs() {
    const ws = this.app?.workspace;
    if (!ws || !this.tabstrip) return;
    this.tabstrip.replaceChildren();
    for (const tab of ws.list()) {
      const active = tab.id === ws.activeId;
      const dot = el('span', { class: 'wb-tab-dot' + (tab.dirty ? '' : ' clean') });
      const close = el('button', {
        class: 'wb-tab-close', type: 'button', text: '×', title: '关闭标签',
        onclick: (e) => { e.stopPropagation(); this.app.closeTab(tab.id); },
      });
      const node = el('div', {
        class: 'wb-tab' + (active ? ' active' : ''),
        title: tab.doc.fileHandle?.name || tab.name,
        onclick: () => this.app.activateTab(tab.id),
        onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); this.app.closeTab(tab.id); } },
      }, dot, el('span', { class: 'wb-tab-name', text: tab.name }), close);
      this.tabstrip.append(node);
    }
    this.tabstrip.append(el('button', {
      class: 'wb-tab-new', type: 'button', text: '+', title: '新建空白白板 · Ctrl+T',
      onclick: () => this.app.newTab(),
    }));
    // The lock sits at the far end of the strip, away from the closers: it acts
    // on the board on screen, and it is the one control up here that is about
    // the *file* rather than about the tabs.
    const locked = !!ws.active?.locked;
    this.tabstrip.append(el('button', {
      class: 'wb-tab-lock' + (locked ? ' active' : ''),
      type: 'button',
      title: locked ? '已锁定 · 再按一次解除' : '锁定 · 锁定后这个文件不能再修改',
      html: svg(ICONS[locked ? 'lock' : 'unlock'], 15) + `<span>${locked ? '已锁定' : '锁定'}</span>`,
      onclick: () => this.app.toggleDocumentLock(),
    }));
  }

  /**
   * Identity of a page object.
   *
   * Pages have no id of their own, but the panel needs one to tell "the same
   * page in another position" from "another page": a preview is a property of
   * the *page*, not of the row it happens to sit in, and a page list whose
   * signature ignores the order cannot notice a drag-reorder at all.  Serials
   * come from a WeakMap, so they are stable for the life of a page object and
   * vanish with it.
   */
  #pageId(page) {
    if (!this._pageIds) { this._pageIds = new WeakMap(); this._pageSerial = 0; }
    let id = this._pageIds.get(page);
    if (id === undefined) {
      this._pageSerial += 1;
      id = this._pageSerial;
      this._pageIds.set(page, id);
    }
    return id;
  }

  /** Cache key of a page index — previews belong to pages, not to positions. */
  thumbKey(index) {
    const page = this.editor.doc.pages[index];
    return page ? this.#pageId(page) : -1;
  }

  #pagesSignature() {
    const ed = this.editor;
    let s = ed.doc.id + '|' + ed.doc.pages.length;
    // The per-page identity makes the signature order-sensitive: dragging a page
    // to another position has to rebuild the list, not just mark it active.
    for (const p of ed.doc.pages) {
      s += '|' + this.#pageId(p);
    }
    return s;
  }

  #markActivePage() {
    const index = this.editor.pageIndex;
    const next = this.pagesList.children[index];
    if (next === this._activePageRow) return;
    this._activePageRow?.classList.remove('active');
    this._activePageRow = next;
    next?.classList.add('active');
    next?.scrollIntoView({ block: 'nearest' });
  }

  syncPages() {
    const ed = this.editor;
    // Previews are keyed by page identity, so a new board can never show an old
    // one's snapshot; this just frees them when the document changes.
    if (this._thumbDoc !== ed.doc) {
      this._thumbDoc = ed.doc;
      this.invalidateThumbs();
    }
    if (this.pagesPanel.classList.contains('hidden')) return;
    const sig = this.#pagesSignature();
    if (sig === this._pagesSig) { this.#markActivePage(); return; }
    this._pagesSig = sig;

    const frag = document.createDocumentFragment();
    this.thumbObserver?.disconnect();
    if (!this._thumbObs) {
      this._thumbObs = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const i = Number(en.target.dataset.index);
          this._thumbObs.unobserve(en.target);
          this.queueThumb(i, en.target);
        }
      }, { root: this.pagesList, rootMargin: '160px' });
    }
    this.thumbObserver = this._thumbObs;

    ed.doc.pages.forEach((page, i) => {
      const thumb = el('canvas', { class: 'wb-thumbcanvas', dataset: { index: String(i) } });
      thumb.width = THUMB_W * 2; thumb.height = THUMB_H * 2;
      const item = el('div', {
        class: 'wb-pageitem' + (i === ed.pageIndex ? ' active' : ''),
        draggable: 'true',
        onclick: () => ed.gotoPage(i),
        ondragstart: (e) => { e.dataTransfer.setData('text/wb-page', String(i)); },
        ondragover: (e) => { e.preventDefault(); item.classList.add('dragover'); },
        ondragleave: () => item.classList.remove('dragover'),
        ondrop: (e) => {
          e.preventDefault(); item.classList.remove('dragover');
          const value = e.dataTransfer.getData('text/wb-page');
          if (value) ed.movePage(Number(value), i);
          this.syncPages();
        },
      },
        thumb,
        el('div', { class: 'wb-pagethumb' },
          el('span', { class: 'wb-pagenum', text: String(i + 1) }),
          el('span', {
            class: 'wb-pagedesc',
            text: pageDescription(page),
          }),
        ),
        el('div', { class: 'wb-pageitemactions' },
          btn('copy', '复制此页', (e) => { e.stopPropagation(); ed.duplicatePage(i); this.syncPages(); }, 'xs'),
          btn('trash', '删除此页', (e) => { e.stopPropagation(); ed.deletePage(i); this.syncPages(); }, 'xs'),
        ),
      );
      frag.append(item);
      this.thumbObserver.observe(thumb);
    });
    this.pagesList.textContent = '';
    this.pagesList.append(frag);
    this.#markActivePage();
  }

  /* ---- lazy thumbnail rendering ---- */
  queueThumb(index, canvas) {
    const { doc, pdf, resources } = this.editor;
    const page = doc.pages[index];
    if (!canvas.isConnected || !page) return;
    const key = this.#pageId(page);
    const cached = this.thumbCache?.get(key);
    if (cached) {
      this.thumbCache.delete(key);
      this.thumbCache.set(key, cached);
      canvas.width = cached.width;
      canvas.height = cached.height;
      canvas.getContext('2d').drawImage(cached, 0, 0);
      return;
    }
    if (!this.thumbCache) this.thumbCache = new Map();
    this.thumbQueue = this.thumbQueue || [];
    this.thumbQueue.push({ doc, page, pdf, resources, key, bounds: this.editor.boundsOfPage(index), canvas: new WeakRef(canvas) });
    this.pumpThumbs();
  }

  async pumpThumbs() {
    if (this.thumbRunning) return;
    this.thumbRunning = true;
    while (this.thumbQueue && this.thumbQueue.length) {
      const job = this.thumbQueue.shift();
      const canvas = job.canvas.deref();
      if (!canvas?.isConnected || this.editor.doc !== job.doc) continue;
      try { await this.renderThumb(job, canvas); } catch (err) { console.warn('thumb failed', err); }
      await new Promise((r) => setTimeout(r, 0));
    }
    this.thumbRunning = false;
  }

  async renderThumb({ page, doc, pdf, resources, bounds: b, key }, canvas) {
    if (!b.w || !b.h) return;
    // Rasterise at twice the size of the CSS box: a page preview has to stay
    // readable on a HiDPI screen without rasterising the page at display size.
    const scale = Math.min((THUMB_W * 2) / b.w, (THUMB_H * 2) / b.h);
    const cw = Math.max(16, Math.round(b.w * scale));
    const ch = Math.max(16, Math.round(b.h * scale));
    const frames = page.pdfPages || [];
    const [pdfPages, images, mathImages] = await Promise.all([
      frames.length && pdf.isOpen ? pdf.bitmapsFor(frames, scale, 1) : frames,
      resources.loadForPage(page),
      preparePageMath(page, scale).catch(() => null),
    ]);
    if (!canvas.isConnected || this.editor.doc !== doc || doc.pages[Number(canvas.dataset.index)] !== page) return;
    const snap = document.createElement('canvas');
    new SceneRenderer(snap).render({
      direct: true,
      page, camera: { x: b.x, y: b.y, zoom: scale }, view: { w: cw, h: ch }, dpr: 1,
      images, mathImages,
      backgroundColor: argbToRgba(doc.backgroundColor || '#FFFFFFFF'),
      background: null,
      pdfPages, live: null, overlay: null,
    });
    canvas.width = cw;
    canvas.height = ch;
    canvas.getContext('2d').drawImage(snap, 0, 0);
    this.thumbCache.set(key, snap);
    if (this.thumbCache.size > 100) this.thumbCache.delete(this.thumbCache.keys().next().value);
  }

  invalidateThumbs({ refresh = false } = {}) {
    this.thumbCache?.clear();
    if (refresh) {
      this._pagesSig = null;
      this.syncPages();
    }
  }

  /**
   * Repaint the pen indicators of the open flyout.
   *
   * The three pen slots show *what each pen currently draws* — colour or
   * gradient — so they have to follow a colour change immediately instead of
   * waiting for the next time the flyout is opened.
   */
  syncPenIndicators() {
    const ed = this.editor;
    if (!this.flyout) return;
    for (const dot of this.flyout.querySelectorAll('.wb-penslot-dot[data-pen-dot]')) {
      const pen = ed.pens[Number(dot.dataset.penDot)];
      if (pen) dot.style.background = penSwatch(pen);
    }
    for (const btn of this.flyout.querySelectorAll('.wb-gradient[data-gradient]')) {
      btn.classList.toggle('active', ed.pen.inkGradient === btn.dataset.gradient);
    }
    // A custom colour means "no gradient": drop the ring from the palette too.
    const picker = this.flyout.querySelector('.wb-picker');
    if (picker) {
      for (const sw of this.flyout.querySelectorAll('.wb-swatch')) sw.classList.remove('active');
    }
  }

  /** Re-render one page's preview, drops the snapshot, repaints if on screen. */
  invalidateThumb(index) {
    this.thumbCache?.delete(this.thumbKey(index));
    const canvas = this.pagesList?.querySelector(`.wb-thumbcanvas[data-index="${index}"]`);
    if (canvas) this.thumbObserver?.observe(canvas);
  }

  /**
   * Refresh the *current* page's preview once edits have settled.
   *
   * `onChange` fires during drags and per keystroke, so the repaint is
   * debounced: the panel then follows what the user just drew without
   * re-rendering a preview on every pointer event.
   */
  notePageEdit(page = this.editor.page) {
    this.thumbCache?.delete(this.#pageId(page));
    if (this.pagesPanel.classList.contains('hidden')) return;
    this._editedPages ||= new Set();
    this._editedPages.add(page);
    clearTimeout(this._thumbTimer);
    this._thumbTimer = setTimeout(() => {
      this._thumbTimer = null;
      for (const edited of this._editedPages) {
        const index = this.editor.doc.pages.indexOf(edited);
        if (index < 0) continue;
        const desc = this.pagesList.children[index]?.querySelector('.wb-pagedesc');
        if (desc) desc.textContent = pageDescription(edited);
        this.invalidateThumb(index);
      }
      this._editedPages.clear();
    }, 350);
  }

  /* ---------------------------------------------------------------- *
   * Fly-outs
   * ---------------------------------------------------------------- */
  openFlyout(anchor, content, { title = '', width = 0 } = {}) {
    this.closeFlyout();
    const box = el('div', { class: 'wb-flyout' });
    if (title) box.append(el('div', { class: 'wb-flyout-title', text: title }));
    box.append(content);
    if (width) box.style.minWidth = width + 'px';
    this.flyoutLayer.append(box);
    const r = anchor.getBoundingClientRect();
    const bw = box.offsetWidth, bh = box.offsetHeight;
    let left = r.left + r.width / 2 - bw / 2;
    let top;
    const loc = this.editor.toolbarLocation;
    if (loc === 'bottom') top = r.top - bh - 10;
    else if (loc === 'top') top = r.bottom + 10;
    else top = Math.min(r.top, window.innerHeight - bh - 60);
    if (loc === 'left') left = r.right + 10;
    if (loc === 'right') left = r.left - bw - 10;
    box.style.left = clamp(left, 8, window.innerWidth - bw - 8) + 'px';
    box.style.top = clamp(top, 60, window.innerHeight - bh - 50) + 'px';
    this.flyout = box;
    this.flyoutAnchor = anchor;
    return box;
  }

  closeFlyout() {
    this.flyout?.remove();
    this.flyout = null;
    this.flyoutAnchor = null;
  }

  /**
   * One colour control: the caller's palette, plus a full-spectrum picker that
   * unfolds underneath it.
   *
   * `onPick` fires for a palette click, `onLive` while the picker is being
   * dragged, so the canvas can follow along, and `onCommit` when the value
   * settles — which is where a single undo step belongs.  `onLive`/`onCommit`
   * default to `onPick` for settings that are not undoable at all, pen colour.
   */
  colorField({
    label = '颜色', palette = [], current = '#FF000000', cols = 5, alpha = null,
    allowAlpha = false, onPick, onLive = null, onCommit = null,
  }) {
    const argbOf = (hex) => hexToArgb(hex, alpha == null ? argbAlpha(current) : alpha);
    const swatchRow = this.swatches(palette, current, (c) => onPick(c), { alpha: alpha ?? argbAlpha(current), cols });
    const holder = el('div', { class: 'wb-color-custom' });
    let picker = null;
    const toggle = el('button', {
      class: 'wb-toggle wb-color-toggle', type: 'button', text: '🎨 自定义颜色',
      title: '展开全色系调色盘：色相 / 饱和度 / 明度 / 十六进制',
      onclick: () => {
        if (picker) { picker.remove(); picker = null; toggle.classList.remove('active'); return; }
        toggle.classList.add('active');
        const start = argbToHex(current);
        const clearRing = () => $$('.wb-swatch', swatchRow).forEach((n) => n.classList.remove('active'));
        picker = colorPicker({
          color: parseColor(current).a === 0 ? `#FF${start.slice(1)}` : current,
          allowAlpha,
          label: '自定义',
          onInput: (argb) => { clearRing(); (onLive || onPick)(argb); },
          onCommit: (argb) => { clearRing(); (onCommit || onPick)(argb); },
        });
        holder.append(picker);
      },
    });
    return el('div', { class: 'wb-field' },
      label
        ? el('div', { class: 'wb-flyout-label' }, label,
          el('span', { class: 'wb-label-hint', text: 'Tab 切换颜色' }))
        : null,
      swatchRow,
      el('div', { class: 'wb-row' }, toggle),
      holder,
    );
  }

  /**
   * Tab / Shift+Tab inside an open colour palette: jump to the neighbouring
   * colour of the *current* control — the pen, highlighter or shape palette in
   * a fly-out, or the colour popover of a selection.
   *
   * The palette colours, 15, 12 or 6 depending on the control, are a closed,
   * circular ring, so stepping past either end wraps around.  Gradients are not
   * part of the ring: the gradient pens live in `.wb-gradientgrid`, never in a
   * `.wb-swatches` grid, so they are simply not candidates.
   *
   * The colour is applied through the same path as a mouse click on that
   * swatch, which means a selection recolour still lands in the undo stack.
   *
   * @param {number} step +1 for the next colour, -1 for the previous one
   * @returns {boolean} true when an open palette consumed the key
   */
  cyclePaletteColor(step) {
    const root = this.selectionBar?.popover || this.flyout;
    const buttons = root ? $$('.wb-swatch', root) : [];
    // Remembered per palette: with nothing active, as with a custom colour
    // from the full-spectrum picker, Tab has to start *somewhere*, and it
    // should resume where the previous Tab left off rather than restarting at
    // the top.
    if (this.swatchList !== buttons) { this.swatchList = buttons; this.swatchIndex = -1; }
    if (!buttons.length) return false;
    const active = buttons.findIndex((b) => b.classList.contains('active'));
    const from = active >= 0 ? active : this.swatchIndex;
    const to = from < 0
      ? (step > 0 ? 0 : buttons.length - 1)
      : (from + step + buttons.length) % buttons.length;
    this.swatchIndex = to;
    const target = buttons[to];
    // A click would also move the focus ring and, for a selection, close the
    // popover — neither belongs to a keyboard step, so the active state is set
    // by hand and the swatch is activated with `.click()`: the palettes attach
    // their handler with addEventListener, so there is no `onclick` *property*
    // to call, reading it gives null and the colour would never be applied.
    buttons.forEach((b) => b.classList.remove('active'));
    target.classList.add('active');
    if (root === this.selectionBar?.popover) {
      // Recolour exactly like a click on that swatch, except that the popover
      // stays open and no toast is raised, so Tab can be held down to walk the
      // whole palette in one go.
      this.editor.applyPaletteColor(target.dataset.argb);
    } else {
      target.click?.();
    }
    return true;
  }

  swatches(colors, current, onPick, { alpha = 255, cols = 5 } = {}) {
    const grid = el('div', { class: 'wb-swatches' });
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    // The palette only expresses a hue, so "current" is matched on RGB: a
    // sticky note that has been made translucent still shows its colour here.
    const curHex = current ? argbToHex(current).toUpperCase() : '';
    for (const c of colors) {
      const hex = argbToHex(c.argb);
      // The colour a click on this swatch would apply, kept on the button so a
      // keyboard step, Tab, can apply exactly the same value.
      const picked = alpha === 255 ? c.argb : hexToArgb(hex, alpha);
      const b = el('button', {
        class: 'wb-swatch' + (c.argb && argbToHex(c.argb).toUpperCase() === curHex ? ' active' : ''),
        title: c.name, type: 'button',
        style: { background: hex },
        dataset: { argb: picked },
        onclick: () => {
          onPick(picked);
          $$('.wb-swatch', grid).forEach((n) => n.classList.remove('active'));
          b.classList.add('active');
        },
      });
      grid.append(b);
    }
    return grid;
  }

  /**
   * Labelled range slider.  `onInput` fires continuously while dragging;
   * `onCommit` fires once when the value settles, on pointer release or a key,
   * which is where an edit should be written to the undo history.
   */
  slider(label, value, min, max, step, onInput, format = (v) => String(Math.round(v)), onCommit = null) {
    const out = el('span', { class: 'wb-slider-value', text: format(value) });
    const input = el('input', {
      type: 'range', min: String(min), max: String(max), step: String(step), value: String(value),
      oninput: (e) => { const v = Number(e.target.value); out.textContent = format(v); onInput(v); },
      onchange: () => { out.textContent = format(Number(input.value)); onCommit?.(); },
    });
    return el('div', { class: 'wb-sliderrow' },
      el('span', { class: 'wb-slider-label', text: label }), input, out);
  }

  openPenFlyout(anchor, toggle = true) {
    if (toggle && this.flyoutAnchor === anchor) return this.closeFlyout();
    const ed = this.editor;
    const penRow = el('div', { class: 'wb-row wb-penslots' });
    ed.pens.forEach((p, i) => {
      penRow.append(el('button', {
        class: 'wb-penslot' + (i === ed.activePen ? ' active' : ''), type: 'button',
        title: `笔 ${i + 1} · Alt+${i + 1}`,
        onclick: (e) => {
          ed.selectPen(i);
          $$('.wb-penslot', penRow).forEach((n) => n.classList.remove('active'));
          e.currentTarget.classList.add('active');
          this.closeFlyout();
          this.openPenFlyout(anchor, false);
        },
      },
        el('span', { class: 'wb-penslot-num', text: String(i + 1) }),
        el('span', {
          class: 'wb-penslot-dot', dataset: { penDot: String(i) },
          style: { background: penSwatch(p) },
        }),
      ));
    });
    const tipRow = el('div', { class: 'wb-pentips', role: 'group', 'aria-label': '笔尖' });
    const previewPoints = [
      { x: 5, y: 20, pr: 0.36 }, { x: 15, y: 12, pr: 0.7 }, { x: 27, y: 9, pr: 0.96 },
      { x: 39, y: 16, pr: 0.78 }, { x: 47, y: 18, pr: 0.53 }, { x: 58, y: 13, pr: 0.42 },
    ];
    const previewScale = Math.min(3, Math.ceil(window.devicePixelRatio || 1));
    const previewInk = document.createElement('canvas').getContext('2d');
    previewInk.fillStyle = getComputedStyle(anchor).color;
    const previewColor = hexToArgb(previewInk.fillStyle);
    for (const [id, label, title] of [
      ['round', '圆笔', '圆头笔尖，支持数位笔压感'],
      ['brush', '软笔', '带顿笔和尖收，鼠标速度或数位笔压力控制粗细'],
      ['chisel', '斜尖笔', '固定角度的斜尖，沿不同方向书写时粗细不同'],
    ]) {
      const tip = id === 'round' ? undefined : id;
      const preview = el('canvas', { width: 64 * previewScale, height: 28 * previewScale, 'aria-hidden': 'true' });
      const ctx = preview.getContext('2d');
      ctx.scale(previewScale, previewScale);
      drawElement(ctx, {
        type: T.INK, brushTip: tip, width: 9, stroke: previewColor,
        inks: tip ? previewPoints : previewPoints.map((point) => ({ ...point, pr: 0.5 })),
      }, { scale: previewScale });
      tipRow.append(el('button', {
        class: 'wb-toggle wb-pentip', type: 'button', title,
        'aria-pressed': String(ed.pen.brushTip === tip),
        dataset: { brushTip: id },
        onclick: (e) => {
          ed.pen.brushTip = tip;
          for (const button of tipRow.children) button.setAttribute('aria-pressed', String(button === e.currentTarget));
        },
      }, preview, el('span', { text: label })));
    }
    const content = el('div', { class: 'wb-flyout-body' },
      el('div', { class: 'wb-flyout-label', text: '笔 · 3 支可分别自定义' }), penRow,
      tipRow,
      this.slider('粗细', ed.pen.width, 1, 20, 1, (v) => { ed.pen.width = v; }, (v) => String(Math.round(v))),
      this.slider('不透明度', ed.pen.opacity * 100, 0, 100, 5, (v) => { ed.pen.opacity = v / 100; }, (v) => String(Math.round(v))),
      this.colorField({
        label: '颜色',
        palette: PALETTE.pen,
        current: ed.pen.color.toUpperCase(),
        cols: 5,
        allowAlpha: false,
        onPick: (c) => {
          ed.pen.color = c; ed.pen.inkGradient = null; ed.setTool('pen');
          this.syncPenIndicators();
        },
        onLive: (c) => {
          ed.pen.color = c; ed.pen.inkGradient = null;
          this.syncPenIndicators();
        },
      }),
      el('div', { class: 'wb-flyout-label', text: `渐变笔 · ${GRADIENTS.length} 种，含 matplotlib 配色` }),
      el('div', { class: 'wb-gradientgrid' }, GRADIENTS.map((g) => el('button', {
        class: 'wb-gradient' + (ed.pen.inkGradient === g.id ? ' active' : ''),
        type: 'button', title: g.name, dataset: { gradient: g.id },
        style: { background: `linear-gradient(90deg, ${g.stops.join(',')})` },
        onclick: () => {
          ed.pen.inkGradient = g.id;
          ed.pen.color = '#FF1F1F1F';
          ed.setTool('pen');
          this.syncPenIndicators();
        },
      }))),
      el('div', { class: 'wb-flyout-label', text: '箭头' }),
      el('div', { class: 'wb-row' }, [
        ['none', '无', '🚫'], ['end', '单箭头', '↗'], ['both', '双箭头', '↔'],
      ].map(([v, label, glyph]) => el('button', {
        class: 'wb-toggle' + (ed.pen.arrow === v ? ' active' : ''), type: 'button', title: label, text: glyph,
        onclick: (e) => {
          ed.pen.arrow = v;
          $$('.wb-toggle', e.currentTarget.parentElement).forEach((n) => n.classList.remove('active'));
          e.currentTarget.classList.add('active');
        },
      }))),
      el('p', { class: 'wb-hint', text: '按住 Shift 可画出直线；打开直尺后沿尺边画线也能得到直线。' }),
    );
    this.openFlyout(anchor, content, { title: '笔' });
  }

  openHighlighterFlyout(anchor, toggle = true) {
    if (toggle && this.flyoutAnchor === anchor) return this.closeFlyout();
    const ed = this.editor;
    const content = el('div', { class: 'wb-flyout-body' },
      this.slider('粗细', ed.highlighter.width, 8, 60, 2, (v) => { ed.highlighter.width = v; }),
      this.slider('不透明度', ed.highlighter.opacity * 100, 10, 100, 5, (v) => { ed.highlighter.opacity = v / 100; }),
      el('div', { class: 'wb-flyout-label', text: '绘制方式' }),
      el('div', { class: 'wb-row' }, el('button', {
        class: 'wb-toggle' + (ed.highlighter.straight ? ' active' : ''),
        type: 'button',
        title: '开启后像直线工具一样拉出笔直的高亮，两端为半圆形',
        text: '直线绘制',
        onclick: (e) => {
          ed.highlighter.straight = !ed.highlighter.straight;
          e.currentTarget.classList.toggle('active', ed.highlighter.straight);
          if (ed.highlighter.straight) ed.setTool('highlighter');
        },
      })),
      el('p', { class: 'wb-hint', text: '关闭时为自由手绘，平头；开启后拉出直线高亮，两端自动补成半圆。' }),
      this.colorField({
        label: '颜色',
        palette: PALETTE.highlighter,
        current: ed.highlighter.color.toUpperCase(),
        cols: 5,
        alpha: 0x5A,
        allowAlpha: false,
        onPick: (c) => { ed.highlighter.color = c; ed.setTool('highlighter'); },
        onLive: (c) => { ed.highlighter.color = c; },
      }),
      el('p', { class: 'wb-hint', text: '荧光笔半透明，用来描出下方的文字或图形。' }),
    );
    this.openFlyout(anchor, content, { title: '荧光笔' });
  }

  openEraserFlyout(anchor, toggle = true) {
    if (toggle && this.flyoutAnchor === anchor) return this.closeFlyout();
    const ed = this.editor;
    const content = el('div', { class: 'wb-flyout-body' },
      this.slider('橡皮大小', ed.eraserSize, 6, 60, 2, (v) => { ed.eraserSize = v; }),
      el('p', { class: 'wb-hint', text: '橡皮按整笔擦除：划过笔画即可删除该笔。图片、便签与文本框不会被擦掉，'
        + '需要时选中后按 Delete 删除。' }),
    );
    this.openFlyout(anchor, content, { title: '橡皮擦' });
  }

  openShapeFlyout(anchor) {
    const ed = this.editor;
    const shapes = [
      [T.RECT, '长方形', {}],
      [T.RECT, '正方形', { force: 'square', square: true }],
      [T.ELLIPSE, '圆形/椭圆', {}],
      [T.TRIANGLE, '三角形', {}],
      [T.PENTAGON, '五边形', {}],
      [T.BLOCK_ARROW, '块状箭头', {}],
      [T.PARALLELOGRAM, '平行四边形', {}],
      [T.DIAMOND, '菱形', {}],
      [T.RECT, '圆角矩形', { rounded: true }],
      [T.LINE, '虚线', { dash: true }],
      [T.LINE, '直线', {}],
      [T.ARROW, '单箭头', {}],
      [T.DOUBLE_ARROW, '双箭头', {}],
      [T.HEXAGON, '六边形', {}],
      [T.STAR, '五角星', {}],
    ];
    const curves = [
      ['parabola', '抛物线'],
      ['hyperbola', '双曲线'],
      ['sine', '正弦波'],
      ['cubic', '三次曲线'],
    ];
    const grid = el('div', { class: 'wb-shapegrid' });
    const apply = (kind, opts) => {
      ed.shapeKind = kind;
      ed.shapeCurve = opts.curve || null;
      ed.shapeForce = opts.force || null;
      ed.shapeStyle.rounded = !!opts.rounded;
      ed.shapeStyle.dash = !!opts.dash;
      ed.setTool('shape');
      ed.refreshCursor();
      this.syncTools();
    };
    for (const [kind, label, opts] of shapes) {
      // `force` counts too: 长方形 and 正方形 are the same element type, and only
      // the mode tells them apart, so exactly one of the two lights up.
      const active = ed.shapeKind === kind && (ed.shapeCurve || null) === (opts.curve || null)
        && !!ed.shapeStyle.rounded === !!opts.rounded && !!ed.shapeStyle.dash === !!opts.dash
        && (ed.shapeForce || null) === (opts.force || null);
      const b = el('button', {
        class: 'wb-shapebtn' + (active ? ' active' : ''), title: label, type: 'button',
        html: shapeIcon(kind, opts),
        onclick: () => {
          apply(kind, opts);
          $$('.wb-shapebtn', grid).forEach((n) => n.classList.remove('active'));
          b.classList.add('active');
        },
      });
      grid.append(b);
    }
    const dashToggle = el('button', {
      class: 'wb-toggle' + (ed.shapeStyle.dash ? ' active' : ''), type: 'button', text: '虚线',
      onclick: (e) => { ed.shapeStyle.dash = !ed.shapeStyle.dash; e.currentTarget.classList.toggle('active', ed.shapeStyle.dash); },
    });
    const fillToggle = el('button', {
      class: 'wb-toggle' + (ed.shapeStyle.filled ? ' active' : ''), type: 'button', text: '填充',
      onclick: (e) => {
        ed.shapeStyle.filled = !ed.shapeStyle.filled;
        e.currentTarget.classList.toggle('active', ed.shapeStyle.filled);
        // the fill colour control only exists while filling is on
        const anchor = this.flyoutAnchor;
        if (anchor) this.openShapeFlyout(anchor);
      },
    });
    const curveGrid = el('div', { class: 'wb-shapegrid' });
    for (const [curve, label] of curves) {
      const active = ed.shapeKind === 'curve' && ed.shapeCurve === curve;
      const b = el('button', {
        class: 'wb-shapebtn' + (active ? ' active' : ''), title: label, type: 'button',
        dataset: { curve },
        html: shapeIcon('curve', { curve }),
        onclick: () => {
          apply('curve', { curve });
          $$('.wb-shapebtn', curveGrid).forEach((n) => n.classList.remove('active'));
          $$('.wb-shapebtn', grid).forEach((n) => n.classList.remove('active'));
          b.classList.add('active');
        },
      });
      curveGrid.append(b);
    }
    const fitBtn = el('button', {
      class: 'wb-shapebtn' + (ed.tool === 'curvefit' ? ' active' : ''), type: 'button', title: '任意画 → 高次曲线拟合',
      dataset: { curve: 'fit' },
      html: shapeIcon('curve', { curve: 'fit' }),
      onclick: () => {
        ed.setTool('curvefit');
        this.syncTools();
        this.closeFlyout();
        this.toast('随意画一条线，松手后会拟合成一条高次曲线');
      },
    });
    curveGrid.append(fitBtn);
    const content = el('div', { class: 'wb-flyout-body' },
      el('div', { class: 'wb-flyout-label', text: '形状与线条' }), grid,
      el('div', { class: 'wb-flyout-label', text: '曲线 · 拖出一个范围，曲线自动铺满' }), curveGrid,
      this.colorField({
        label: '边框颜色',
        palette: PALETTE.pen.slice(0, 15),
        current: ed.shapeStyle.stroke,
        cols: 5,
        allowAlpha: false,
        onPick: (c) => { ed.shapeStyle.stroke = c; },
        onLive: (c) => { ed.shapeStyle.stroke = c; },
      }),
      this.slider('边框粗细', ed.shapeStyle.width, 0.8, 12, 0.2, (v) => { ed.shapeStyle.width = v; }, (v) => v.toFixed(1)),
      el('div', { class: 'wb-row' }, dashToggle, fillToggle),
      ed.shapeStyle.filled ? this.colorField({
        label: '填充颜色',
        palette: PALETTE.note,
        current: ed.shapeStyle.fill || ed.shapeStyle.stroke,
        cols: 6,
        allowAlpha: true,
        onPick: (c) => { ed.shapeStyle.fill = c; },
        onLive: (c) => { ed.shapeStyle.fill = c; },
      }) : null,
      el('p', { class: 'wb-hint', text: '拖动绘制；选中正方形后拖出的都是正方形，按住 Shift 也能画正方形 / 正圆 / 45° 直线。' }),
    );
    this.openFlyout(anchor, content, { title: '形状' });
  }

  openTextFlyout(anchor) {
    const ed = this.editor;
    const sizes = [12, 16, 20, 28, 40, 60, 96];
    const sizeRow = el('div', { class: 'wb-chiprow' });
    for (const s of sizes) {
      const b = el('button', {
        class: 'wb-chip' + (ed.textStyle.fontSize === s ? ' active' : ''), type: 'button', text: String(s),
        onclick: () => {
          ed.textStyle.fontSize = s;
          applyToSelectionUI(ed, (e) => { e.fontSize = s / ed.camera.zoom; });
          $$('.wb-chip', sizeRow).forEach((n) => n.classList.remove('active'));
          b.classList.add('active');
        },
      });
      sizeRow.append(b);
    }
    const styleToggle = (key, label, glyph) => el('button', {
      class: 'wb-toggle' + (ed.textStyle[key] ? ' active' : ''), type: 'button', title: label,
      html: `<b style="font-style:${key === 'italic' ? 'italic' : 'normal'};text-decoration:${key === 'underline' ? 'underline' : 'none'}">${glyph}</b>`,
      onclick: (e) => {
        ed.textStyle[key] = !ed.textStyle[key];
        e.currentTarget.classList.toggle('active', ed.textStyle[key]);
        applyToSelectionUI(ed, (el2) => { el2[key] = ed.textStyle[key]; });
      },
    });
    const alignRow = el('div', { class: 'wb-row' });
    for (const [a, glyph] of [['left', '⯇'], ['center', '≡'], ['right', '⯈']]) {
      alignRow.append(el('button', {
        class: 'wb-toggle' + (ed.textStyle.align === a ? ' active' : ''), type: 'button', text: glyph, title: a,
        onclick: (e) => {
          ed.textStyle.align = a;
          applyToSelectionUI(ed, (el2) => { el2.textAlign = a; });
          $$('.wb-toggle', alignRow).forEach((n) => n.classList.remove('active'));
          e.currentTarget.classList.add('active');
        },
      }));
    }
    // The background a text box can carry is what used to be the sticky note.
    // The values here do double duty, like the rest of the panel: they are the
    // defaults for the next box and they apply to the selected boxes at once.
    const filled = () => [...ed.selection].filter((el2) => el2.type === T.TEXT);
    const sampleFill = (filled()[0] && filled()[0].fill) || ed.textStyle.fill || '#FFFFE6A0';
    const fillAlpha = Math.round((argbAlpha(sampleFill) / 255) * 100);
    const curRadius = (filled()[0] && filled()[0].radius != null ? filled()[0].radius : ed.textStyle.radius) ?? 0.12;
    let pendingFill = null;
    const paintFillLive = (argb) => {
      ed.textStyle.fill = argb;
      const list = filled();
      if (!list.length) return;
      if (!pendingFill || pendingFill.elements !== ed.page.elements) {
        pendingFill = { snap: ed.snapshot(), elements: ed.page.elements };
      }
      for (const el2 of list) el2.fill = argb;
      ed.invalidate();
    };
    const commitFill = () => {
      if (!pendingFill) return;
      const { snap, elements } = pendingFill;
      pendingFill = null;
      if (elements !== ed.page.elements) return;
      ed.commitSnapshot(snap, '修改背景');
    };

    const content = el('div', { class: 'wb-flyout-body' },
      this.colorField({
        label: '颜色',
        palette: PALETTE.text,
        current: ed.textStyle.color,
        cols: 5,
        allowAlpha: false,
        onPick: (c) => {
          ed.textStyle.color = c;
          applyToSelectionUI(ed, (el2) => { el2.textColor = c; });
        },
        onLive: (c) => {
          ed.textStyle.color = c;
          applyToSelectionUI(ed, (el2) => { el2.textColor = c; });
        },
      }),
      el('div', { class: 'wb-flyout-label', text: '字号' }), sizeRow,
      el('div', { class: 'wb-flyout-label', text: '样式' }),
      el('div', { class: 'wb-row' },
        styleToggle('bold', '加粗', 'B'),
        styleToggle('italic', '斜体', 'I'),
        styleToggle('underline', '下划线', 'U'),
      ),
      el('div', { class: 'wb-flyout-label', text: '对齐' }), alignRow,
      this.colorField({
        label: '背景',
        palette: PALETTE.note,
        current: sampleFill,
        cols: 6,
        allowAlpha: true,
        onPick: (c) => { paintFillLive(c); commitFill(); },
        onLive: (c) => paintFillLive(c),
        onCommit: (c) => { paintFillLive(c); commitFill(); },
      }),
      el('div', { class: 'wb-row' },
        el('button', {
          class: 'wb-toggle', type: 'button', text: '无背景',
          title: '去掉背景，只留文字',
          onclick: () => {
            ed.textStyle.fill = null;
            applyToSelectionUI(ed, (el2) => { delete el2.fill; });
          },
        }),
      ),
      el('div', { class: 'wb-flyout-label', text: '不透明度' }),
      this.slider('透明度', fillAlpha, 10, 100, 5, (v) => {
        // Transparency lives in the alpha of the background colour, so it
        // travels with the file like the sticky note's did.
        const alpha = Math.round((v / 100) * 255);
        const base = ed.textStyle.fill || '#FFFFE6A0';
        paintFillLive(hexToArgb(argbToHex(base), alpha));
      }, (v) => `${Math.round(v)}%`, commitFill),
      el('div', { class: 'wb-flyout-label', text: '圆角' }),
      this.slider('圆角', Math.round(curRadius * 100), 0, 50, 1, (v) => {
        const r = v / 100;
        ed.textStyle.radius = r;
        const list = filled();
        if (!list.length) return;
        if (!pendingFill || pendingFill.elements !== ed.page.elements) {
          pendingFill = { snap: ed.snapshot(), elements: ed.page.elements };
        }
        for (const el2 of list) el2.radius = r;
        ed.invalidate();
      }, (v) => `${Math.round(v)}%`, commitFill),
      el('p', { class: 'wb-hint', text: '在画布上单击即可输入文字，支持中文输入法。' }),
      el('p', { class: 'wb-hint', text: '支持 LaTeX：$x^2$ 行内公式，$$\\int_0^1 x\\,dx$$ 独立公式，由 MathJax 渲染。' }),
      el('p', { class: 'wb-hint', text: '选中文本框后，操作栏里的字体按钮可以改正文与公式的字体、字号。' }),
    );
    this.openFlyout(anchor, content, { title: '文本' });
  }

  /** The same panel, opened from the selection's action bar. */
  openStickyStyleFlyout(anchor, editor = this.editor) {
    this.openFlyout(anchor, this.#stickyStyleBody(editor), { title: '便签样式' });
  }

  /** An annotation's own appearance panel, opened from the action bar. */
  openAnnotStyleFlyout(anchor, editor = this.editor) {
    this.openFlyout(anchor, this.#annotStyleBody(editor), { title: '注释样式' });
  }

  /**
   * What an annotation looks like: its title, the title's type and colour, and
   * the card behind it.
   *
   * A note is not a sticky note with a different name — its title has its own
   * typeface, size, colour and formula font — so it gets its own panel rather
   * than sharing one with the notes that only carry a body of text.  Like every
   * other style panel, each control writes the selected notes and doubles as the
   * default for the next one.
   */
  #annotStyleBody(editor = this.editor) {
    const ed = editor;
    const targets = () => [...ed.selection].filter((e) => e.type === T.ANNOT);
    const sample = targets()[0];
    let pending = null;
    const apply = (fn, label = '注释样式') => {
      const list = targets();
      if (!list.length || ed.blockedByLock()) return;
      const before = ed.snapshot();
      for (const e of list) fn(e);
      ed.commitSnapshot(before, label);
    };
    const applyLive = (fn) => {
      const list = targets();
      if (!list.length || ed.blockedByLock()) return;
      if (!pending || pending.elements !== ed.page.elements) {
        pending = { snap: ed.snapshot(), elements: ed.page.elements };
      }
      for (const e of list) fn(e);
      ed.invalidate();
    };
    const commitPending = () => {
      if (!pending) return;
      const { snap, elements } = pending;
      pending = null;
      if (elements !== ed.page.elements) return;
      ed.commitSnapshot(snap, '注释样式');
    };

    const curColor = sample ? sample.color : ed.noteStyle.color;
    const curAlpha = Math.round((argbAlpha(curColor) / 255) * 100);
    const curSize = Math.round(sample ? sample.fontSize : 15);
    const curFamily = (sample && sample.fontFamily) || 'sans';
    const curMath = (sample && sample.mathFont) || DEFAULT_MATH_FONT;

    const select = (items, value, onChange) => {
      const s = el('select', { class: 'wb-select' });
      for (const it of items) s.append(el('option', { value: it.value, text: it.label }));
      s.value = value;
      s.addEventListener('change', () => onChange(s.value));
      return s;
    };
    const row = (label, control) => el('label', { class: 'wb-fieldrow' },
      el('span', { class: 'wb-fieldname', text: label }), control);

    // The title is edited here as well as through its dialog: the panel is
    // where the user already is when they are changing how the note looks.
    const title = el('input', {
      class: 'wb-input',
      value: sample ? sample.title || '' : '',
      placeholder: '标题',
      oninput: (ev) => applyLive((e) => { e.title = ev.target.value; }),
      onchange: () => commitPending(),
    });

    const paint = (color, alpha) => {
      ed.noteStyle.color = hexToArgb(argbToHex(color), alpha == null ? argbAlpha(ed.noteStyle.color) : alpha);
      applyLive((e) => {
        e.color = hexToArgb(argbToHex(color), alpha == null ? argbAlpha(e.color) : alpha);
      });
    };

    return el('div', { class: 'wb-flyout-body' },
      row('标题', title),
      row('字体', select(TEXT_FONTS.map((f) => ({ value: f.id, label: f.label })), curFamily,
        (v) => apply((e) => { e.fontFamily = v; }, '注释标题字体'))),
      row('公式', select(MATH_FONTS.map((m) => ({ value: m.id, label: m.label })), curMath,
        (v) => apply((e) => { e.mathFont = v; }, '注释公式字体'))),
      this.slider('字号', curSize, 9, 48, 1, (v) => {
        applyLive((e) => { e.fontSize = v; });
      }, (v) => String(Math.round(v)), commitPending),
      this.colorField({
        label: '文字颜色',
        palette: PALETTE.text,
        current: (sample && sample.textColor) || '#FF1F1F1F',
        cols: 5,
        allowAlpha: false,
        onPick: (c) => { apply((e) => { e.textColor = c; }, '注释文字颜色'); },
        onLive: (c) => { applyLive((e) => { e.textColor = c; }); },
      }),
      this.colorField({
        label: '注释颜色',
        palette: PALETTE.note,
        current: curColor,
        cols: 6,
        allowAlpha: true,
        onPick: (color) => { paint(color, null); commitPending(); },
        onLive: (color) => paint(color, null),
        onCommit: (color) => { paint(color, parseColor(color).a); commitPending(); },
      }),
      this.slider('透明度', curAlpha, 10, 100, 5, (v) => {
        const alpha = Math.round((v / 100) * 255);
        ed.noteStyle.color = hexToArgb(argbToHex(ed.noteStyle.color), alpha);
        applyLive((e) => { e.color = hexToArgb(argbToHex(e.color), alpha); });
      }, (v) => `${Math.round(v)}%`, commitPending),
      el('p', { class: 'wb-hint', text: sample
        ? `修改所选 ${targets().length} 个注释；标题里的 $…$ 由 MathJax 渲染。`
        : '在画布上单击放置注释，双击标题可以改文字。' }),
    );
  }

  /**
   * Sticky-note appearance: colour, transparency and corner rounding.
   *
   * Everything here does double duty, like the text flyout does: the values
   * become the defaults for the next note *and* are applied to the sticky
   * notes that are selected right now.
   */
  #stickyStyleBody(editor = this.editor) {
    const ed = editor;
    // The targets are resolved on every change rather than captured here:
    // undo replaces the element objects wholesale and re-points the selection,
    // so a list taken when the panel opened would go stale.
    // An annotation's card takes the same colour, opacity and rounding as a
    // sticky note: they are the same kind of paper, and one set of controls
    // means one place to look.
    const targets = () => [...ed.selection].filter((e) => e.type === T.STICKY || e.type === T.ANNOT);
    const sample = targets()[0];
    const curColor = sample ? sample.color : ed.noteStyle.color;
    const curAlpha = Math.round((argbAlpha(curColor) / 255) * 100);
    const curRadius = sample && sample.radius != null ? sample.radius : ed.noteStyle.radius;

    /** One undo step per gesture: the snapshot is taken on the first change
     *  of a drag and pushed when the slider settles. */
    let pending = null;
    const apply = (fn) => {
      const list = targets();
      if (!list.length) return;
      if (ed.blockedByLock()) return;
      const before = ed.snapshot();
      for (const e of list) fn(e);
      ed.commitSnapshot(before, '便签样式');
    };
    const applyLive = (fn) => {
      const list = targets();
      if (!list.length) return;
      if (ed.blockedByLock()) return;
      if (!pending || pending.elements !== ed.page.elements) {
        pending = { snap: ed.snapshot(), elements: ed.page.elements };
      }
      for (const e of list) fn(e);
      ed.invalidate();
    };
    const commitPending = () => {
      if (!pending) return;
      const { snap, elements } = pending;
      pending = null;
      // An undo in the middle of the gesture already replaced the page.
      if (elements !== ed.page.elements) return;
      ed.commitSnapshot(snap, '便签样式');
    };

    // The palette expresses a hue only: each note keeps the transparency it
    // already had, the same rule the action bar's colour picker uses.  The
    // spectrum picker is the one place that can change the alpha as well, so it
    // applies live and commits once, like the sliders below.
    const paint = (color, alpha) => {
      ed.noteStyle.color = hexToArgb(argbToHex(color), alpha == null ? argbAlpha(ed.noteStyle.color) : alpha);
      applyLive((e) => {
        e.color = hexToArgb(argbToHex(color), alpha == null ? argbAlpha(e.color) : alpha);
      });
    };
    const colorRow = this.colorField({
      label: '便签颜色',
      palette: PALETTE.note,
      current: curColor,
      cols: 6,
      allowAlpha: true,
      // A palette click is a complete edit on its own, so it commits; dragging
      // in the spectrum paints live and commits once on release.
      onPick: (color) => { paint(color, null); commitPending(); },
      onLive: (color) => paint(color, null),
      onCommit: (color) => { paint(color, parseColor(color).a); commitPending(); },
    });

    return el('div', { class: 'wb-flyout-body' },
      colorRow,
      el('div', { class: 'wb-flyout-label', text: '不透明度' }),
      this.slider('透明度', curAlpha, 10, 100, 5, (v) => {
        // Transparency lives in the ARGB alpha of the note's colour, so it
        // travels with the file and Whiteboard understands it too.
        const alpha = Math.round((v / 100) * 255);
        ed.noteStyle.color = hexToArgb(argbToHex(ed.noteStyle.color), alpha);
        applyLive((e) => { e.color = hexToArgb(argbToHex(e.color), alpha); });
      }, (v) => `${Math.round(v)}%`, commitPending),
      el('div', { class: 'wb-flyout-label', text: '圆角' }),
      this.slider('圆角', Math.round(curRadius * 100), 0, 50, 1, (v) => {
        const r = v / 100;
        ed.noteStyle.radius = r;
        applyLive((e) => { e.radius = r; });
      }, (v) => `${Math.round(v)}%`, commitPending),
      el('p', { class: 'wb-hint', text: sample
        ? `修改所选 ${targets().length} 张便签；同样的样式也会用于新建的便签。`
        : '在画布上单击放置便签，直接输入文字。' }),
      el('p', { class: 'wb-hint', text: '支持 LaTeX：$E=mc^2$，独立公式写成 $$…$$，由 MathJax 渲染。' }),
    );
  }

  openReactionFlyout(anchor) {
    const ed = this.editor;
    const row = el('div', { class: 'wb-reactions' });
    for (const r of REACTIONS) {
      row.append(el('button', {
        class: 'wb-reaction' + (ed.reactionEmoji === r ? ' active' : ''), type: 'button', text: r,
        onclick: () => {
          ed.reactionEmoji = r;
          ed.setTool('reaction');
          this.syncTools();
          $$('.wb-reaction', row).forEach((n) => n.classList.remove('active'));
        },
      }));
    }
    this.openFlyout(anchor, el('div', { class: 'wb-flyout-body' },
      el('div', { class: 'wb-flyout-label', text: '选择反应，然后在画布上点击放置' }), row), { title: '反应' });
  }

  openMoreFlyout(anchor) {
    const ed = this.editor;
    const row = (icon, label, fn) => el('button', {
      class: 'wb-morerow', type: 'button', onclick: () => { this.closeFlyout(); fn(); },
    }, el('span', { class: 'wb-moreicon', html: svg(ICONS[icon], 18) }), el('span', { text: label }));

    const content = el('div', { class: 'wb-flyout-body wb-more' },
      row('trash', '删除所选 · Delete', () => this.app.deleteSelection()),
      row('scissors', '剪切所选 · Ctrl+X', () => ed.copySelection(true)),
      row('copy', '复制所选 · Ctrl+C', () => { ed.copySelection(false); this.toast('已复制'); }),
      row('table', '插入表格', () => { ed.setTool('table'); this.syncTools(); }),
      row('image', '插入图片', () => this.app.pickImage()),
      row('reaction', '反应', () => { ed.setTool('reaction'); this.syncTools(); }),
      row('wand', '墨迹转形状 · Alt+B', () => this.app.beautify()),
      row('curve', '曲线拟合所选墨迹，高次曲线', () => this.app.fitSelectionCurves()),
      row('pages', '页面面板', () => this.togglePages(true)),
      row('plus', '在当前页之前新建画纸 · Ctrl+Alt+P', () => { ed.addPageBefore(); this.syncPages(); }),
      row('plus', '在当前页之后新建画纸 · Ctrl+Alt+N', () => { ed.addPageAfter(); this.syncPages(); }),
      row('copy', '复制当前画纸', () => { ed.duplicatePage(); this.syncPages(); }),
      row('front', '置于顶层 · Ctrl+Shift+]', () => ed.reorderSelection('front')),
      row('back', '置于底层 · Ctrl+Shift+[', () => ed.reorderSelection('back')),
      row('lock', '锁定 / 解锁所选', () => this.app.toggleLock()),
      row('help', '编辑替代文本 · Alt text', () => this.app.editAltText()),
      row('trash', '清空当前画纸', () => this.app.clearPage()),
      row('plus', '新建白板', () => this.app.newDocument()),
      row('save', '另存为 .note 文件…', () => this.app.saveAs()),
      row('compress', '一键压缩 .note，删除未引用的资源', () => this.app.compactCurrentNote()),
    );
    this.openFlyout(anchor, content, { title: '更多' });
  }

  openBackgroundFlyout(anchor) {
    if (this.flyoutAnchor === anchor) return this.closeFlyout();
    const ed = this.editor;
    const doc = ed.doc;
    const applyColor = (color) => {
      if (ed.doc !== doc || doc.backgroundColor === color || ed.blockedByLock()) return;
      doc.backgroundColor = color;
      ed.invalidate();
      ed.onContentChange?.();
      this.invalidateThumbs({ refresh: true });
    };
    const styles = [['none', '无', 'none'], ['grid', '方格', 'grid'], ['lines', '横线', 'lines'], ['dots', '点阵', 'dots']];
    const row = el('div', { class: 'wb-bgrow' });
    for (const [id, label, icon] of styles) {
      const b = el('button', {
        class: 'wb-bgbtn' + (ed.background.style === id ? ' active' : ''), type: 'button', title: label,
        html: svg(ICONS[icon], 22) + `<span>${label}</span>`,
        onclick: () => {
          ed.background.style = id;
          ed.invalidate();
          $$('.wb-bgbtn', row).forEach((n) => n.classList.remove('active'));
          b.classList.add('active');
        },
      });
      row.append(b);
    }
    const colors = ['#FFFFFF', '#FAF9F8', '#F3F2F1', '#FFF8E7', '#EAF3FB', '#1B1A19'];
    const content = el('div', { class: 'wb-flyout-body' },
      el('div', { class: 'wb-flyout-label', text: '背景样式' }), row,
      this.slider('网格间距', ed.background.spacing, 10, 80, 5, (v) => { ed.background.spacing = v; ed.invalidate(); }),
      this.colorField({
        label: '画布颜色',
        palette: colors.map((c, i) => ({ name: `预设 ${i + 1}`, argb: hexToArgb(c.slice(1), 0xFF) })),
        current: ed.doc.backgroundColor,
        cols: 6,
        allowAlpha: false,
        onPick: applyColor,
        onLive: applyColor,
      }),
    );
    this.openFlyout(anchor, content, { title: '画布背景' });
  }

  openSettingsFlyout(anchor) {
    if (this.flyoutAnchor === anchor) return this.closeFlyout();
    const ed = this.editor;
    const locRow = el('div', { class: 'wb-chiprow' });
    for (const [id, label] of [['bottom', '底部'], ['top', '顶部'], ['left', '左侧'], ['right', '右侧']]) {
      const b = el('button', {
        class: 'wb-chip' + (ed.toolbarLocation === id ? ' active' : ''), type: 'button', text: label,
        onclick: () => {
          this.applyToolbarLocation(id);
          $$('.wb-chip', locRow).forEach((n) => n.classList.remove('active'));
          b.classList.add('active');
          this.closeFlyout();
        },
      });
      locRow.append(b);
    }
    const toggle = (label, value, fn) => el('button', {
      class: 'wb-toggle' + (value ? ' active' : ''), type: 'button', text: label,
      onclick: (e) => { const v = !e.currentTarget.classList.contains('active'); e.currentTarget.classList.toggle('active', v); fn(v); },
    });
    const defaultRow = el('div', { class: 'wb-chiprow' });
    for (const [pct, label] of [[50, '50%'], [80, '80%'], [100, '100%'], [125, '125%'], [150, '150%']]) {
      defaultRow.append(el('button', {
        class: 'wb-chip' + (Math.abs(ed.defaultZoom * 100 - pct) < 0.5 ? ' active' : ''), type: 'button', text: label,
        title: `新建 / 打开白板时的默认比例 · 当前 ${Math.round(ed.camera.zoom * 100)}%`,
        onclick: (e) => {
          ed.defaultZoom = pct / 100;
          $$('.wb-chip', defaultRow).forEach((n) => n.classList.remove('active'));
          e.currentTarget.classList.add('active');
          this.toast(`默认比例已设为 ${pct}%，新建或打开白板时生效`, 'ok');
        },
      }));
    }
    const autoRow = el('div', { class: 'wb-chiprow' });
    for (const c of AUTO_SAVE_CHOICES) {
      autoRow.append(el('button', {
        class: 'wb-chip' + (this.app.autoSaveMinutes === c.minutes ? ' active' : ''), type: 'button', text: c.label,
        title: c.minutes
          ? `停止操作 ${c.label}后自动保存当前打开的文件`
          : '关闭自动保存',
        onclick: (e) => {
          this.app.setAutoSave(c.minutes);
          $$('.wb-chip', autoRow).forEach((n) => n.classList.remove('active'));
          e.currentTarget.classList.add('active');
        },
      }));
    }

    const content = el('div', { class: 'wb-flyout-body' },
      el('div', { class: 'wb-flyout-label', text: '工具栏位置' }), locRow,
      el('div', { class: 'wb-flyout-label', text: '新建 / 打开白板时的默认比例' }), defaultRow,
      el('div', { class: 'wb-flyout-label', text: '自动保存 · 不再操作一段时间后写盘' }), autoRow,
      el('p', { class: 'wb-hint', text: '计时从最后一次操作算起：画、点、按键、滚动都会重新计时，'
        + '完全没有操作满这段时间才保存；连续操作时不会写盘。'
        + '只对已经保存过文件的白板生效，新白板先按 Ctrl+S 存一次；正在输入文字时不会打断你。设置会记住。' }),
      el('div', { class: 'wb-flyout-label', text: '绘制' }),
      el('div', { class: 'wb-row' },
        toggle('对象吸附对齐', ed.snapEnabled, (v) => { ed.snapEnabled = v; }),
        toggle('自动增强墨迹形状', ed.enhanceInk, (v) => { ed.enhanceInk = v; }),
        toggle('高亮直线显示半圆端点', renderOptions.roundStraightHighlights, (v) => {
          renderOptions.roundStraightHighlights = v;
          ed.invalidate();
        }),
      ),
      el('div', { class: 'wb-flyout-label', text: '画布' }),
      el('div', { class: 'wb-row' },
        el('button', { class: 'wb-toggle', type: 'button', text: '背景…', onclick: () => this.openBackgroundFlyout(this.toolButtons.select) }),
        el('button', { class: 'wb-toggle', type: 'button', text: '导出…', onclick: () => { this.closeFlyout(); this.openExportDialog(); } }),
      ),
      el('p', { class: 'wb-hint', text: '“自动增强墨迹形状”开启后，画出的近似直线与闭合图形会自动吸附为精确形状。' }),
    );
    this.openFlyout(anchor, content, { title: '设置' });
  }

  /* ---------------------------------------------------------------- *
   * Context menu, right click
   * ---------------------------------------------------------------- */
  closeContextMenu() {
    this.menu?.remove();
    this.menu = null;
  }

  openContextMenu(localX, localY, pageX, pageY) {
    this.closeFlyout();
    const ed = this.editor;
    const world = ed.screenToWorld(localX, localY);
    const hit = ed.pickAt(world);
    if (hit && !ed.selection.has(hit)) {
      ed.selection.clear();
      ed.selection.add(hit);
      ed.onSelectionChange?.();
      ed.requestRender();
    }
    if (!hit) ed.clearSelection();

    const hasSel = ed.selection.size > 0;
    const n = ed.selection.size;
    const items = hasSel ? [
      { label: `剪切${n > 1 ? ` ${n} 项` : ''}`, hint: 'Ctrl+X', icon: 'scissors', run: () => ed.copySelection(true) },
      { label: '复制', hint: 'Ctrl+C', icon: 'copy', run: () => { ed.copySelection(false); this.toast('已复制'); } },
      { label: '再制', hint: 'Ctrl+D', icon: 'copy', run: () => ed.duplicateSelection() },
      { separator: true },
      { label: '置于顶层', hint: 'Ctrl+Shift+]', icon: 'front', run: () => ed.reorderSelection('front') },
      { label: '置于底层', hint: 'Ctrl+Shift+[', icon: 'back', run: () => ed.reorderSelection('back') },
      { label: [...ed.selection].some((e) => e.locked) ? '解锁' : '锁定', icon: 'lock', run: () => this.app.toggleLock() },
      { label: '编辑替代文本…', icon: 'help', run: () => this.app.editAltText() },
      { separator: true },
      { label: `删除${n > 1 ? ` ${n} 项` : ''}`, hint: 'Delete', icon: 'trash', danger: true, run: () => this.app.deleteSelection() },
    ] : [
      { label: '粘贴', hint: 'Ctrl+V', icon: 'copy', disabled: !ed.clipboard, run: () => ed.paste() },
      { label: '全选', hint: 'Ctrl+A', icon: 'marquee', run: () => ed.selectAll() },
      { label: '解锁全部', icon: 'unlock', run: () => this.app.unlockAll() },
      { separator: true },
      { label: '在此页之前新建画纸', hint: 'Ctrl+Alt+P', icon: 'plus', run: () => ed.addPageBefore() },
      { label: '在此页之后新建画纸', hint: 'Ctrl+Alt+N', icon: 'plus', run: () => ed.addPageAfter() },
      { separator: true },
      { label: '适应页面宽度', hint: 'Ctrl+0', icon: 'fit', run: () => ed.fitPageWidth() },
      { label: '显示整页', hint: 'Ctrl+Shift+0', icon: 'fitPage', run: () => ed.fitPage() },
      { separator: true },
      { label: '清空当前画纸', icon: 'trash', danger: true, run: () => this.app.clearPage() },
    ];

    const menu = el('div', { class: 'wb-menu' });
    for (const it of items) {
      if (it.separator) { menu.append(el('div', { class: 'wb-menu-sep' })); continue; }
      const row = el('button', {
        class: 'wb-menuitem' + (it.danger ? ' danger' : '') + (it.disabled ? ' disabled' : ''),
        type: 'button', disabled: it.disabled || false,
        onclick: () => { this.closeContextMenu(); it.run(); },
      },
        el('span', { class: 'wb-menuicon', html: svg(ICONS[it.icon] || ICONS.more, 16) }),
        el('span', { class: 'wb-menulabel', text: it.label }),
        it.hint ? el('span', { class: 'wb-menu-hint', text: it.hint }) : null,
      );
      menu.append(row);
    }
    this.flyoutLayer.append(menu);
    // flyoutLayer is position:fixed, so client coordinates are what we want
    menu.style.left = clamp(pageX, 8, Math.max(8, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.top = clamp(pageY, 8, Math.max(8, window.innerHeight - menu.offsetHeight - 8)) + 'px';
    this.menu = menu;
  }

  /* ---------------------------------------------------------------- *
   * Dialogs
   * ---------------------------------------------------------------- */
  /**
   * A clickable row for a modal file/dialog list: glyph, title, description.
   * The action runs after the dialog has closed, so it is free to open another
   * dialog or popover.
   */
  fileRow(dlg, { glyph = '⬇', title, desc, action }) {
    return el('button', {
      class: 'wb-filerow', type: 'button',
      onclick: () => { dlg.close(); action(); },
    },
      el('span', { class: 'wb-fileicon', text: glyph }),
      el('span', { class: 'wb-filename' }, el('b', { text: title }), el('div', { class: 'wb-pagedesc', text: desc })),
    );
  }

  /**
   * Show a modal dialog.  Only one is ever on screen: opening a second one
   * 快捷方式连按两次、从「打开」跳到「最近使用」…， replaces the first instead of
   * stacking modals on top of each other.
   *
   * `onClose` runs however the dialog goes away, the foot buttons, the close
   * button, a click on the backdrop or another dialog replacing it, so a caller
   * that waits for an answer never waits forever.
   */
  dialog(title, body, { wide = false, actions = [], onClose = null } = {}) {
    this.closeDialog();
    const back = el('div', { class: 'wb-modal' });
    let told = false;
    const close = () => {
      back.remove();
      if (this.dialogNode === back) this.dialogNode = null;
      if (told) return;
      told = true;
      onClose?.();
    };
    const dlg = el('div', { class: 'wb-dialog' + (wide ? ' wide' : '') },
      el('div', { class: 'wb-dialog-head' }, el('h3', { text: title }), btn('close', '关闭', close, 'sm')),
      el('div', { class: 'wb-dialog-body' }, body),
      actions.length ? el('div', { class: 'wb-dialog-foot' }, actions) : null,
    );
    back.append(dlg);
    document.body.append(back);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
    this.dialogNode = back;
    this.dialogCloser = close;
    return { close, node: dlg };
  }

  /** Close whatever modal is open, no-op when there is none. */
  closeDialog() {
    const closer = this.dialogCloser;
    this.dialogCloser = null;
    this.dialogNode?.remove();
    this.dialogNode = null;
    closer?.();
  }

  openExportDialog() {
    const app = this.app;
    const ed = this.editor;
    const list = el('div', { class: 'wb-filelist' });
    const body = el('div', {},
      el('p', { class: 'wb-hint', text: '快速导出当前画纸为图片，或把全部画纸导出为一个 PDF。' }),
      list,
      el('p', { class: 'wb-hint', text: '提示：Ctrl+S 保存会覆盖当前打开的 .note；想保留原件请用「另存为」。保存后的文件可直接用 Microsoft Whiteboard 打开。' }),
    );
    // The dialog exists before its rows, so every row closes the real one.
    const dlg = this.dialog('导出白板', body, { wide: true });
    list.append(
      this.fileRow(dlg, { title: 'PNG 图片', desc: '导出当前画纸为 PNG · 2 倍分辨率', action: () => app.exportPng() }),
      this.fileRow(dlg, { title: 'PDF 文档', desc: `导出全部 ${ed.pageCount} 张画纸为一个 PDF`, action: () => app.exportPdf() }),
      this.fileRow(dlg, { title: 'ZIP · JSON 与资源', desc: '导出白板数据与资源，便于二次处理', action: () => app.exportZip() }),
      this.fileRow(dlg, { title: '另存为 .note', desc: '保存成一个新的 .note 文件，不动原文件', action: () => app.saveAs() }),
      this.fileRow(dlg, { title: '一键压缩 .note', desc: '删除文件里没有任何对象引用的图片等资源，缩小文件体积', action: () => app.compactCurrentNote() }),
    );
  }

  toast(message, kind = 'info', ms = 2600) {
    const t = el('div', { class: `wb-toast ${kind}`, text: message });
    let host = $('.wb-toasts');
    if (!host) { host = el('div', { class: 'wb-toasts' }); document.body.append(host); }
    host.append(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 320); }, ms);
  }

  /**
   * The small pill at the top of the window.
   *
   * With a fraction 0..1 it also grows a progress bar; with only a message it
   * stays the plain pill every other command has always used.
   */
  progress(message, ratio = null) {
    let host = $('.wb-progress');
    if (!host) { host = el('div', { class: 'wb-progress hidden' }); document.body.append(host); }
    if (!message) {
      host.replaceChildren();
      host.classList.add('hidden');
      host.dataset.ratio = '';
      return;
    }
    const fraction = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : null;
    host.replaceChildren(
      el('span', { class: 'wb-progress-text', text: message }),
      fraction == null ? null : el('div', { class: 'wb-progress-track', role: 'progressbar',
        'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(fraction * 100)) },
        el('div', { class: 'wb-progress-fill', style: { width: `${Math.round(fraction * 100)}%` } })),
    );
    if (fraction != null) host.dataset.ratio = fraction.toFixed(3); else host.dataset.ratio = '';
    host.classList.remove('hidden');
  }

  showShortcuts() {
    const rows = [
      ['Ctrl + Z / Ctrl + Y', '撤销 / 重做'],
      ['Ctrl + C / Ctrl + X / Ctrl + V', '复制 / 剪切 / 粘贴'],
      ['Ctrl + D', '再制所选'],
      ['Ctrl + A', '全选当前画纸'],
      ['Delete / Backspace', '删除所选'],
      ['方向键 · Shift 加速', '微移所选 / 平移画布'],
      ['Alt + ← / →', '旋转所选对象'],
      ['Ctrl + Shift + ] / [', '置于顶层 / 置于底层'],
      ['Alt + B', '墨迹转形状 · Beautify'],
      ['Ctrl + 滚轮 / 滚轮', '缩放 / 平移 · Shift 横向'],
      ['空格 + 拖动，或中键拖动', '平移画布'],
      ['1 – 9 / 0', '按工具栏顺序选择工具 · 1 套索、2 矩形框选、3 移动画布…0 文本'],
      ['V / M / G', '套索选择 / 矩形框选 / 移动画布'],
      ['P / H / L / E', '笔 / 荧光笔 / 激光笔 / 橡皮擦'],
      ['R', '尺子开关 · 沿尺边画直线'],
      ['S / T / B / O', '形状 / 文本 / 表格 / 反应'],
      ['Shift + N', '新建白板 · 大写字母是独立的快捷键'],
      ['Shift + 绘制', '直线 / 正方形 / 正圆'],
      ['Tab / Shift + Tab', '调色盘里的下一个 / 上一个颜色'],
      ['Ctrl + 0 / Ctrl + Shift + 0', '适应宽度 / 显示整页'],
      ['Ctrl + + / Ctrl + −', '放大 / 缩小'],
      ['Page Up / Page Down', '上一页 / 下一页'],
      ['Ctrl + Alt + N / Ctrl + Alt + P', '在当前页之后 / 之前新建画纸'],
      ['Ctrl + Shift + P', '显示 / 隐藏页面面板'],
      ['Ctrl + S / Ctrl + Shift + S', '保存 .note / 另存为新 .note'],
      ['Ctrl + Shift + I', '导入 PDF'],
      ['双击文本 / 便签 / 表格', '编辑内容'],
      ['Esc', '关闭打开的面板 / 取消框选，不会改变工具的颜色等属性'],
      ['F1', '显示本帮助'],
    ];
    const table = el('table', { class: 'wb-shortcuts' });
    for (const [k, v] of rows) table.append(el('tr', {}, el('td', {}, el('kbd', { text: k })), el('td', { text: v })));
    this.dialog('键盘快捷键', table, { wide: true });
  }
}

/** CSS background for a pen slot: its gradient when it has one, else its colour. */
function penSwatch(pen) {
  if (pen?.inkGradient) {
    const g = GRADIENTS.find((x) => x.id === pen.inkGradient) || GRADIENTS[0];
    return `linear-gradient(90deg, ${g.stops.join(',')})`;
  }
  return argbToHex(pen?.color || '#FF1F1F1F');
}

function shapeIcon(kind, opts = {}) {
  const s = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">';
  const CURVES = {
    parabola: '<path d="M3 6c3 0 4.5 12 9 12s6-12 9-12"/>',
    hyperbola: '<path d="M9 20c-2-1.5-3-4.5-3-8s1-6.5 3-8"/><path d="M15 4c2 1.5 3 4.5 3 8s-1 6.5-3 8"/>',
    sine: '<path d="M3 12c2.5-6 5-6 7.5 0s5 6 7.5 0"/>',
    cubic: '<path d="M3 19c4 0 5-14 9-14s5 14 9 14"/>',
    fit: '<path d="M3 18c2-8 5 4 7-2s3-8 5-4 4 2 6-2" stroke-dasharray="2 2"/><path d="M3 16c3-2 6 1 9-1s6-3 9-1"/>',
  };
  let body;
  if (CURVES[opts.curve]) body = CURVES[opts.curve];
  else if (opts.dash) body = '<path d="M3 19L21 5" stroke-dasharray="3 2.5"/>';
  else {
    const map = {
      [T.LINE]: '<path d="M4 20L20 4"/>',
      [T.ARROW]: '<path d="M4 20L20 4"/><path d="M13 4h7v7"/>',
      [T.DOUBLE_ARROW]: '<path d="M4 20L20 4"/><path d="M4 14v6h6"/><path d="M13 4h7v7"/>',
      [T.RECT]: opts.square
        ? '<rect x="5" y="5" width="14" height="14"/>'
        : (opts.rounded ? '<rect x="3.5" y="6" width="17" height="12" rx="4"/>' : '<rect x="3.5" y="6" width="17" height="12"/>'),
      [T.ELLIPSE]: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>',
      [T.TRIANGLE]: '<path d="M12 5l8 14H4z"/>',
      [T.DIAMOND]: '<path d="M12 4l8 8-8 8-8-8z"/>',
      [T.PENTAGON]: '<path d="M12 4l8 6-3 9H7l-3-9z"/>',
      [T.HEXAGON]: '<path d="M8 5h8l4 7-4 7H8l-4-7z"/>',
      [T.STAR]: '<path d="M12 4l2.4 5 5.6.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.6-.8z"/>',
      [T.PARALLELOGRAM]: '<path d="M7 6h13l-3 12H4z"/>',
      [T.BLOCK_ARROW]: '<path d="M3 9h9V6l9 6-9 6v-3H3z"/>',
    };
    body = map[kind] || map[T.RECT];
  }
  return s + body + '</svg>';
}

function applyToSelectionUI(ed, fn) {
  if (!ed.selection.size) return;
  if (ed.blockedByLock()) return;
  const before = ed.snapshot();
  for (const e of ed.selection) fn(e);
  ed.commitSnapshot(before, '修改样式');
}
