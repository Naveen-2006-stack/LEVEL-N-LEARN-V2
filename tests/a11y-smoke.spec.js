import { test, expect } from '@playwright/test';

const USER = {
  id: 'u1',
  email: 'demo@srmist.edu.in',
  name: 'Demo Host',
  role: 'host',
};

const pages = [
  { path: '/', authed: false },
  { path: '/reset-password', authed: false },
  { path: '/dashboard', authed: true },
];
const widths = [360, 768, 1440];

for (const { path, authed } of pages) {
  for (const width of widths) {
    test(`a11y smoke ${path} @${width}px`, async ({ page }) => {
      const errors = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(String(e)));

      await page.setViewportSize({ width, height: 900 });
      if (authed) {
        await page.addInitScript((u) => {
          const user = { ...u, token: btoa(JSON.stringify({ exp: Date.now() + 3600000 })) + '.sig' };
          localStorage.setItem('levelnlearn_srmist_user', JSON.stringify(user));
        }, USER);
      }
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('h1')).toHaveCount(1);

      const overflow = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      }));
      expect(overflow.sw, 'horizontal overflow').toBeLessThanOrEqual(overflow.cw);

      const problems = await page.evaluate(() => {
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
        };
        const text = (el) => (el.innerText || el.textContent || '').trim();
        const labelledBy = (el) =>
          (el.getAttribute('aria-labelledby') || '')
            .split(/\s+/).filter(Boolean)
            .map((id) => document.getElementById(id)?.textContent || '').join('').trim();
        const out = { names: [], labels: [] };
        document.querySelectorAll('button, a[href], [role="button"], [role="link"]').forEach((el) => {
          if (!visible(el) || el.closest('[aria-hidden="true"]')) return;
          const name = el.getAttribute('aria-label') || labelledBy(el) || text(el) ||
            el.getAttribute('title') || el.querySelector('img[alt]:not([alt=""])')?.getAttribute('alt') || '';
          if (!name.trim()) out.names.push(el.outerHTML.slice(0, 120));
        });
        document.querySelectorAll('input, select, textarea').forEach((el) => {
          if (el.type === 'hidden' || !visible(el)) return;
          const hasLabel = el.getAttribute('aria-label') || labelledBy(el) ||
            (el.labels && el.labels.length) || el.closest('label') || el.getAttribute('title');
          if (!hasLabel) out.labels.push(el.outerHTML.slice(0, 120));
        });
        return out;
      });
      expect(problems.names, 'controls without accessible name').toEqual([]);
      expect(problems.labels, 'inputs without label').toEqual([]);

      // Supabase/network failures are expected here without credentials; only flag script errors.
      expect(errors.filter((e) => !/Failed to load resource|net::ERR/i.test(e))).toEqual([]);
    });
  }
}
