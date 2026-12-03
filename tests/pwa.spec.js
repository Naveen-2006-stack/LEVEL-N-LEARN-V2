import { test, expect } from '@playwright/test';

// Needs a production build served by the Node server (the SW is registered in
// production builds only): PWA_URL=http://localhost:4300 npx playwright test tests/pwa.spec.js
const URL_ = process.env.PWA_URL;
test.skip(!URL_, 'set PWA_URL to a server serving the built dist/');

test('manifest, service worker and offline shell', async ({ page, context }) => {
  const manifest = await page.request.get(`${URL_}/manifest.webmanifest`);
  expect(manifest.ok()).toBeTruthy();
  const m = await manifest.json();
  expect(m.icons.some((i) => i.purpose === 'maskable')).toBeTruthy();

  await page.goto(URL_);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the SW

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Have a PIN? Join now')).toBeVisible();
  await expect(page.getByText("You're offline. Connect to join a game.")).toBeVisible();
  await context.setOffline(false);
});
