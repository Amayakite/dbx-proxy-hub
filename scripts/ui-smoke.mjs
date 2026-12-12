// Exercises the real DBX dev host and Go sidecar with an empty temporary vault.
// These example routes never dial any upstream server.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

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
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 920 }, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));

  page.setDefaultTimeout(8000);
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
  await click('[data-tab=routes]');
  assert.equal(await el('.panel').count(), 0, 'expected an isolated vault');
  const engine = !(await el('#warning').isVisible());
  await cmd('import');
  await fill(
    'text',
    'socks5://edge.example.org:1080#Gateway\nhy2://ui-fixture-secret@quic.example.org:443?alpn=h3#Studio%20QUIC\nunknown://bad',
  );
  await save();
  assert.equal(await el('#nodeList .row').count(), 2);
  await el('#search').fill('quic');
  assert.equal(await el('#nodeList .row').count(), 1);
  await click('#nodeList [data-cmd=node]');
  assert.equal(await el('[name=secret]').inputValue(), '');
  assert.equal(await el('[name=alpn]').inputValue(), 'h3');
  await fill('name', 'Studio');
  await save();
  await cmd('node');
  await fill('name', 'Office');
  await fill('host', 'office.example.org');
  await fill('port', '8080');
  await el('[name=kind]').selectOption('http');
  await save();
  assert.equal(await el('#nodeList .row').count(), 3);
  await el('#nodeList .row').nth(1).locator('[data-cmd=use]').click();
  await fill('name', '产品分析');
  await fill('targets', 'reports.example.org:3306\narchive.example.org:3306');
  await save();
  await cmd('route');
  await fill('name', '订单服务');
  await fill('targets', 'orders.example.org:5432');
  await cmd('plus');
  await el('[name=hop]').last().selectOption({ index: 2 });
  await el('[data-cmd=up]').last().click();
  await save();
  assert.equal(await el('.panel').count(), 2);
  assert.deepEqual(await el('.panel').last().locator('.hop').allTextContents(), [
    'Office HTTP CONNECT',
    'Gateway SOCKS5',
  ]);
  await cmd('setup');
  assert.match(await el('#fields').innerText(), /17801/);
  await click('#back');
  if (engine) {
    await cmd('toggle');
    await save();
    await cmd('toggle');
    await el('.panel .badge.good').nth(1).waitFor();
  }
  await click('#lang');
  assert.match(await el('h2').first().innerText(), /Project routes/);
  await click('#lang');
  if (process.env.HUB_SCREENSHOT) {
    await el('#toast').waitFor({ state: 'hidden' });
    await el('main').screenshot({ path: process.env.HUB_SCREENSHOT });
  }
  await click('[data-tab=nodes]');
  await cmd('deleteNode');
  await click('#save');
  await el('#err:not(:empty)').waitFor();
  await click('#back');
  await click('[data-tab=feeds]');
  await cmd('feed');
  await fill('name', 'Private endpoint test');
  await fill('url', 'https://127.0.0.1/ui-fixture-url');
  await click('#save');
  await el('#err:not(:empty)').waitFor();
  await click('#back');
  await click('[data-tab=routes]');
  for (let i = 0; i < 2; i++) {
    await cmd('deleteRoute');
    await save();
  }
  await click('[data-tab=nodes]');
  for (let i = 0; i < 3; i++) {
    await cmd('deleteNode');
    await save();
  }
  assert.equal(await el('#nodeList .row').count(), 0);
  assert.deepEqual(errors, []);
  assert.ok(
    !trace.includes('ui-fixture-secret') && !trace.includes('ui-fixture-url'),
    'unredacted dev host diagnostics',
  );
  console.log('Workbench integration passed. Engine detected:', engine);
} finally {
  if (browser) await browser.close();
  if (host.exitCode === null) {
    if (process.platform === 'win32') {
      const kill = spawn('taskkill', ['/pid', String(host.pid), '/T', '/F'], { stdio: 'ignore' });
      await once(kill, 'exit');
    } else {
      process.kill(-host.pid, 'SIGTERM');
      await Promise.race([once(host, 'exit'), delay(3000)]);
    }
  }
  rmSync(dir, { recursive: true, force: true });
}
