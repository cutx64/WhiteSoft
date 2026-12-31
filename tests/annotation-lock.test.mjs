/**
 * Browser regression: CHROME_EXECUTABLE=/path/to/chrome node --test tests/annotation-lock.test.mjs
 * Run npm ci first. Set CHROME_NO_SANDBOX=1 only in a sandboxed test environment.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close(err => err ? reject(err) : resolve()));
  return port;
}

test('annotation history respects document lock and marks successful changes dirty', { timeout: 60000 }, async (t) => {
  assert.ok(process.env.CHROME_EXECUTABLE, 'Set CHROME_EXECUTABLE to your Chrome/Chromium executable');
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['server.mjs', '--port', String(port)], {
    cwd: new URL('..', import.meta.url), stdio: 'ignore',
  });
  t.after(() => server.kill());
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(url + '/api/health')).ok) break; } catch {}
    if (i === 49) assert.fail('WhiteSoft server did not start');
    await delay(100);
  }

  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_EXECUTABLE,
    headless: true,
    args: process.env.CHROME_NO_SANDBOX === '1' ? ['--no-sandbox'] : [],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(url);
  await page.waitForFunction(() => window.app?.annotLayer);
  await page.evaluate(async () => {
    const { makeAnnot } = await import('/js/elements.js');
    const { Rect } = await import('/js/geometry.js');
    const ed = app.editor;
    const note = makeAnnot({
      bounds: new Rect(ed.camera.x + 180 / ed.camera.zoom, ed.camera.y + 100 / ed.camera.zoom, 500, 38),
    });
    ed.addElement(note, { select: true });
    ed.setTool('select');
    ed.toggleAnnotation(note);
    app.ui.closeFlyout();
  });
  const canvas = await page.waitForSelector('.wb-annot-canvas');
  const bounds = await canvas.boundingBox();
  const button = (title) => page.click(`.wb-annot-tool[title="${title}"]`);
  const state = () => page.evaluate(() => {
    const rec = [...app.annotLayer.panels.values()][0];
    return {
      count: rec.ed.page.elements.length,
      historyIndex: rec.ed.history.index,
      childLocked: rec.ed.locked,
      parentLocked: app.editor.locked,
      childTool: rec.ed.tool,
      revision: app.workspace.active.revision,
      outerIndex: app.editor.history.index,
      dirty: app.modified,
    };
  });
  const clean = () => page.evaluate(() => app.markSaved());
  const toggleLock = () => page.click('.wb-tab-lock');
  const shortcut = async (key, shift = false) => {
    await page.keyboard.down('Control');
    if (shift) await page.keyboard.down('Shift');
    await page.keyboard.press(key);
    if (shift) await page.keyboard.up('Shift');
    await page.keyboard.up('Control');
  };

  await button('笔');
  await page.mouse.move(bounds.x + 35, bounds.y + 35);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 95, bounds.y + 85, { steps: 10 });
  await page.mouse.up();
  assert.equal((await state()).count, 1);

  // Simulate a saved document, so a normal lock click needs no file picker.
  await clean();
  await toggleLock();
  const lockedUndo = await state();
  assert.ok(lockedUndo.parentLocked && lockedUndo.childLocked);
  assert.equal(lockedUndo.childTool, 'select');
  await button('撤销');
  assert.deepEqual(await state(), lockedUndo, 'locked toolbar undo is a no-op');
  await shortcut('z');
  assert.deepEqual(await state(), lockedUndo, 'locked keyboard undo is a no-op');

  await toggleLock();
  await button('撤销');
  let current = await state();
  assert.equal(current.count, 0);
  assert.equal(current.historyIndex, -1);
  assert.equal(current.revision, lockedUndo.revision + 1, 'undo marks one revision');
  assert.equal(current.dirty, true);
  assert.equal(current.outerIndex, lockedUndo.outerIndex);

  await clean();
  const emptyUndo = await state();
  await button('撤销');
  assert.deepEqual(await state(), emptyUndo, 'empty history undo does not dirty the document');
  await toggleLock();
  const lockedRedo = await state();
  assert.ok(lockedRedo.parentLocked && lockedRedo.childLocked);
  await button('重做');
  assert.deepEqual(await state(), lockedRedo, 'locked toolbar redo is a no-op');
  await shortcut('y');
  assert.deepEqual(await state(), lockedRedo, 'locked Ctrl+Y is a no-op');
  await shortcut('z', true);
  assert.deepEqual(await state(), lockedRedo, 'locked Ctrl+Shift+Z is a no-op');

  await toggleLock();
  await button('重做');
  current = await state();
  assert.equal(current.count, 1);
  assert.equal(current.dirty, true);
  assert.equal(current.revision, lockedRedo.revision + 1, 'redo marks one revision');
  await clean();
  await shortcut('z');
  current = await state();
  assert.equal(current.count, 0);
  assert.equal(current.dirty, true);
  await clean();
  await shortcut('z', true);
  current = await state();
  assert.equal(current.count, 1);
  assert.equal(current.dirty, true);
  assert.equal(current.outerIndex, lockedUndo.outerIndex);
  await clean();
  await shortcut('z');
  assert.equal((await state()).count, 0);
  await clean();
  await shortcut('y');
  current = await state();
  assert.equal(current.count, 1);
  assert.equal(current.dirty, true);
});
