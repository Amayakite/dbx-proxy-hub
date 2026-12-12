// Optional end-to-end test against scripts/lab.py's disposable Docker project.
// Uses a fresh browser profile and never saves any changes to the routes.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

export async function checkWorkbench(page) {
  await page.getByText('Fixture HY2', { exact: true }).first().waitFor();
  const configure = async (name) => {
    await page.getByText(name, { exact: true }).first().click({ button: 'right' });
    const action = page.getByText(/^(配置代理…|Configure proxy…)$/).last();
    await action.waitFor();
    await action.click();
  };
  await configure('Fixture HY2');

  const getWorkbench = async (name) => {
    const end = Date.now() + 9000;
    do {
      for (const f of page.frames().slice(1)) {
        if (await f.locator('#link h2').filter({ hasText: name }).isVisible()) return f;
      }
      await page.waitForTimeout(200);
    } while (Date.now() < end);
    throw Error('workbench not ready: ' + name);
  };
  const checkTheme = async (f) => {
    const vars = ['--color-primary', '--color-background', '--radius-md', '--font-sans'];
    const actual = await f.evaluate((a) => {
      const root = document.documentElement,
        css = getComputedStyle(root),
        button = getComputedStyle(document.querySelector('[data-cmd="link-test"],[data-cmd="link-save"]'));
      return {
        values: a.map((k) => css.getPropertyValue(k)),
        primary: button.backgroundColor,
        bg: getComputedStyle(document.body).backgroundColor,
        radius: button.borderRadius,
        scheme: root.dataset.dbxTheme,
      };
    }, vars);
    const host = await page.evaluate(() => {
      const node = document.createElement('button');
      node.style.backgroundColor = 'var(--primary)';
      node.style.borderRadius = 'var(--dbx-radius-md)';
      document.body.appendChild(node);
      const css = getComputedStyle(node);
      const v = { primary: css.backgroundColor, radius: css.borderRadius };
      node.remove();
      return v;
    });
    console.log('theme', actual.scheme, actual.primary, actual.radius);
    assert.equal(actual.primary, host.primary);
    assert.equal(actual.radius, host.radius);
  };
  const checkTarget = async (name, f) => {
    await f.locator('[data-cmd=link-test]').waitFor();
    const opt = await f.locator('#link-route option:checked').innerText();
    console.log('selected', name, opt, await f.locator('#link-target option:checked').innerText());
    assert(opt.startsWith(name + ' ·'));
    assert.equal(
      await f.locator('#link-target option:checked').innerText(),
      'Fixture ' + name + ' · db-fixture:3306',
    );
    await f.locator('[data-cmd=link-test]').click();
    await f.locator('#link-result').filter({ hasText: 'MySQL' }).waitFor({ timeout: 14000 });
    console.log('probe', name, await f.locator('#link-result').innerText());
  };
  let f = await getWorkbench('Fixture HY2');
  await checkTarget('HY2', f);
  await checkTheme(f);
  await configure('Fixture CHAIN');
  f = await getWorkbench('Fixture CHAIN');
  await checkTarget('CHAIN', f);

  await f.locator('#guide').click();
  assert.match(await f.locator('#fields').innerText(), /CHAIN.*127\.0\.0\.1:\d+/);
  await f.locator('#cancel').click();
  await f.locator('[data-cmd=link-fork]').click();
  const hops = () => f.locator('[data-step] option:checked').allTextContents();
  const initial = await hops();
  assert.equal(initial.length, 2);
  await f.locator('[data-cmd=link-up]').click();
  assert.deepEqual(await hops(), [...initial].reverse());
  await f.locator('[data-cmd=link-back]').click();
  assert((await f.locator('#link-route option:checked').innerText()).startsWith('CHAIN ·'));
  await f.locator('[data-cmd=link-browse]').click();
  const namedSource = f
    .locator('#link-source option')
    .filter({ hasText: 'Fixture HY2 · db-fixture:3306 · HY2' });
  assert.equal(await namedSource.count(), 1);
  await f.locator('#link-source').selectOption(await namedSource.getAttribute('value'));
  assert.equal(await f.locator('#link-target').inputValue(), 'db-fixture:3306');
  assert((await f.locator('#link-route option:checked').innerText()).startsWith('HY2 ·'));
  assert.equal(await f.locator('#link-target option:checked').innerText(), 'db-fixture:3306');
  console.log('same-target alternate selection OK');
  await page.getByLabel('为新连接配置代理', { exact: true }).click();
  f = await getWorkbench('配置连接代理');
  assert.equal(await f.locator('#link-manual').inputValue(), '');
  await f.locator('#link-manual').fill('sales.example.test:3306');
  await f.locator('[data-cmd=link-browse]').click();
  const reuse = f
    .locator('#link-source option')
    .filter({ hasText: 'Fixture CHAIN · db-fixture:3306 · CHAIN' });
  await f.locator('#link-source').selectOption(await reuse.getAttribute('value'));
  assert.deepEqual(await hops(), initial);
  assert.equal(await f.locator('#link-manual').inputValue(), 'sales.example.test:3306');

  await page.getByLabel('主题', { exact: true }).click();

  await f.locator('html[data-dbx-theme=dark]').waitFor({ state: 'attached', timeout: 5000 });
  await checkTheme(f);
  assert.deepEqual(await hops(), initial);
  assert.equal(await f.locator('#link-manual').inputValue(), 'sales.example.test:3306');

  await page.getByLabel('主题', { exact: true }).click();
  await f.locator('html[data-dbx-theme=light]').waitFor({ state: 'attached', timeout: 5000 });
  await f.locator('[data-cmd=link-node]').click();
  assert(await f.locator('#modal').isVisible());
  await f.locator('#cancel').click();
  await f.locator('[data-cmd=link-back]').click();
  console.log('new-connection shortcut + scoped copy + node form OK');
}

async function main() {
  // Lab's compose() enforces the generated project ID, including on custom ports.
  // Do not accept a DBX URL or a password on the command line.
  const host = execFileSync(
    'python3',
    [
      '-c',
      "import sys; sys.path.insert(0,'scripts'); from lab import compose; print(compose('port', 'companion', '4224', capture=True).strip())",
    ],
    { encoding: 'utf8' },
  ).trim();
  assert.match(host, /^127\.0\.0\.1:[0-9]{1,5}$/);
  const base = 'http://' + host;
  const password = readFileSync('runtime/login.env', 'utf8').match(/^DBX_PASSWORD=(.+)$/m)?.[1];
  assert(password, 'Start the disposable lab first');
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true });
  try {
    const ctx = await browser.newContext({
      locale: 'zh-CN',
      colorScheme: 'light',
      viewport: { width: 1280, height: 800 },
    });
    const result = await ctx.request.post(base + '/api/auth/login', { data: { password }, maxRedirects: 0 });
    assert.equal(result.status(), 200);
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      return u.origin === base || ['data:', 'blob:'].includes(u.protocol) ? r.continue() : r.abort();
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await checkWorkbench(page);
    await ctx.request.post(base + '/api/auth/logout', { data: {}, maxRedirects: 0 });
  } finally {
    await browser.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
