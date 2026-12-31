/**
 * Document model + `.note`, Microsoft Whiteboard local, input/output.
 *
 * On-disk layout of a .note archive, a plain ZIP:
 *   manifest.json                       document metadata + page order
 *   Pages/page<N>.json                  one file per whiteboard page
 *   Resources/Images/<guid>.<ext>       every pasted / inserted bitmap
 *   Resources/Document/<name>.pdf       the imported PDF, if any
 */
import { uuid } from './util.js';
import { ZipReader } from './zipread.js';
import { ZipWriter } from './zipwrite.js';

export const NOTE_VERSION = '1.0.0';
export const DEFAULT_SCREEN_W = 2880;
export const DEFAULT_SCREEN_H = 1920;
export const DEFAULT_SCREEN_SCALE = 2;

/** Canonical logical viewport width Microsoft Whiteboard lays PDF pages out in. */
export const LAYOUT_WIDTH = DEFAULT_SCREEN_W / DEFAULT_SCREEN_SCALE; // 1440

export function createPage(overrides = {}) {
  return { elements: [], scale: 1, pdfPages: [], ...overrides };
}

export function createDocument(overrides = {}) {
  return {
    id: uuid(),
    version: NOTE_VERSION,
    screenWidthPixels: DEFAULT_SCREEN_W,
    screenHeightPixels: DEFAULT_SCREEN_H,
    screenScale: DEFAULT_SCREEN_SCALE,
    pages: [createPage()],
    currentPage: 0,
    backgroundColor: '#FFFFFFFF',
    createTime: nowStamp(),
    document: null,
    name: '未命名白板',
    ...overrides,
  };
}

export function nowStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* ------------------------------------------------------------------ *
 * manifest <-> in-memory document
 * ------------------------------------------------------------------ */
export function manifestFromDocument(doc, name = doc.name) {
  const manifest = {
    ...doc._manifest,
    id: doc.id,
    version: doc.version || NOTE_VERSION,
    screenWidthPixels: doc.screenWidthPixels,
    screenHeightPixels: doc.screenHeightPixels,
    screenScale: doc.screenScale,
    pages: doc.pages.map((_, i) => ({ fileName: `page${i + 1}.json` })),
    currentPage: doc.currentPage + 1,
    backgroundColor: doc.backgroundColor || '#FFFFFFFF',
    createTime: doc.createTime || nowStamp(),
  };
  if (doc._customName && name) manifest.whiteSoftTitle = name;
  else delete manifest.whiteSoftTitle;
  if (doc.document) manifest.document = { ...doc.document };
  else delete manifest.document;
  return manifest;
}

export function documentFromManifest(manifest, pages) {
  const currentPage = Number(manifest.currentPage);
  return createDocument({
    _manifest: manifest,
    id: manifest.id || uuid(),
    version: manifest.version || NOTE_VERSION,
    screenWidthPixels: manifest.screenWidthPixels || DEFAULT_SCREEN_W,
    screenHeightPixels: manifest.screenHeightPixels || DEFAULT_SCREEN_H,
    screenScale: manifest.screenScale || DEFAULT_SCREEN_SCALE,
    pages: pages.length ? pages : [createPage()],
    currentPage: Number.isSafeInteger(currentPage) ? Math.max(0, Math.min(currentPage - 1, pages.length - 1)) : 0,
    backgroundColor: manifest.backgroundColor || '#FFFFFFFF',
    createTime: manifest.createTime || nowStamp(),
    document: manifest.document && typeof manifest.document === 'object' ? { ...manifest.document } : null,
  });
}

/** Every resource entry name an archive must keep in order to stay intact. */
export function referencedResources(doc) {
  const out = new Set();
  const visit = (page) => {
    for (const e of page.elements) {
      if (e.fileName) out.add('Resources/Images/' + e.fileName);
      for (const inner of e.board?.pages || []) visit(inner);
    }
  };
  for (const page of doc.pages) visit(page);
  if (doc.document?.fileName) out.add('Resources/Document/' + doc.document.fileName);
  return [...out];
}

/* ------------------------------------------------------------------ *
 * Compaction, dropping resources nothing refers to
 * ------------------------------------------------------------------ */
/** Directories a compaction may delete from; nothing else is ever touched. */
export const COMPACTABLE_DIRS = ['Resources/Images/', 'Resources/Document/'];

/**
 * Collect every resource the board mentions.
 *
 * Resources are stored by *bare* file name, given by `element.fileName` and
 * `manifest.document.fileName`, and only the archive knows which directory
 * each one lives in, so bare names are matched against the archive's entries.
 * Strings that already carry a `Resources/…` path count as-is.  Anything the
 * walk cannot make sense of is simply kept — collecting liberally can only
 * make a compaction delete less.
 */
function collectReferences(value, refs) {
  if (typeof value === 'string') {
    if (value.startsWith('Resources/') && !value.includes('..')) refs.paths.add(value);
    else if (value) refs.names.add(value);
    return;
  }
  if (Array.isArray(value)) { for (const v of value) collectReferences(v, refs); return; }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectReferences(v, refs);
  }
}

/** Which of `entryNames` are still in use, by full path or by bare name. */
export function referencedEntries(entryNames, refs) {
  const out = new Set();
  for (const name of entryNames) {
    if (refs.paths.has(name)) { out.add(name); continue; }
    const slash = name.lastIndexOf('/');
    if (refs.names.has(slash >= 0 ? name.slice(slash + 1) : name)) out.add(name);
  }
  return out;
}

/**
 * Which entries of an archive can be dropped, judged from the in-memory board.
 *
 * @param {object} doc
 * @param {string[]} entryNames entries of the archive being checked
 * @param {(name: string) => number} sizeOf compressed size of one entry
 * @param {(name: string) => object} entryOf archive entry record, method and usize
 * @returns {{removable: {name: string, bytes: number}[], bytes: number,
 *   total: number, stored: {count: number, bytes: number}}}
 */
export function planLocalCompaction(doc, entryNames, sizeOf = () => 0, entryOf = null) {
  const refs = { names: new Set(), paths: new Set() };
  collectReferences(manifestFromDocument(doc), refs);
  for (const p of doc.pages) collectReferences(serializePage(p), refs);
  const referenced = referencedEntries(entryNames, refs);
  const removable = [];
  const stored = { count: 0, bytes: 0 };
  let bytes = 0;
  let total = 0;
  for (const name of entryNames) {
    const e = entryOf ? entryOf(name) : null;
    const size = sizeOf(name) || 0;
    const isResource = COMPACTABLE_DIRS.some((d) => name.startsWith(d));
    // An unreferenced resource goes, however it happens to be stored.
    if (isResource) {
      total++;
      if (!referenced.has(name)) {
        removable.push({ name, bytes: size });
        bytes += size;
        continue;
      }
    }
    // Entries written without compression can be deflated again: worth
    // reporting, because it explains a file that is fat for another reason.
    if (e && e.method === 0 && e.usize > 128) {
      stored.count++;
      stored.bytes += size;
    }
  }
  return { removable, bytes, total, stored };
}

/**
 * Open a `.note` that lives on the user's own disk.
 *
 * Nothing is copied anywhere: the archive is read in the browser by
 * zipread.js, pages are parsed here, and the images stay where they are — the
 * document keeps the reader so the renderer can pull an entry only when it
 * draws it.  Saving writes back into this very file through its handle, or
 * asks for a new location when the browser cannot hand one out.
 */
export async function openLocalNote(file, { onProgress } = {}) {
  const zip = await ZipReader.open(file);
  onProgress?.('读取清单…');
  const manifest = (await zip.json('manifest.json')) || {};
  if (typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('白板清单格式无效');
  const order = Array.isArray(manifest.pages)
    ? manifest.pages.map((p) => p?.fileName).filter((name) => typeof name === 'string' && name) : [];
  const names = order.length
    ? order.map((n) => (n.startsWith('Pages/') ? n : 'Pages/' + n))
    : zip.list().filter((n) => /^Pages\/.*\.json$/.test(n)).sort(naturalPageOrder);
  const pages = [];
  for (let i = 0; i < names.length; i++) {
    const raw = await zip.json(names[i]);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`无法读取画纸 ${names[i]}`);
    pages.push(normalizePage(raw));
    if (i % 8 === 0 || i === names.length - 1) onProgress?.(`读取页面… ${i + 1}/${names.length}`);
  }
  const doc = documentFromManifest(manifest, pages);
  doc._customName = typeof manifest.whiteSoftTitle === 'string' && !!manifest.whiteSoftTitle.trim();
  doc.name = doc._customName ? manifest.whiteSoftTitle : file.name.replace(/\.(note|whiteboard)$/i, '');
  doc._archivePageNames = new Set(names);
  doc.entryCount = zip.list().length;
  doc.archiveBytes = file.size;
  doc.localArchive = zip;
  doc.localFile = { name: file.name, size: file.size, lastModified: file.lastModified || 0 };
  return doc;
}

function naturalPageOrder(a, b) {
  const na = Number((a.match(/(\d+)/) || [])[1] || 0);
  const nb = Number((b.match(/(\d+)/) || [])[1] || 0);
  return na - nb;
}

function normalizePage(p) {
  return {
    ...p,
    elements: stripPrivate(Array.isArray(p.elements) ? p.elements.filter((e) => e && typeof e === 'object' && !Array.isArray(e)) : []),
    scale: Number.isFinite(p.scale) && p.scale > 0 ? p.scale : 1,
    pdfPages: Array.isArray(p.pdfPages) ? p.pdfPages.filter((frame) => frame && typeof frame.bounds === 'string') : [],
  };
}

/**
 * Keys that exist only while the board is open.
 *
 * An earlier build cached each element's bounding box on the element itself, so
 * a board saved by it carries a rectangle and its signature beside the real
 * fields.  Reading that rectangle back as a plain object is what used to make
 * the file refuse to open, so the keys are dropped when a page is read and when
 * it is written.  A board saved by the older build is cleaned the next time it
 * is saved.
 */
const PRIVATE_ELEMENT_KEYS = ['_lbRect', '_lbSig', '_rotated', '_id'];

/** Remove run-time keys from a list of elements, in place. */
export function stripPrivate(elements) {
  if (!Array.isArray(elements)) return elements;
  for (const el of elements) {
    if (!el || typeof el !== 'object') continue;
    for (const k of PRIVATE_ELEMENT_KEYS) if (k in el) delete el[k];
    for (const page of el.board?.pages || []) stripPrivate(page.elements);
  }
  return elements;
}

/** A page exactly as it belongs on disk, run-time keys removed. */
export function pageForDisk(p) {
  const out = Object.fromEntries(Object.entries(p).filter(([key]) => !key.startsWith('_') && key !== 'blankBackdrop'));
  out.elements ||= [];
  return out;
}

/** Persist the document as a .note archive. */
export function serializePage(p) {
  const out = pageForDisk(p);
  if (p.pdfPages?.length) out.pdfPages = p.pdfPages.map(({ bitmap, ...frame }) => frame);
  else delete out.pdfPages;
  return out;
}

/**
 * Capture page and manifest bytes before the first asynchronous write.
 *
 * A board opened from disk is saved *in place* through its
 * `FileSystemFileHandle`, so Ctrl+S overwrites the file the user picked
 * instead of asking for a new name.  The archive is streamed entry by entry —
 * pages and the manifest are recompressed, and the original resources are
 * written as compressed slices of the source file.
 */
const noteEncoder = new TextEncoder();
const encodeNoteJson = (value) => noteEncoder.encode(JSON.stringify(value,
  (key, field) => PRIVATE_ELEMENT_KEYS.includes(key) ? undefined : field));

function snapshotNote(doc, name) {
  const entries = new Map([['manifest.json', encodeNoteJson(manifestFromDocument(doc, name))]]);
  doc.pages.forEach((page, index) => {
    entries.set(`Pages/page${index + 1}.json`, encodeNoteJson(serializePage(page)));
  });
  return {
    entries, reader: doc.localArchive, archivePageNames: doc._archivePageNames,
    pdfName: doc.document?.fileName && `Resources/Document/${doc.document.fileName}`, pdfBytes: doc._pdfBytes,
  };
}

async function writeArchive(zip, snapshot, { newFiles = {}, extraFiles = {}, drop, recompress = false } = {}) {
  const { entries, reader, archivePageNames, pdfName, pdfBytes } = snapshot;
  for (const [name, bytes] of entries) await zip.add(name, bytes);
  const added = new Set();
  for (const [name, bytes] of Object.entries(extraFiles)) {
    await zip.add(name, bytes);
    added.add(name);
  }
  if (pdfName && pdfBytes && !reader?.has(pdfName) && !drop?.has(pdfName)) {
    await zip.add(pdfName, pdfBytes);
    added.add(pdfName);
  }
  for (const [name, bytes] of Object.entries(newFiles)) {
    if (!bytes || entries.has(name) || added.has(name) || drop?.has(name) || reader?.has(name)) continue;
    await zip.add(name, bytes, { compress: !/^Resources\/Images\/.*\.(?:png|jpe?g|gif|webp|avif)$/i.test(name) });
    added.add(name);
  }
  if (reader) {
    for (const name of reader.list()) {
      if (entries.has(name) || added.has(name) || drop?.has(name) || archivePageNames?.has(name)) continue;
      const entry = reader.entry(name);
      if (recompress && entry.method === 0 && entry.usize > 128) {
        await zip.add(name, await reader.read(name));
      } else {
        const raw = await reader.raw(name, { asBlob: true });
        await zip.addRaw(name, { ...entry, data: raw.data });
      }
    }
  }
  return zip.finish();
}

export async function writeNoteToHandle(doc, handle, options = {}) {
  const snapshot = snapshotNote(doc, options.name);
  const zip = new ZipWriter(await handle.createWritable());
  try {
    const bytes = await writeArchive(zip, snapshot, options);
    doc.archiveBytes = bytes;
    doc._archivePageNames = new Set([...snapshot.entries.keys()].slice(1));
    return { bytes, target: handle.name || '本地文件' };
  } catch (err) {
    await zip.abort();
    throw err;
  }
}

/**
 * Build the whole `.note` archive in memory and return it as a Blob.
 *
 * Only used by 另存为 on browsers without writable file system access, that
 * is Firefox and Safari.  Everywhere else the archive is streamed straight
 * into the file, so a 300 MB board never has to fit in memory.
 */
export async function noteBlob(doc, options = {}) {
  const snapshot = snapshotNote(doc, options.name);
  const chunks = [];
  const sink = {
    write: async (bytes) => { chunks.push(bytes); },
    close: async () => {},
    abort: async () => {},
  };
  const zip = new ZipWriter(sink);
  try {
    await writeArchive(zip, snapshot, options);
    return new Blob(chunks, { type: 'application/x-note' });
  } catch (err) {
    await zip.abort();
    throw err;
  }
}

/* ------------------------------------------------------------------ *
 * PDF import
 * ------------------------------------------------------------------ */
/**
 * Lay a PDF page out the way Microsoft Whiteboard does: one whiteboard page
 * per PDF page, horizontally centred.
 *
 * The page body is one viewport width wide, so at 100 % zoom it exactly fills
 * the window.  `scale` — the value Microsoft Whiteboard stores per page — is
 * the dimensionless layout factor `pageWidth / LAYOUT_WIDTH`, 1440 in the
 * original app, which is what makes the sample files come out at
 * `1152 / 1440 = 0.8` and `1436.74 / 1440 = 0.9977`.
 */
export function pdfPageBounds(pdfW, pdfH, { viewportWidth = LAYOUT_WIDTH, y = 0 } = {}) {
  const width = viewportWidth;
  const height = width * (pdfH / pdfW);
  const x = (viewportWidth - width) / 2;
  return { x, y, w: width, h: height, str: `${r4(x)},${r4(y)},${r4(width)},${r4(height)}` };
}

/** Microsoft Whiteboard's per-page `scale` field for a page of this width. */
export function layoutScale(viewportWidth = LAYOUT_WIDTH) {
  return r4(viewportWidth / LAYOUT_WIDTH);
}

const r4 = (v) => Number(Number(v).toFixed(4));

/**
 * @param {import('./pdfmanager.js').PdfManager} pdf
 */
export async function importPdfAsPages(pdf, { viewportWidth = LAYOUT_WIDTH, name = null, onProgress } = {}) {
  const count = pdf.pageCount;
  const scale = layoutScale(viewportWidth);
  const pages = [];
  for (let n = 1; n <= count; n++) {
    const size = await pdf.getPageSize(n);
    const b = pdfPageBounds(size.width, size.height, { viewportWidth, y: 0 });
    pages.push(createPage({
      elements: [],
      scale,
      pdfPages: [{ pageNumber: n, bounds: b.str }],
    }));
    if (n % 25 === 0) onProgress?.(`准备页面 ${n}/${count}`);
  }
  return createDocument({
    pages,
    currentPage: 0,
    document: name ? { fileName: name } : null,
    name: name ? name.replace(/\.pdf$/i, '') : '未命名白板',
    scale,
  });
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */
export function clonePages(pages) {
  return pages.map((p) => normalizePage(JSON.parse(JSON.stringify(p))));
}

export function pageLabel(doc, index) {
  const p = doc.pages[index];
  if (p && p.pdfPages && p.pdfPages.length) return `第 ${p.pdfPages[0].pageNumber} 页`;
  return `画纸 ${index + 1}`;
}
