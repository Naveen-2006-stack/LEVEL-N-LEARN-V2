// Sign-up now needs the 6-digit code emailed to the new address. Outside a
// deployed environment the server also returns it as data.devCode, which these
// helpers use to finish the sign-up the way a person would.

/** API: register, then confirm with the code. Returns the final response. */
export async function registerViaApi(request, baseUrl, data) {
  const start = await request.post(`${baseUrl}/api/auth/srmist-register`, { data });
  if (start.status() !== 202) return start;
  const body = await start.json();
  return request.post(`${baseUrl}/api/auth/verify-signup`, {
    data: { signupId: body.data.signupId, email: body.data.email, code: body.data.devCode },
  });
}

/** UI: press "Create campus account", then type the emailed code into the drawer. */
export async function submitRegistration(page) {
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/srmist-register') && r.request().method() === 'POST'),
    page.click('button:has-text("Create Campus Account")'),
  ]);
  const json = await resp.json().catch(() => null);
  if (json?.data?.devCode) {
    await page.fill('#signup-code-input', json.data.devCode);
    await page.click('#signup-code-submit');
  }
}
