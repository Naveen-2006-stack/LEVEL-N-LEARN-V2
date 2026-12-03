import { test, expect } from '@playwright/test';

// API-level checks for question image uploads that need no Supabase Storage.
const API = 'http://localhost:4000/api/uploads/question-image';
const PNG_1PX = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc0000003010100c9fe92ef0000000049454e44ae426082',
  'hex'
);

test.describe('Question image upload API', () => {
  test('rejects uploads without a sign-in token', async ({ request }) => {
    const res = await request.post(API, { headers: { 'Content-Type': 'image/png' }, data: PNG_1PX });
    expect(res.status()).toBe(401);
  });

  test('rejects an invalid token', async ({ request }) => {
    const res = await request.post(API, {
      headers: { 'Content-Type': 'image/png', Authorization: 'Bearer not.a-real-token' },
      data: PNG_1PX,
    });
    expect(res.status()).toBe(401);
  });

  test('refuses non-image content types such as SVG', async ({ request }) => {
    const res = await request.post(API, {
      headers: { 'Content-Type': 'image/svg+xml' },
      data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    });
    expect(res.status()).toBe(415);
  });
});
