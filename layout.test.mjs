import { chromium, firefox, webkit } from 'playwright';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createRequire } from 'node:module';

const output = process.env.SHOTS;
if (output) mkdirSync(output, { recursive: true });
const pages = ['/', '/about/', '/404.html', ...(existsSync('dist/articles') ? readdirSync('dist/articles') : []).map(slug => '/articles/' + slug + '/')];
const widths = [320, 390, 640, 641, 768, 1024, 1292, 1486, 1920];
const failures = [];
const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const origin = 'https://blog.test';
async function check(engine) {
  const browser = await engine.launch();
  let page;
  let sequence = 0;
  async function fail(reason, ...details) {
    const width = page?.viewportSize()?.width;
    const url = page?.url() || origin;
    const path = new URL(url).pathname;
    const slug = path.replace(/[^a-z0-9.-]+/gi, '-').replace(/^-|-$/g, '') || 'home';
    const file = 'layout-failures/' + [engine.name(), slug, width, ++sequence, reason].join('-') + '.png';
    failures.push([engine.name(), path, width, reason, ...details]);
    if (page && !page.isClosed()) {
      try {
        await page.screenshot({ path: file, fullPage: true, timeout: 10000 });
      } catch (error) {
        console.error('Screenshot failed:', file, error.message);
      }
    }
  }
  async function navigate(path, options) {
    const response = await page.goto(origin + path, options);
    // Firefox can fire DOMContentLoaded before the stylesheet is applied.
    await page.waitForFunction(() => {
      const nav = document.querySelector('nav');
      return nav && getComputedStyle(nav).display === 'flex';
    }, undefined, { timeout: 10000 });
    return response;
  }
  try {
    page = await browser.newPage();
    let releaseLogo;
    const logoGate = new Promise(resolve => { releaseLogo = resolve; });
    let failLogo = false;
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (failLogo && url.pathname === '/ne-admin-icon.svg') {
        await logoGate;
        return route.abort();
      }
      const path = resolve('dist', '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''));
      if (!path.startsWith(resolve('dist') + sep) || !existsSync(path)) return route.fulfill({ status: 404, path: resolve('dist/404.html') });
      return route.fulfill({ path });
    });
    for (const path of pages) {
      const response = await navigate(path === '/404.html' ? '/missing-page/' : path);
      if (response.status() !== (path === '/404.html' ? 404 : 200)) await fail('status', response.status());
      if (path === '/' && await page.locator('.article-card').count() !== pages.length - 3)
        await fail('article-count');
      if (engine === chromium) await page.addScriptTag({path: axe});
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        const issues = await page.evaluate(() => {
          const errors = [];
          for (const el of document.querySelectorAll('html, nav, pre, .article-card, table, td, h1, h2, a')) {
            const rect = el.getBoundingClientRect();
            if (rect.left < -1 || rect.right > innerWidth + 1 || (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1))
              errors.push(el.tagName + ':' + el.textContent.trim().slice(0, 25));
          }
          if (document.querySelectorAll('nav a').length !== 3 || !document.querySelector('h1')) errors.push('navigation or heading');
          for (const table of document.querySelectorAll('table')) {
            const headers = [...table.querySelectorAll('th')];
            for (const td of table.querySelectorAll('td')) {
              if (innerWidth <= 640 && getComputedStyle(td).textAlign !== 'left') errors.push('cell alignment');
              const label = td.querySelector('.field-label');
              if (!label || label.textContent !== headers[td.cellIndex].textContent ||
                  (getComputedStyle(label).display === 'block') !== (innerWidth <= 640))
                errors.push('field label');
            }
          }
          return [...new Set(errors)];
        });
        if (issues.length) await fail('layout', issues);
        if (engine === chromium && [320, 1486].includes(width)) {
          const contrast = await page.evaluate(async () => {
            const result = await window.axe.run({ runOnly: ['color-contrast'] });
            return result.violations.flatMap(rule => rule.nodes.map(n => n.target.join(' ')));
          });
          if (contrast.length) await fail('contrast', contrast.slice(0, 4));
        }
        if (output && engine === chromium && [320,390,768,1486].includes(width)) {
          const name = path.split('/')[2] || (path === '/' ? 'home' : path.split('/')[1]);
          await page.screenshot({path: output + '/' + name + '-' + width + '.png'});
          if (width <= 390) {
            for (const [i,table] of (await page.locator('table').all()).entries()) {
              await table.evaluate(t => scrollTo(0, t.getBoundingClientRect().top + scrollY - 55));
              await page.screenshot({path: output + '/' + name + '-table' + i + '-' + width + '.png'});
            }
            await page.evaluate(() => scrollTo(0,0));
          }
        }
      }
      await page.setViewportSize({width: 320, height: 720});
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('td:last-child, .article-card p, pre, .narrow-page p'))
          el.append('abc123'.repeat(45));
      });
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth ||
        [...document.querySelectorAll('pre')].some(el => el.scrollWidth > el.clientWidth + 1)))
        await fail('long-values');
    }
    failLogo = true;
    await navigate('/', { waitUntil: 'domcontentloaded' });
    const menu = page.locator('nav');
    const before = await menu.boundingBox();
    releaseLogo();
    await page.waitForLoadState('load');
    if (!before || JSON.stringify(before) !== JSON.stringify(await menu.boundingBox()))
      await fail('navigation-moved-on-logo-error');
    for (const link of await page.locator('a').all()) {
      await page.keyboard.press('Tab');
      if (!await link.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none')) {
        await fail('tab-order', await link.textContent());
        break;
      }
    }
    failLogo = false;
    await navigate('/about/');
    await page.keyboard.press('Tab');
    if (!await page.locator('.skip:focus-visible').count()) await fail('skip');
    await page.keyboard.press('Enter');
    if (!await page.locator('main:focus').count()) await fail('main');
    console.log(engine.name(), browser.version(), pages.length * widths.length, 'layouts');
  } catch (error) {
    await fail('exception', error.stack);
  } finally { await browser.close(); }
}
const runs = await Promise.allSettled([chromium, firefox, webkit].map(check));
for (const run of runs) {
  if (run.status === 'rejected') failures.push(['browser error', String(run.reason)]);
}
if (failures.length) {
  console.error(JSON.stringify(failures, null, 2));
  process.exitCode = 1;
}
