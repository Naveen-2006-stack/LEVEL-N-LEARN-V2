import { test, expect } from '@playwright/test';

// Clear the first n filled PIN boxes by backspacing from the last filled one.
async function clearPin(page, n) {
  for (let i = n - 1; i >= 0; i--) await page.locator('.pin-box').nth(i).press('Backspace');
}

test.describe('LevelNLearn Join Quiz & PIN Validation Suite', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await page.goto('/');
  });

  test('Prominent Join Quiz card exists on Student Dashboard and shows validation errors on invalid input', async ({ page }) => {
    // 1. Seed a signed-in session (join validation is a public endpoint; no account lookup needed)
    await page.addInitScript(() => {
      localStorage.setItem('levelnlearn_srmist_user', JSON.stringify({
        id: 'u1', email: 'student123@srmist.edu.in', name: 'Student', role: 'user',
        token: btoa(JSON.stringify({ exp: Date.now() + 3600000 })) + '.sig',
      }));
    });
    await page.goto('/dashboard');

    // 2. Verify the Join a quiz card is prominently displayed
    await expect(page.getByRole('heading', { name: 'Join a quiz' })).toBeVisible();

    const pinBoxes = page.locator('.pin-box');
    await expect(pinBoxes).toHaveCount(6);

    // 3. Test Empty PIN submission
    await page.click('#submit-join-pin-btn');
    await expect(page.locator('text=Enter your quiz PIN.')).toBeVisible();

    // 4. Test Short PIN submission
    await pinBoxes.first().click();
    await page.keyboard.type('123');
    await page.click('#submit-join-pin-btn');
    await expect(page.locator('text=Please enter a valid 6-digit quiz PIN.')).toBeVisible();

    // 5. Test Non-existent Room PIN (Server rejection)
    await clearPin(page, 3);
    await pinBoxes.first().click();
    await page.keyboard.type('999888');
    await page.click('#submit-join-pin-btn');
    await expect(page.locator('text=No active quiz was found for this PIN.')).toBeVisible({ timeout: 20000 });
    expect(page.url()).toContain('/dashboard');
  });

  test('Valid Room PIN successfully validates with backend and routes to Arena Lobby', async ({ page, request }) => {
    // 1. Create a real live session via API -- session creation now requires
    // a verified host session token (hostUsername alone is no longer trusted).
    // Random PIN: rooms persist in the backend between runs, so a fixed PIN would collide (409).
    const roomPin = String(100000 + Math.floor(Math.random() * 899999));
    const loginRes = await request.post('http://localhost:4000/api/auth/srmist-login', {
      data: { email: 'scholar@srmist.edu.in', password: 'pass123' },
    });
    const login = await loginRes.json();
    const sessionRes = await request.post('http://localhost:4000/api/sessions', {
      data: {
        token: login.data.token,
        quizId: 'q_001',
        customRoomPin: roomPin,
      },
    });
    expect(sessionRes.ok()).toBeTruthy();

    // 2. Seed a signed-in student session
    await page.addInitScript(() => {
      localStorage.setItem('levelnlearn_srmist_user', JSON.stringify({
        id: 'u2', email: 'scholar@srmist.edu.in', name: 'Scholar', role: 'user',
        token: btoa(JSON.stringify({ exp: Date.now() + 3600000 })) + '.sig',
      }));
    });
    await page.goto('/dashboard');

    // 3. Enter valid room PIN in Join Quiz card
    await page.locator('.pin-box').first().click();
    await page.keyboard.type(roomPin);
    await expect(page.locator('.pin-box').nth(5)).toHaveValue(roomPin[5]);
    await page.click('#submit-join-pin-btn');

    // 4. Verify successful transition to live arena
    await page.waitForURL(`**/arena/${roomPin}`);
    await page.getByRole('button', { name: 'Join game' }).click(); // lobby-identity step
    await expect(page.getByText(`Live room PIN: ${roomPin}`)).toBeVisible();
    await expect(page.getByRole('heading', { name: /You.re in/ })).toBeVisible();
    await expect(page.getByText('Waiting for host to launch.')).toBeVisible();
  });

  test('Landing Page Quick Join validates PIN with backend before routing', async ({ page, request }) => {
    // Spin up active room (requires a verified host session token)
    const loginRes = await request.post('http://localhost:4000/api/auth/srmist-login', {
      data: { email: 'scholar@srmist.edu.in', password: 'pass123' },
    });
    const login = await loginRes.json();
    await request.post('http://localhost:4000/api/sessions', {
      data: {
        token: login.data.token,
        quizId: 'q_002',
        customRoomPin: '739102',
      },
    });

    await page.goto('/');

    // Test invalid PIN on landing page
    await page.locator('.pin-box').first().click();
    await page.keyboard.type('000111'); // auto-submits on the 6th digit

    await expect(page.locator('text=No active quiz was found for this PIN.')).toBeVisible({ timeout: 20000 });

    // Test valid PIN on landing page (unauthenticated prompt)
    await clearPin(page, 6);
    await page.locator('.pin-box').first().click();
    await page.keyboard.type('739102');

    // Opens Auth Drawer to authenticate before entering arena
    await expect(page.getByRole('dialog')).toBeVisible();
  });
});
