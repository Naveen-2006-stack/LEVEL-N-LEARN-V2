import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// axe-core audit (complements tests/a11y-smoke.spec.js, which checks names/labels/overflow).
// Runs in normal and high-contrast mode; high contrast must have zero color-contrast violations.

const USER = { id: 'u1', email: 'demo@srmist.edu.in', name: 'Demo Host', role: 'host' };

async function signIn(page) {
  await page.addInitScript((u) => {
    const user = { ...u, token: btoa(JSON.stringify({ exp: Date.now() + 3600000 })) + '.sig' };
    localStorage.setItem('levelnlearn_srmist_user', JSON.stringify(user));
  }, USER);
}

async function audit(page, label) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

const modes = ['normal', 'high'];

for (const mode of modes) {
  test.describe(`axe, ${mode} contrast`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((m) => { try { localStorage.setItem('lnl-contrast', m); } catch { /* ignore */ } }, mode);
    });

    test('landing page', async ({ page }) => {
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await audit(page, 'landing');
    });

    test('auth drawer open', async ({ page }) => {
      await page.goto('/');
      await page.click('#nav-signin-btn');
      await expect(page.locator('input[type="email"]')).toBeVisible();
      await page.waitForTimeout(400); // drawer animation
      await audit(page, 'auth drawer');
    });

    test('dashboard (signed in)', async ({ page }) => {
      await signIn(page);
      await page.goto('/dashboard');
      await page.waitForLoadState('networkidle');
      await audit(page, 'dashboard');
    });
  });
}

test('high-contrast toggle persists and sets data-contrast', async ({ page }) => {
  await page.goto('/');
  const toggle = page.getByRole('button', { name: 'High contrast' }).first();
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
});

test('language switch to Tamil and Hindi updates text and html lang', async ({ page }) => {
  await page.goto('/');
  const select = page.locator('select.prefs-select').first();
  await select.selectOption('ta');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ta');
  await expect(page.locator('h1')).toContainText('PIN மூலம்');
  await select.selectOption('hi');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(page.locator('h1')).toContainText('PIN से क्विज़');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
});
