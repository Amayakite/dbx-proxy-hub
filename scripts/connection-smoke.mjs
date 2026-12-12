// No saved database or network credentials. The dev host lacks the sidebar tree,
// so feed its iframe the exact context built by DBX's own TypeScript module
// when DBX_SOURCE_DIR is supplied. The bridge, Go backend and sing-box are real.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const entry = manifest.contributions.find((c) => c.type === 'context-menu' && c.menu === 'connection');
assert.equal(entry.action.type, 'open-workbench');
assert.ok(manifest.contributions.some((c) => c.type === 'workbench' && c.id === entry.action.workbench));
const prepare = manifest.contributions.find((c) => c.type === 'command');
assert.deepEqual(prepare.action, entry.action);
const shortcuts = manifest.contributions.find((c) => c.type === 'menus');
for (const location of ['appToolbar', 'commandPalette']) {
  assert(shortcuts.items.some((p) => p.location === location && p.command === prepare.id));
}
assert.deepEqual(manifest.permissions, []);
const context = {
  name: '订单开发 <demo>',
  id: 'local-fixture-only',
  dbType: 'mysql',
  database: 'sandbox',
};
if (process.env.DBX_SOURCE_DIR) {
  const ctx = await import(
    pathToFileURL(path.resolve(process.env.DBX_SOURCE_DIR, 'apps/desktop/src/lib/plugins/pluginContext.ts'))
      .href
  );
  const invocation = ctx.buildPluginConnectionContextMenuInvocation(entry.id, {
    id: context.id,
    name: context.name,
    db_type: 'mysql',
    database: 'sandbox',
    host: 'hidden.example.test',
    port: 3306,
  });
  let launched = false;
  await ctx.activatePluginContextMenuItem(manifest.id, entry, invocation, {
    findWorkbench: (id, wb) => id === manifest.id && wb === entry.action.workbench,
    openWorkbench: (id, wb, options) => {
      assert.equal(id, manifest.id);
      assert.equal(wb, entry.action.workbench);
      assert.deepEqual(options.context, context);
      assert.equal(options.connectionId, context.id);
      launched = true;
    },
    invokePlugin: () => assert.fail('no RPC for a menu action'),
    toast: (s) => assert.fail(s),
  });
  assert(launched);
  console.log('DBX context-menu adapter passed');
}
// The fixture accepts only a synthetic destination and answers with five
// greeting bytes. It cannot relay network traffic or query a database.
let greetings = 0;
const fixture = createServer((socket) => {
  socket.on('error', () => {});
  socket.setTimeout(4500, () => socket.destroy());
  let phase = 0,
    buf = Buffer.alloc(0);
  socket.on('data', (piece) => {
    buf = Buffer.concat([buf, piece]);
    if (phase === 0) {
      if (buf.length < 2 || buf.length < 2 + buf[1]) return;
      if (buf[0] !== 5 || !buf.subarray(2, 2 + buf[1]).includes(0)) {
        socket.destroy();
        return;
      }
      buf = buf.subarray(2 + buf[1]);
      socket.write(Buffer.from([5, 0]));
      phase = 1;
    }
    if (phase === 1 && buf.length >= 5 && buf.length >= 7 + buf[4]) {
      if (
        buf[0] !== 5 ||
        buf[1] !== 1 ||
        buf[3] !== 3 ||
        buf.subarray(5, 5 + buf[4]).toString() !== 'orders.example.test' ||
        buf.readUInt16BE(5 + buf[4]) !== 3306
      ) {
        socket.destroy();
        return;
      }
      greetings++;
      phase = 2;
      socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0, 74, 0, 0, 0, 10]));
    }
  });
});
fixture.listen(0, '127.0.0.1');
await once(fixture, 'listening');
const listener = createServer();
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const port = listener.address().port;
listener.close();
await once(listener, 'close');
const dir = mkdtempSync(path.join(tmpdir(), 'proxy-hub-ui-'));
const host = spawn(
  process.execPath,
  ['node_modules/@dbx-app/plugin-cli/bin/dbx-plugin.js', 'dev', '--port', String(port)],
  {
    env: { ...process.env, DBX_PLUGIN_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  },
);
let trace = '',
  browser;
for (const stream of [host.stdout, host.stderr]) stream.on('data', (buf) => (trace += String(buf)));
try {
  const start = Date.now();
  while (!trace.includes('Plugin dev host:')) {
    if (host.exitCode !== null || Date.now() - start > 90000)
      throw new Error('DBX dev host failed to start. ' + trace.slice(-500));
    await delay(200);
  }
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chrome',
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1320, height: 920 },
    locale: 'zh-CN',
  });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  page.setDefaultTimeout(8000);

  await page.route('**/api/frame-document', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (typeof json.value?.html === 'string') json.value.context = context;
    else errors.push('dev host frame format changed');
    await route.fulfill({ response, json });
  });
  await page.goto('http://127.0.0.1:' + port);
  await page
    .getByText(/^(代理管理|Proxy Hub)$/)
    .last()
    .click();
  const f = page.frameLocator('iframe').first();
  const el = (selector) => f.locator(selector);
  const click = (selector) => el(selector).first().click();
  const cmd = (key) => click('[data-cmd="' + key + '"]');
  const fill = (key, value) => el('[name="' + key + '"]').fill(value);
  const save = async () => {
    await click('#save');
    await el('#modal:not([open]), #err:not(:empty)').first().waitFor({ state: 'attached' });
    assert.equal(await el('#err').textContent(), '');
  };
  await el('#tabs button').first().waitFor();
  if ((await el('#lang').textContent()) !== 'EN') await click('#lang');

  await el('#link-target').waitFor();
  assert.equal(await el('#link h2').innerText(), '订单开发 <demo> · MySQL');
  assert.equal(await el('#link demo').count(), 0);
  assert.equal(await el('#link-target').inputValue(), '');
  assert(!(await el('#warning').isVisible()), 'test needs sing-box in PATH');
  const routeTarget = 'orders.example.test:3306';
  await el('#link-target').fill(routeTarget);
  await cmd('link-new');
  await el('#link-name').fill('办公内网');
  await cmd('link-node');
  await fill('name', '测试代理');
  await fill('host', '127.0.0.1');
  await fill('port', String(fixture.address().port));
  await save();
  assert.equal(await el('[data-step]').count(), 1);
  assert.equal(await el('#link-name').inputValue(), '办公内网');
  assert.equal(await el('#link-target').inputValue(), routeTarget);
  const themeProbe = async () =>
    el('[data-cmd=link-save]').evaluate((b) => {
      const root = document.documentElement,
        css = getComputedStyle(root),
        matches = (node, key, name) => {
          const e = document.createElement('span');
          e.style[key] = 'var(' + name + ')';
          document.body.append(e);
          const actual = getComputedStyle(node)[key];
          const expected = getComputedStyle(e)[key];
          if (actual !== expected) throw Error(name + ' ' + actual + ' != ' + expected);
          const ok = actual === expected;
          e.remove();
          return ok;
        };
      return {
        tone: root.dataset.dbxTheme,
        primary: css.getPropertyValue('--color-primary'),
        cssWorks:
          matches(b, 'backgroundColor', '--color-primary') &&
          matches(b, 'color', '--color-primary-foreground') &&
          matches(document.body, 'backgroundColor', '--color-background') &&
          matches(b, 'borderTopLeftRadius', '--radius-md') &&
          matches(document.body, 'fontFamily', '--font-sans'),
      };
    });
  const a = await themeProbe();
  assert(a.cssWorks);
  const switchTheme = () =>
    page
      .getByRole('button', {
        name: /深色主题|浅色主题|dark theme|light theme/i,
      })
      .click();
  await switchTheme();
  await el('html[data-dbx-theme="' + (a.tone === 'light' ? 'dark' : 'light') + '"]').waitFor({
    state: 'attached',
  });
  const b = await themeProbe();
  assert(b.cssWorks);
  assert.notEqual(a.primary, b.primary);
  assert.equal(await el('#link-target').inputValue(), routeTarget);
  assert.equal(await el('#link-name').inputValue(), '办公内网');
  assert.equal(await el('[data-step]').count(), 1);
  if (process.env.UX_SHOTS)
    await el('main').screenshot({
      path: path.resolve(process.env.UX_SHOTS, 'workbench-dark.png'),
    });
  await switchTheme();
  await el('html[data-dbx-theme="' + a.tone + '"]').waitFor({
    state: 'attached',
  });
  await cmd('link-save');
  await el('[data-cmd=link-test]').waitFor();
  assert(await el('#link [data-cmd=copy]').isVisible());
  await click('#guide');
  assert.match(await el('#fields').innerText(), /办公内网.*127\.0\.0\.1:17801/);
  await click('#cancel');
  await click('[data-tab=routes]');
  await cmd('toggle');
  await save();
  await click('[data-tab=connect]');
  assert.equal(await el('[data-cmd=link-test]').count(), 0);
  await cmd('link-enable');
  assert.equal(await el('#fields li').innerText(), routeTarget);
  await save();
  await el('[data-cmd=link-test]').waitFor();
  await cmd('link-remember');
  await el('[data-cmd=link-forget]').waitFor();
  assert.match(await el('#link-target option:checked').innerText(), /订单开发/);
  assert.equal(await el('#link demo').count(), 0);
  await cmd('link-test');
  await el('#link-result').filter({ hasText: 'MySQL' }).waitFor();
  assert.equal(greetings, 1);
  if (process.env.UX_SHOTS)
    await el('main').screenshot({
      path: path.resolve(process.env.UX_SHOTS, 'workbench-theme.png'),
    });
  await el('#link-target').selectOption('');
  await el('#link-manual').fill('archive.example.test:3306');
  const first = await el('#link-route option').nth(1).getAttribute('value');
  await el('#link-route').selectOption(first);
  assert.equal(await el('[data-cmd=link-test]').count(), 0);
  await cmd('link-fork');
  await cmd('link-back');
  await cmd('link-browse');
  assert.match(await el('#link-source option').last().innerText(), /orders\.example\.test:3306/);
  await el('#link-source').selectOption(first);
  assert.equal(await el('#link-manual').inputValue(), 'archive.example.test:3306');
  assert.equal(await el('[data-step]').count(), 1);
  await cmd('link-import');
  await fill('text', 'hy2://ui-fixture-secret@ingress.example.test:443#Demo');
  await save();
  assert.match(await el('[data-step] option:checked').last().innerText(), /Hysteria/);
  await el('[data-cmd=link-delete]').last().click();
  assert.equal(await el('#link-manual').inputValue(), 'archive.example.test:3306');
  await cmd('link-node');
  await fill('name', '临时中继');
  await fill('host', 'relay.example.test');
  await el('[name=kind]').selectOption('hysteria2');
  await fill('secret', 'ui-fixture-secret');
  await save();
  assert.equal(await el('[data-step]').count(), 2);
  await cmd('link-up');
  assert.match(await el('[data-step] option:checked').first().innerText(), /Hysteria/);
  await cmd('link-delete');
  await cmd('link-save');
  await el('#link-result').filter({ hasText: '已保存' }).waitFor();
  await click('[data-tab=routes]');
  assert.equal(await el('.panel').count(), 2);
  assert.deepEqual(await el('.panel select option').allTextContents(), [
    'orders.example.test:3306',
    'archive.example.test:3306',
  ]);
  assert.equal(greetings, 1);
  await click('[data-tab=connect]');
  await cmd('link-reset');
  assert.equal(await el('#link-target').inputValue(), '');
  await el('#link-target').selectOption(routeTarget);
  await el('[data-cmd=link-test]').waitFor();
  await el('[data-cmd=link-forget]').waitFor();
  await cmd('link-forget');
  await el('[data-cmd=link-remember]').waitFor();
  assert.equal(await el('#link-target option:checked').innerText(), routeTarget);
  await cmd('link-fork');
  await el('#link-name').fill('核对主题');
  await el('#link-name').evaluate((input) => {
    const r = input.ownerDocument.documentElement;
    for (const [key, value] of Object.entries({
      '--color-primary': 'rgb(23 23 23)',
      '--color-primary-foreground': 'rgb(250 250 250)',
      '--color-background': 'rgb(255 255 255)',
      '--font-sans': 'Arial, sans-serif',
      '--radius-md': '0px',
    }))
      r.style.setProperty(key, value);
  });
  const custom = await themeProbe();
  assert(custom.cssWorks);
  assert.equal(await el('#link-name').inputValue(), '核对主题');
  assert.equal(await el('#link-target').inputValue(), routeTarget);
  await cmd('link-back');
  await el('#link-target').selectOption('');
  await el('#link-manual').fill('missingport.example.test');
  await cmd('link-new');
  await cmd('link-save');
  assert.match(await el('#link-result').innerText(), /主机和端口/);
  await cmd('link-back');
  await click('[data-tab=routes]');
  assert.equal(await el('.panel').count(), 2);
  assert.deepEqual(errors, []);
  assert(!trace.includes('ui-fixture-secret'));
  console.log(
    'PASS: right-click context, scope isolation, draft, theme tokens, live theme change, SOCKS5 greeting, clone by target, reorder, custom palette, reset, invalid input',
  );
} finally {
  fixture.close();
  if (browser) await browser.close();
  if (host.exitCode === null) {
    if (process.platform === 'win32') {
      const kill = spawn('taskkill', ['/pid', String(host.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
      await once(kill, 'exit');
    } else {
      process.kill(-host.pid, 'SIGTERM');
      await Promise.race([once(host, 'exit'), delay(3000)]);
    }
  }
  rmSync(dir, { recursive: true, force: true });
}
