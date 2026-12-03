import { test, expect } from '@playwright/test';

// /join/:pin (QR target) routing + QR rendering. Realtime-dependent host lobby is not covered (needs Supabase).

const seedUser = (page) => page.addInitScript(() => {
  const exp = Date.now() + 3600 * 1000;
  localStorage.setItem('levelnlearn_srmist_user', JSON.stringify({
    id: 'u1', email: 'student123@srmist.edu.in', role: 'student', token: `${btoa(JSON.stringify({ exp }))}.sig`,
  }));
});

test.describe('Join by QR link and projector', () => {
  test('malformed PIN redirects to the landing page', async ({ page }) => {
    await page.goto('/join/abc');
    await expect(page).toHaveURL(/\/$/);
  });

  test('signed-out visitor sees sign-in and keeps the PIN', async ({ page }) => {
    await page.goto('/join/123456');
    await expect(page).toHaveURL(/\/join\/123456$/);
    await expect(page.locator('input[type="email"]')).toBeVisible();
    await expect(page.locator('text=Sign in to join game 123456')).toBeVisible();
  });

  test('signed-in visitor with an unknown PIN gets a clear not-found message', async ({ page }) => {
    await seedUser(page);
    await page.route('**/api/sessions/validate-pin', (r) => r.fulfill({ status: 404, json: { success: false, error: 'No active quiz was found for this PIN.' } }));
    await page.goto('/join/999888');
    await expect(page.locator('text=Game not found')).toBeVisible();
  });

  test('signed-in visitor with a live PIN is sent into the arena', async ({ page }) => {
    await seedUser(page);
    await page.route('**/api/sessions/validate-pin', (r) => r.fulfill({ json: { success: true, data: { status: 'lobby' } } }));
    await page.goto('/join/123456');
    await expect(page).toHaveURL(/\/arena\/123456$/);
  });

  test('QR component renders an svg encoding /join/:pin', async ({ page }) => {
    await page.goto('/reset-password');
    const info = await page.evaluate(async () => {
      const React = (await import('/@id/react')).default;
      const { createRoot } = (await import('/@id/react-dom/client')).default;
      const { QrJoin } = await import('/src/components/arena/QrJoin.jsx');
      const host = document.createElement('div');
      document.body.appendChild(host);
      createRoot(host).render(React.createElement(QrJoin, { pin: '123456' }));
      await new Promise((r) => setTimeout(r, 300));
      const svg = host.querySelector('[data-testid="qr-join"] svg');
      return { has: !!svg, paths: svg ? svg.querySelectorAll('path').length : 0, label: svg?.getAttribute('aria-label'), origin: location.origin };
    });
    expect(info.has).toBe(true);
    expect(info.paths).toBe(1);
    expect(info.label).toContain(`${info.origin}/join/123456`);
  });
});
