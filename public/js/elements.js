/**
 * Element model.
 *
 * The numeric type codes and the on-disk shape of every element mirror the
 * Microsoft Whiteboard local `.note` format exactly, so files written by this
 * application can be read back by Whiteboard, and vice-versa, for all the
 * standard element kinds.  Codes in the 4xxxxx range are clone extensions; they
 * are still stored as plain JSON in the same page files.
 */
import { Rect, rectFromPoints, distToPolyline, distToSegment, pointInPolygon, boundsOfRotatedRect, rotatePoint, polylineIntersectsRect } from './geometry.js';
import { createPage } from './document.js';

export const T = {
  /* --- types observed in real .note archives ------------------------- */
  INK: 100001,          // freehand pen: { inks:[{x,y,pr}] }
  HIGHLIGHTER: 100005,  // translucent freehand: { points:[{point:"x,y"}] }
  LINE: 200002,
  RECT: 200003,
  ELLIPSE: 200004,
  ARROW: 200015,
  POLYLINE: 200017,
  IMAGE: 300001,        // { bounds, rotation, fileName }
  TEXT: 300002,         // { bounds, fontSize, text, textColor }

  /* --- clone extensions --------------------------------------------- */
  TRIANGLE: 200005,
  DIAMOND: 200006,
  PENTAGON: 200007,
  HEXAGON: 200008,
  STAR: 200009,
  PARALLELOGRAM: 200010,
  BLOCK_ARROW: 200011,
  DOUBLE_ARROW: 200016,
  STICKY: 400001,       // { bounds, color, text, textColor, fontSize }
  TABLE: 400002,        // { bounds, rows, cols, cells, ... }
  REACTION: 400003,     // { bounds, emoji }
  /**
   * A note pinned to the board: a title bar with a button, and, once opened, a
   * little whiteboard of its own underneath, `board`.
   */
  ANNOT: 400004,
};

export const POLYGON_SHAPES = new Set([
  T.TRIANGLE, T.DIAMOND, T.PENTAGON, T.HEXAGON, T.STAR, T.PARALLELOGRAM, T.BLOCK_ARROW,
]);

export const IS_SHAPE = new Set([
  T.LINE, T.RECT, T.ELLIPSE, T.ARROW, T.DOUBLE_ARROW, T.POLYLINE, T.HIGHLIGHTER,
  T.TRIANGLE, T.DIAMOND, T.PENTAGON, T.HEXAGON, T.STAR, T.PARALLELOGRAM, T.BLOCK_ARROW,
]);

export const IS_INK = new Set([T.INK]);
export const IS_OBJECT = new Set([T.IMAGE, T.TEXT, T.STICKY, T.TABLE, T.REACTION, T.ANNOT]);

/* ------------------------------------------------------------------ *
 * Annotations
 *
 * The element's own box is the *whole* footprint: the title bar, plus the
 * little whiteboard underneath once it is open.  Everything downstream — the
 * selection frame, culling, moving, resizing — then works on it unchanged, and
 * opening or closing one is nothing more than growing or shrinking that box.
 * ------------------------------------------------------------------ */
/**
 * Gap between the note's frame and the little board inside it, in world units.
 *
 * The board is inset so the note's own paper shows as a thin band all round it:
 * that band, plus the hairline on each side, is what makes the board inside the
 * note read as *inside the note* rather than as part of the board behind it.
 */
export const ANNOT_PAD = 6;
/** Height of the title bar, in world units, for a given font size. */
export function annotHeaderHeight(e) {
  const fs = Math.max(9, Number(e.fontSize) || 15);
  return Math.round(fs * 2.2);
}
/** The title bar of an annotation, in world units. */
export function annotHeaderRect(e) {
  const b = localBounds(e);
  return new Rect(b.x, b.y, b.w, Math.min(annotHeaderHeight(e), b.h));
}
/** The board under the title bar, inset from the note's frame, or null. */
export function annotBoardRect(e) {
  if (!e.expanded) return null;
  const b = localBounds(e);
  const header = annotHeaderHeight(e);
  const w = b.w - ANNOT_PAD * 2;
  const h = b.h - header - ANNOT_PAD * 2;
  if (w <= 8 || h <= 8) return null;
  return new Rect(b.x + ANNOT_PAD, b.y + header + ANNOT_PAD, w, h);
}
/** Height of the whole note when it is open, for a given width. */
export function annotOpenHeight(e) {
  const b = localBounds(e);
  return annotHeaderHeight(e) + ANNOT_PAD * 2 + (b.w - ANNOT_PAD * 2) * ANNOT_PAGE_H / ANNOT_PAGE_W;
}
/** The square button that opens and closes the note, in world units. */
export function annotToggleRect(e) {
  const h = annotHeaderRect(e);
  const size = Math.min(h.h - 8, 22);
  return new Rect(h.right - size - 6, h.y + (h.h - size) / 2, size, size);
}
/** Default size of a freshly placed note: a title bar and a small board. */
export const ANNOT_DEFAULT = { w: 330, board: 250 };

export function makeAnnot({
  bounds, title = '注释', color = '#FFFFFFFF', textColor = '#FF1F1F1F',
  fontSize = 15, board = null,
}) {
  const e = {
    type: T.ANNOT,
    bounds: bounds.toString(),
    title,
    color,
    textColor,
    fontSize,
    expanded: false,
    board,
  };
  return e;
}

/**
 * The little whiteboard behind one annotation.
 *
 * It is an ordinary document — the very same shape the main window holds — so
 * the editor can be pointed at it without knowing it is inside an annotation.
 * The page is a fixed size and the panel shows it fitted to its width, which
 * keeps drawing coordinates and screen coordinates a single scale apart.
 */
export const ANNOT_PAGE_W = 640;
export const ANNOT_PAGE_H = 480;

export function annotBoardDoc(e) {
  if (!e.board) {
    e.board = {
      pages: [createPage({ elements: [] })],
      currentPage: 0,
      screenWidthPixels: ANNOT_PAGE_W,
      screenHeightPixels: ANNOT_PAGE_H,
    };
  }
  return e.board;
}


/* ------------------------------------------------------------------ *
 * Palettes — sampled from Microsoft Whiteboard's own colour pickers.
 * ------------------------------------------------------------------ */
const pen = (hex, name) => ({ name, argb: '#FF' + hex });
const hl = (hex, name) => ({ name, argb: '#5A' + hex });
const solid = (hex, name) => ({ name, argb: '#FF' + hex });

export const PALETTE = {
  /* 15 ink colours + the two gradient pens Whiteboard ships */
  pen: [
    pen('1F1F1F', '黑'), pen('FED42F', '黄'), pen('FBAE16', '金'), pen('F36323', '橙'),
    pen('E71125', '红'), pen('C10051', '绛红'), pen('CF1178', '洋红'), pen('5B318D', '靛紫'),
    pen('914BB8', '紫'), pen('3ECCFD', '天蓝'), pen('0169BF', '蓝'), pen('7EC401', '黄绿'),
    pen('00A656', '绿'), pen('EBEBEB', '浅灰'), pen('FFFFFF', '白'),
  ],
  /* 15 highlighter colours, pre-multiplied with the 35 % highlighter alpha */
  highlighter: [
    hl('FED42F', '黄'), hl('FBAE16', '金'), hl('F36323', '橙'), hl('E71125', '红'),
    hl('C10051', '绛红'), hl('CF1178', '洋红'), hl('5B318D', '靛紫'), hl('914BB8', '紫'),
    hl('3ECCFD', '天蓝'), hl('0169BF', '蓝'), hl('7EC401', '黄绿'), hl('00A656', '绿'),
    hl('1F1F1F', '黑'), hl('EBEBEB', '浅灰'), hl('FFFFFF', '白'),
  ],
  /* 12 sticky-note colours */
  note: [
    solid('FFE6A0', '黄'), solid('FDCD7A', '橙'), solid('FBC19E', '杏'), solid('F18992', '红'), solid('ED99C9', '粉'),
    solid('CBE799', '嫩绿'), solid('9BE0BA', '绿'), solid('99D9EF', '天蓝'), solid('9FAFFA', '蓝'), solid('C9A3DD', '紫'),
    solid('EBEBEB', '浅灰'), solid('B6B6B6', '灰'),
  ],
  /* 15 text colours */
  text: [
    solid('E3E3E3', '浅灰'), solid('FFC012', '黄'), solid('FBAE16', '金'), solid('F7620D', '橙'), solid('E71125', '红'),
    solid('B7B7B7', '灰'), solid('5B2D90', '靛紫'), solid('914BB8', '紫'), solid('D10078', '洋红'), solid('C10051', '绛红'),
    solid('000000', '黑'), solid('0169BF', '蓝'), solid('31CCFF', '天蓝'), solid('7EC401', '黄绿'), solid('00A656', '绿'),
  ],
};

/**
 * Ink gradients.
 *
 * The first two are the ones Microsoft Whiteboard ships, 彩虹 and 极光; the rest
 * are the familiar matplotlib colormaps, sampled at even intervals — enough
 * stops that a stroke reads as the colormap instead of a few bands.
 *
 * `id` is what an element stores in `inkGradient`, so these names travel with
 * the document, Whiteboard ignores the field and paints the stroke solid.
 */
export const GRADIENTS = [
  { id: 'rainbow', name: '彩虹', stops: ['#D09734', '#EFB73B', '#E6C245', '#82AE3E', '#3EA03D', '#23A46A', '#2F9794', '#40A3AD'] },
  { id: 'aurora', name: '极光', stops: ['#583D71', '#546C9D', '#739CBD', '#7BBAC7', '#97CDCF', '#8CD1B5'] },
  { id: 'viridis', name: 'viridis', stops: ['#440154', '#46327E', '#365C8D', '#277F8E', '#1FA187', '#4AC16D', '#A0DA39', '#FDE725'] },
  { id: 'plasma', name: 'plasma', stops: ['#0D0887', '#5B02A3', '#9A179B', '#CB4679', '#ED7953', '#FB9F3A', '#FDCA26', '#F0F921'] },
  { id: 'inferno', name: 'inferno', stops: ['#000004', '#1B0C41', '#4A0C6B', '#781C6D', '#A52C60', '#CF4446', '#ED6925', '#FB9B06', '#F7D13D', '#FCFFA4'] },
  { id: 'magma', name: 'magma', stops: ['#000004', '#180F3D', '#440F76', '#721F81', '#9E2F7F', '#CD4071', '#F1605D', '#FD9668', '#FEC98D', '#FCFDBF'] },
  { id: 'cividis', name: 'cividis', stops: ['#00204D', '#00336F', '#39486B', '#575D6D', '#707173', '#8A8779', '#A69D75', '#C4B476', '#E4CC7B', '#FFEA46'] },
  { id: 'turbo', name: 'turbo', stops: ['#30123B', '#4145AB', '#4675ED', '#39A2FC', '#1BCFD4', '#62FC6B', '#BAF73C', '#F1CA3A', '#FB7E21', '#D93806', '#7A0403'] },
  { id: 'jet', name: 'jet', stops: ['#000080', '#0000FF', '#0080FF', '#00FFFF', '#80FF80', '#FFFF00', '#FF8000', '#FF0000', '#800000'] },
  { id: 'coolwarm', name: 'coolwarm', stops: ['#3B4CC0', '#6F92F3', '#A3C4F8', '#D0DCF7', '#F2D5CF', '#F6A582', '#DD5F4B', '#B40426'] },
  { id: 'spring', name: 'spring', stops: ['#FF00FF', '#FF40BF', '#FF8080', '#FFBF40', '#FFFF00'] },
  { id: 'summer', name: 'summer', stops: ['#008066', '#4CA666', '#99CC66', '#E5F266'] },
  { id: 'autumn', name: 'autumn', stops: ['#FF0000', '#FF4000', '#FF8000', '#FFBF00', '#FFFF00'] },
  { id: 'winter', name: 'winter', stops: ['#0000FF', '#0040E5', '#0080CC', '#00BFB2', '#00FF99'] },
  { id: 'ocean', name: 'ocean', stops: ['#007F00', '#008060', '#0080BF', '#005FBF', '#003F9F', '#001F7F'] },
  { id: 'terrain', name: 'terrain', stops: ['#333399', '#0099FF', '#00CC99', '#66CC66', '#CCCC66', '#CC9966', '#CC6633', '#FFFFFF'] },
  { id: 'twilight', name: 'twilight', stops: ['#E2D9E2', '#8A79A8', '#4A4A7A', '#2B2B4F', '#4A2B4F', '#8A4A5A', '#C97A6A', '#E2B0A0'] },
];

/** Gradient lookup by id, falls back to the rainbow pen. */
export function gradientById(id) {
  return GRADIENTS.find((g) => g.id === id) || GRADIENTS[0];
}

/** Legacy view of the two gradients, kept for callers that only need a list. */
export const GRADIENT_PENS = GRADIENTS.slice(0, 2).map((g) => ({ name: g.name, stops: g.stops }));

/* ------------------------------------------------------------------ *
 * Fonts
 * ------------------------------------------------------------------ */
/**
 * Families a text box can be set to.
 *
 * Every entry is a CSS stack rather than a single name: the same document is
 * opened on Windows, macOS and Linux, and the first family the system actually
 * has wins.  The ids are what an element stores in `fontFamily`.
 */
export const TEXT_FONTS = [
  {
    id: 'sans',
    label: '系统默认',
    css: '"Segoe UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB","Source Han Sans SC",system-ui,sans-serif',
  },
  { id: 'yahei', label: '微软雅黑', css: '"Microsoft YaHei","PingFang SC","Hiragino Sans GB","Noto Sans SC",sans-serif' },
  { id: 'simsun', label: '宋体', css: 'SimSun,"Songti SC","Noto Serif SC",serif' },
  { id: 'simhei', label: '黑体', css: 'SimHei,"Heiti SC","Noto Sans SC",sans-serif' },
  { id: 'kaiti', label: '楷体', css: 'KaiTi,"Kaiti SC",STKaiti,serif' },
  { id: 'fangsong', label: '仿宋', css: 'FangSong,"Fangsong SC","Noto Serif SC",serif' },
  { id: 'times', label: 'Times New Roman', css: '"Times New Roman",Times,"Songti SC",serif' },
  { id: 'arial', label: 'Arial', css: 'Arial,Helvetica,"Microsoft YaHei",sans-serif' },
  { id: 'georgia', label: 'Georgia', css: 'Georgia,"Times New Roman",serif' },
  { id: 'mono', label: '等宽', css: 'Consolas,"Courier New","Noto Sans Mono",monospace' },
];

/** The CSS stack for a family id, falling back to the system default. */
export function fontFamilyCss(id) {
  const f = TEXT_FONTS.find((t) => t.id === id);
  return f ? f.css : TEXT_FONTS[0].css;
}

/**
 * Space between a text box edge and its text, in world units.
 *
 * Shared with the sticky note, and with the DOM editor that has to line up
 * exactly with what the canvas draws.
 */
export function textPadding(bounds) {
  const w = bounds && bounds.w != null ? bounds.w : 0;
  return Math.min(10, Math.max(0, w) * 0.08);
}

/** The eight reactions Whiteboard offers. */
export const REACTIONS = ['⭐', '❤️', '✅', '❌', '👍', '❓', '🙂', '👏'];

/* ------------------------------------------------------------------ *
 * Construction helpers
 * ------------------------------------------------------------------ */
export function makeInk({ stroke, width, points, closed = false }) {
  return {
    type: T.INK,
    stroke,
    width,
    inks: points.map((p) => ({ x: r4(p.x), y: r4(p.y), pr: r4(p.pr ?? 0, 4) })),
  };
}

export function makePointsElement(type, { stroke, width, points, closed = false, dash = false }) {
  const e = {
    type,
    stroke,
    width: r4(width),
    closed: !!closed,
    points: points.map((p) => ({ point: `${r4(p.x)},${r4(p.y)}` })),
  };
  if (dash) e.dash = true;
  return e;
}

export function makeImage({ bounds, fileName, rotation = 0 }) {
  return { type: T.IMAGE, bounds: bounds.toString(), rotation, fileName };
}

export function makeText({
  bounds, text, fontSize, textColor = '#FF000000', fill = null,
  radius = null, fontFamily = null, mathFont = null, extra = {},
}) {
  const e = { type: T.TEXT, text, textColor, fontSize, bounds: bounds.toString(), ...extra };
  // Optional fields stay absent when unused, so a plain text box keeps the
  // shape it has always had on disk.
  if (fill) e.fill = fill;
  if (radius != null) e.radius = radius;
  if (fontFamily) e.fontFamily = fontFamily;
  if (mathFont) e.mathFont = mathFont;
  return e;
}

export function makeSticky({
  bounds, text = '', color = PALETTE.note[0].argb, textColor = '#FF000000',
  fontSize = 18, radius = undefined,
}) {
  const e = { type: T.STICKY, bounds: bounds.toString(), color, text, textColor, fontSize };
  if (radius != null) e.radius = radius;
  return e;
}

/**
 * Corner rounding of a sticky note, in world units.
 *
 * `radius` is stored per element as a ratio of the note's shorter side, so a
 * note keeps its shape when it is resized.  Notes written by Microsoft
 * Whiteboard carry no such field and fall back to `STICKY_RADIUS`; the field
 * itself is a clone extension that Whiteboard simply ignores.
 */
export const STICKY_RADIUS = 0.12;
export const MAX_STICKY_RADIUS = 0.5;

export function stickyCornerRadius(e, w, h) {
  const r = e && e.radius != null ? e.radius : STICKY_RADIUS;
  const ratio = Math.min(Math.max(Number(r) || 0, 0), MAX_STICKY_RADIUS);
  return ratio * Math.min(w, h);
}

export function makeTable({ bounds, rows = 4, cols = 4, cellW = 120, cellH = 44 }) {  return {
    type: T.TABLE,
    bounds: bounds.toString(),
    rows, cols,
    cells: Array.from({ length: rows }, () => Array.from({ length: cols }, () => '')),
    colWidths: Array.from({ length: cols }, () => cellW),
    rowHeights: Array.from({ length: rows }, () => cellH),
    headerRow: false,
    stroke: '#FF808285',
    width: r4(1.6),
    textColor: '#FF000000',
    fontSize: 16,
  };
}

const r4 = (v, n = 4) => Number(Number(v).toFixed(n));

export function makeReaction({ bounds, emoji }) {
  return { type: T.REACTION, bounds: bounds.toString(), emoji, rotation: 0 };
}

/* ------------------------------------------------------------------ *
 * Point accessors — normalise the three storage styles into {x,y,pr}
 * ------------------------------------------------------------------ */
const convertedPoints = new WeakMap();
const EMPTY_POINTS = [];

// Point transforms replace the array. Also detect appends and edits to the
// sampled points on the mutable arrays exposed by the element format.
export function pointGeometryStamp(points) {
  const count = points.length;
  const key = (point) => typeof point === 'string' ? point
    : (point?.point ?? `${point?.x},${point?.y},${point?.pr ?? ''}`);
  return `${count}|${key(points[0])}|${key(points[Math.floor(count / 2)])}|${key(points[count - 1])}`;
}

export function elementPoints(e) {
  if (e.type === T.INK) return e.inks || EMPTY_POINTS;
  if (e._preview) return e.points;
  if (Array.isArray(e.points)) {
    const stamp = pointGeometryStamp(e.points);
    const cached = convertedPoints.get(e.points);
    if (cached?.stamp === stamp) return cached.points;
    const points = e.points.map((p) => {
      if (typeof p === 'string') { const [x, y] = p.split(',').map(Number); return { x, y, pr: 1 }; }
      if (p.point) { const [x, y] = p.point.split(',').map(Number); return { x, y, pr: 1 }; }
      return { x: p.x, y: p.y, pr: p.pr ?? 1 };
    });
    convertedPoints.set(e.points, { stamp, points });
    return points;
  }
  return EMPTY_POINTS;
}

export function setElementPoints(e, pts) {
  if (e.type === T.INK) e.inks = pts.map((p) => ({ x: r4(p.x), y: r4(p.y), pr: r4(p.pr ?? 0, 4) }));
  else e.points = pts.map((p) => ({ point: `${r4(p.x)},${r4(p.y)}` }));
}

/**
 * Bounds memo, keyed by element.
 *
 * The answer is kept off the element on purpose.  Elements are written to disk
 * with JSON.stringify, so a cached rectangle stored as a property would be
 * saved with the board and read back as a plain object holding four numbers and
 * no clone method.  A WeakMap keeps the cache out of the file and lets it die
 * with the element.
 */
const boundsCache = new WeakMap();

/** The un-rotated bounding box of an element, in world units. */
export function localBounds(e) {
  // A stroke's box is the extent of every point it holds, so recomputing it is
  // proportional to the number of points. Culling asks for it once per element
  // per repaint, which turns that into real work on a page full of ink, so the
  // answer is memoised against a signature of the geometry it came from. A
  // shape stores its box as a string and the signature is that string, so an
  // unchanged shape is not re-parsed either.
  const geometry = e.bounds ?? elementPoints(e);
  const stamp = Array.isArray(geometry) && e.type === T.INK ? pointGeometryStamp(geometry) : null;
  const width = e.width || 0;
  const hit = boundsCache.get(e);
  if (hit && hit.geometry === geometry && hit.stamp === stamp && hit.width === width && hit.type === e.type) return hit.rect.clone();
  let out;
  if (e.bounds != null) {
    out = Rect.parse(e.bounds);
  } else {
    const r = rectFromPoints(geometry);
    // Shapes are stored as their outline; grow by half the stroke width so the
    // visual bounds match the geometry bounds.
    const pad = width / 2 + (IS_INK.has(e.type) ? width / 2 : 0);
    out = pad ? r.expand(pad) : r;
  }
  boundsCache.set(e, { geometry, stamp, width, type: e.type, rect: out });
  return out.clone();
}

/** Axis-aligned world bounds taking rotation into account. */
export function elementBounds(e) {
  const b = localBounds(e);
  if (e.rotation) return boundsOfRotatedRect(b, e.rotation);
  return b;
}

export function elementCenter(e) {
  const b = localBounds(e);
  return { x: b.cx, y: b.cy };
}

/* ------------------------------------------------------------------ *
 * Hit testing
 * ------------------------------------------------------------------ */
export function hitTest(e, px, py, tol) {
  if (e.hidden) return false;
  if (e.rotation) {
    const b = localBounds(e);
    const p = rotatePoint(px, py, b.cx, b.cy, -e.rotation);
    px = p.x; py = p.y;
  }
  switch (e.type) {
    case T.INK:
    case T.HIGHLIGHTER: {
      const pts = elementPoints(e);
      const w = e.type === T.HIGHLIGHTER ? Math.max(e.width, 6) : Math.max(e.width, tol * 2);
      return distToPolyline(px, py, pts, false) <= w / 2 + tol;
    }
    case T.LINE:
    case T.ARROW:
    case T.POLYLINE: {
      const pts = elementPoints(e);
      const closed = !!e.closed;
      const d = distToPolyline(px, py, pts, closed);
      if (d <= (e.width || 1) / 2 + tol) return true;
      if (closed && pointInPolygon(px, py, pts)) return true;
      return false;
    }
    case T.RECT:
    case T.TRIANGLE: case T.DIAMOND: case T.PENTAGON:
    case T.HEXAGON: case T.STAR: case T.PARALLELOGRAM: {
      const pts = elementPoints(e);
      const d = distToPolyline(px, py, pts, true);
      if (d <= (e.width || 1) / 2 + tol) return true;
      return e.filled && pointInPolygon(px, py, pts);
    }
    case T.ELLIPSE: {
      const b = localBounds(e);
      const rx = b.w / 2 + tol, ry = b.h / 2 + tol;
      const ix = rx > 0 ? (px - b.cx) / rx : 0;
      const iy = ry > 0 ? (py - b.cy) / ry : 0;
      const outer = ix * ix + iy * iy <= 1;
      if (!outer) return false;
      if (e.filled) return true;
      const irx = Math.max(rx - ((e.width || 1) + tol * 2), 0.0001);
      const iry = Math.max(ry - ((e.width || 1) + tol * 2), 0.0001);
      const ox = (px - b.cx) / irx, oy = (py - b.cy) / iry;
      return ox * ox + oy * oy >= 1;
    }
    default:
      return localBounds(e).expand(tol).containsPoint(px, py);
  }
}

/** Marquee, rubber-band, selection test. */
export function intersectsRect(e, rect, tol = 0) {
  if (e.hidden) return false;
  const bounds = elementBounds(e);
  if (!bounds.expand(tol).intersects(rect)) return false;
  if (IS_INK.has(e.type) || e.points) {
    const pts = elementPoints(e);
    if (e.type === T.ELLIPSE || e.type === T.RECT || POLYGON_SHAPES.has(e.type)) {
      if (rect.containsRect(bounds)) return true;
      const corners = [
        { x: rect.left, y: rect.top }, { x: rect.right, y: rect.top },
        { x: rect.right, y: rect.bottom }, { x: rect.left, y: rect.bottom },
      ];
      if (corners.some((point) => hitTest(e, point.x, point.y, tol))) return true;
      return polylineIntersectsRect(pts, rect.expand(tol), true);
    }
    return polylineIntersectsRect(pts, rect.expand(tol));
  }
  return true;
}

/** Lasso test: element is picked when any sample point falls inside the loop. */
export function insideLasso(e, lassoPts) {
  if (e.hidden) return false;
  const b = elementBounds(e);
  const samples = IS_INK.has(e.type) || e.points ? elementPoints(e) : [
    { x: b.left, y: b.top }, { x: b.right, y: b.top },
    { x: b.right, y: b.bottom }, { x: b.left, y: b.bottom }, { x: b.cx, y: b.cy },
  ];
  for (const p of samples) if (pointInPolygon(p.x, p.y, lassoPts)) return true;
  // Also catch big elements that fully enclose the lasso.
  if (samples.length > 2 && pointInPolygon(lassoPts[0].x, lassoPts[0].y, samples)) return true;
  return false;
}

/* ------------------------------------------------------------------ *
 * Transforms
 * ------------------------------------------------------------------ */
export function translateElement(e, dx, dy) {
  if (e.bounds != null) {
    const b = Rect.parse(e.bounds);
    e.bounds = new Rect(b.x + dx, b.y + dy, b.w, b.h).toString();
  }
  if (e.type === T.INK) {
    e.inks = e.inks.map((p) => ({ x: r4(p.x + dx), y: r4(p.y + dy), pr: p.pr }));
  } else if (e.points) {
    e.points = e.points.map((p) => {
      const s = typeof p === 'string' ? p : p.point;
      const [x, y] = s.split(',').map(Number);
      return { point: `${r4(x + dx)},${r4(y + dy)}` };
    });
  }
}

/**
 * Scale an element about `origin`.
 * `sx`/`sy` may be negative when a selection is flipped.
 */
/**
 * Is this highlighter a single straight band?
 *
 * The highlighter's "draw straight lines" mode marks its strokes with
 * `cap: 'round'`, and a `.note` written by Microsoft Whiteboard may hold a
 * two-point, or fully collinear, highlighter instead — both render as a straight
 * band with semicircular ends.  Such a band keeps its width when the selection
 * is scaled: stretching it changes how far it reaches, not how thick the pen
 * was when it was drawn.
 */
export function isStraightHighlight(e) {
  if (!e || e.type !== T.HIGHLIGHTER) return false;
  if (e.cap === 'round') return true;
  if (e.cap === 'butt') return false;
  const pts = elementPoints(e);
  if (pts.length < 2) return false;
  if (pts.length === 2) return true;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return false;
  const tol = Math.max(len * 0.004, 1e-3);
  return pts.every((p) => distToSegment(p.x, p.y, a.x, a.y, b.x, b.y) <= tol);
}

/** Should scaling this element also change its stroke width? */
export function strokeScalesWithElement(e, sx, sy) {
  if (!flipStrokeWidth(e, sx, sy)) return 1;
  return Math.sqrt(Math.abs(sx * sy)) || 1;
}

function flipStrokeWidth(e, sx, sy) {
  if (Math.abs(Math.sqrt(Math.abs(sx * sy)) - 1) <= 0.001) return false;
  if (e.width == null) return false;
  if (e.type === T.INK) return true;
  if (e.type === T.HIGHLIGHTER) return !isStraightHighlight(e);
  return false;
}

export function scaleElement(e, sx, sy, origin, { flipStroke = true } = {}) {
  const f = (x, y) => ({ x: origin.x + (x - origin.x) * sx, y: origin.y + (y - origin.y) * sy });
  if (e.bounds != null) {
    const b = Rect.parse(e.bounds);
    const p1 = f(b.left, b.top), p2 = f(b.right, b.bottom);
    const nr = Rect.fromLTRB(Math.min(p1.x, p2.x), Math.min(p1.y, p2.y), Math.max(p1.x, p2.x), Math.max(p1.y, p2.y));
    e.bounds = nr.toString();
  }
  if (e.type === T.INK) {
    e.inks = e.inks.map((p) => { const q = f(p.x, p.y); return { x: r4(q.x), y: r4(q.y), pr: p.pr }; });
  } else if (e.points) {
    e.points = e.points.map((p) => {
      const s = typeof p === 'string' ? p : p.point;
      const [x, y] = s.split(',').map(Number);
      const q = f(x, y);
      return { point: `${r4(q.x)},${r4(q.y)}` };
    });
  }
  if (flipStroke) {
    const s = strokeScalesWithElement(e, sx, sy);
    if (s !== 1) e.width = r4(e.width * s);
  }
}

export function rotateElement(e, rad, pivot) {
  const p = pivot || elementCenter(e);
  const rot = (x, y) => rotatePoint(x, y, p.x, p.y, rad);
  if (e.type === T.INK) {
    e.inks = e.inks.map((q) => { const r = rot(q.x, q.y); return { x: r4(r.x), y: r4(r.y), pr: q.pr }; });
  } else if (e.points) {
    e.points = e.points.map((q) => {
      const s = typeof q === 'string' ? q : q.point;
      const [x, y] = s.split(',').map(Number);
      const r = rot(x, y);
      return { point: `${r4(r.x)},${r4(r.y)}` };
    });
  }
  if (e.bounds != null) {
    if (IS_OBJECT.has(e.type)) {
      e.rotation = (e.rotation || 0) + rad;
    } else {
      const b = Rect.parse(e.bounds);
      const c = rectCornersOf(b).map((q) => rot(q.x, q.y));
      const nr = rectFromPoints(c);
      e.bounds = nr.toString();
    }
  }
}

function rectCornersOf(b) {
  return [{ x: b.left, y: b.top }, { x: b.right, y: b.top }, { x: b.right, y: b.bottom }, { x: b.left, y: b.bottom }];
}

/** Circle/ellipse from a drag rectangle. */
export function ellipsePointsFromRect(rect, segments = 0) {
  const b = rect.normalized();
  // Microsoft Whiteboard stores ellipses as a 4-point outline.
  const k = 0.5522847498;
  void k; void segments;
  return [
    { x: b.cx, y: b.top },
    { x: b.right, y: b.cy },
    { x: b.cx, y: b.bottom },
    { x: b.left, y: b.cy },
  ];
}

/** Vertices for the extra polygon shapes we support beyond the MSW core set. */
export function polygonPointsFor(type, rect) {
  const b = rect.normalized();
  const cx = b.cx, cy = b.cy, rx = b.w / 2, ry = b.h / 2;
  if (type === T.BLOCK_ARROW) {
    // Right-pointing block arrow, like Whiteboard's shape.
    const headW = Math.min(b.w * 0.38, b.w);
    const shaftH = b.h * 0.46;
    const y0 = cy - shaftH / 2, y1 = cy + shaftH / 2;
    return [
      { x: b.left, y: y0 }, { x: b.right - headW, y: y0 },
      { x: b.right - headW, y: b.top }, { x: b.right, y: cy },
      { x: b.right - headW, y: b.bottom }, { x: b.right - headW, y: y1 },
      { x: b.left, y: y1 },
    ];
  }
  const N = { [T.TRIANGLE]: 3, [T.DIAMOND]: 4, [T.PENTAGON]: 5, [T.HEXAGON]: 6, [T.STAR]: 5 }[type] || 4;
  if (type === T.PARALLELOGRAM) {
    const k = b.w * 0.22;
    return [
      { x: b.left + k, y: b.top }, { x: b.right, y: b.top },
      { x: b.right - k, y: b.bottom }, { x: b.left, y: b.bottom },
    ];
  }
  if (type === T.RECT && rect.rounded) return null;
  const pts = [];
  for (let i = 0; i < N; i++) {
    let ang = -Math.PI / 2 + (i * 2 * Math.PI) / N;
    if (type === T.DIAMOND) ang = -Math.PI / 2 + (i * Math.PI) / 2;
    pts.push({ x: cx + rx * Math.cos(ang), y: cy + ry * Math.sin(ang) });
    if (type === T.STAR) {
      const a2 = ang + Math.PI / N;
      pts.push({ x: cx + rx * 0.42 * Math.cos(a2), y: cy + ry * 0.42 * Math.sin(a2) });
    }
  }
  return pts;
}

/**
 * Points of a preset curve shape, fitted into `rect`.
 *
 * Returns an *array of point arrays*: most curves are a single open path, but a
 * hyperbola is two disjoint branches, which the `.note` format can only express
 * as two elements, one polyline each, — the drawing tool adds them as a group.
 *
 * @param {'parabola'|'hyperbola'|'sine'|'cubic'} curve
 * @param {Rect} rect
 * @param {number} samples points per branch
 */
export function curvePointsFor(curve, rect, samples = 96) {
  const b = rect.normalized();
  const cx = b.cx, cy = b.cy, rx = Math.max(1e-6, b.w / 2), ry = Math.max(1e-6, b.h / 2);
  const N = Math.max(8, samples);
  const at = (u, v) => ({ x: cx + u * rx, y: cy - v * ry });   // u/v in [-1, 1]
  const path = (f, from = -1, to = 1) => {
    const pts = [];
    for (let i = 0; i < N; i++) {
      const u = from + ((to - from) * i) / (N - 1);
      pts.push(at(u, f(u)));
    }
    return pts;
  };
  if (curve === 'parabola') {
    // y = x²: vertex on the bottom edge, arms up to the top corners, so the
    // curve uses the whole dragged box.
    return [path((u) => 2 * u * u - 1)];
  }
  if (curve === 'cubic') {
    // y = x³, the classic S curve.
    return [path((u) => u * u * u * 0.85)];
  }
  if (curve === 'sine') {
    // two full periods across the box
    return [path((u) => Math.sin(u * Math.PI * 2) * 0.8)];
  }
  if (curve === 'hyperbola') {
    // x²/a² − y²/b² = 1 → x = ±a·cosh(t), y = b·sinh(t).  Scaling by the
    // branch ends keeps both of them inside the dragged box: each one runs from
    // the top/bottom edges towards the middle, never crossing the centre.
    const T = Math.asinh(1 / 0.55);
    const coshT = Math.cosh(T);
    const sinhT = Math.sinh(T);
    const branch = (sign) => {
      const pts = [];
      for (let i = 0; i < N; i++) {
        const t = -T + (2 * T * i) / (N - 1);
        pts.push(at((sign * Math.cosh(t)) / coshT, (Math.sinh(t) * 0.95) / sinhT));
      }
      return pts;
    };
    return [branch(-1), branch(1)];
  }
  return [path((u) => u * u - 0.5)];
}

export function shapeToRect(e) {
  if (e.bounds != null) return Rect.parse(e.bounds);
  return rectFromPoints(elementPoints(e));
}

/** Text metrics helper shared by the renderer and the caret logic. */
export function fontString(size, { bold, italic, fontFamily } = {}) {
  return `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${size}px ${fontFamilyCss(fontFamily)}`;
}

export function measureText(text, size, opts = {}) {
  const c = measureText._c || (measureText._c = document.createElement('canvas').getContext('2d'));
  c.font = fontString(size, opts);
  return c.measureText(text).width;
}

export const LINE_HEIGHT = 1.35;

/** Word-wrap `text` to `maxWidth`; returns an array of lines. */
export function wrapText(text, size, maxWidth, opts = {}) {
  const c = measureText._c || (measureText._c = document.createElement('canvas').getContext('2d'));
  c.font = fontString(size, opts);
  const out = [];
  for (const para of String(text).split('\n')) {
    if (para === '') { out.push(''); continue; }
    let line = '';
    for (const ch of para) {
      const test = line + ch;
      if (c.measureText(test).width > maxWidth && line !== '') { out.push(line); line = ch; }
      else line = test;
    }
    out.push(line);
  }
  return out;
}

export { distToSegment, distToPolyline };
