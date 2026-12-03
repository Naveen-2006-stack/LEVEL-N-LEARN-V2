import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Build a minimal valid PDF; each entry of `pages` is the text of one page ('' = blank, like a scan). */
function makePdf(pages) {
  const objs = [];
  const n = pages.length;
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  pages.forEach((text, i) => {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    // Wrap into ~80 char lines so long pages stay on the sheet.
    const lines = (text.replace(/[()\\]/g, '').match(/.{1,80}(\s|$)/g) || []).map((l) => l.trim()).filter(Boolean);
    const stream = text ? `BT /F1 10 Tf 40 760 Td 12 TL ${lines.map((l) => `(${l}) '`).join(' ')} ET` : '';
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objs[contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i += 1) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

async function makePptx(slides, notes = {}) {
  const zip = new JSZip();
  const ns = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const body = (lines) => `<?xml version="1.0"?><p:sld ${ns}><p:cSld><p:spTree>${lines.map((l) => `<p:sp><p:txBody><a:p><a:r><a:t>${l}</a:t></a:r></a:p></p:txBody></p:sp>`).join('')}</p:spTree></p:cSld></p:sld>`;
  // Write slides out of numeric order (slide10 before slide2) to prove numeric ordering.
  const order = slides.map((_, i) => i + 1).reverse();
  for (const i of order) zip.file(`ppt/slides/slide${i}.xml`, body(slides[i - 1]));
  for (const [i, text] of Object.entries(notes)) zip.file(`ppt/notesSlides/notesSlide${i}.xml`, body([text]));
  return zip.generateAsync({ type: 'nodebuffer' });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-from-file-'));
const write = (name, buf) => { const p = path.join(dir, name); fs.writeFileSync(p, buf); return p; };

/** Seeds a client-side session (no DB needed; every API call this spec depends on is mocked). */
async function signIn(page) {
  const payload = { userId: 'u-ai-1', email: 'aifile@srmist.edu.in', exp: Date.now() + 3600_000 };
  const token = `${Buffer.from(JSON.stringify(payload)).toString('base64')}.sig`;
  const user = { id: 'u-ai-1', email: 'aifile@srmist.edu.in', full_name: 'AI File QA', token, user_metadata: { full_name: 'AI File QA' } };
  await page.addInitScript((u) => { localStorage.setItem('levelnlearn_srmist_user', JSON.stringify(u)); }, user);
  await page.route('**/api/quizzes?*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [] }) }));
  await page.goto('/dashboard');
  await expect(page.locator('#generate-ai-quiz-btn')).toBeVisible();
}

test.describe('AI from files', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { sessionStorage.clear(); });
  });

  test('extracts PDF/PPTX/text in the browser and sends source to the generate endpoint', async ({ page }) => {
    const pdf = write('notes.pdf', makePdf(['Virtual memory maps virtual pages to physical frames.', 'The TLB caches recent page translations.', 'Page faults trigger the operating system.']));
    const bigPages = Array.from({ length: 40 }, (_, i) => `Page ${i + 1} ` + 'lorem ipsum dolor sit amet '.repeat(40));
    const bigPdf = write('big.pdf', makePdf(bigPages));
    const scanned = write('scan.pdf', makePdf(['', '']));
    const pptx = write('deck.pptx', await makePptx(
      [['Intro', 'Deadlocks'], ['Coffman conditions'], ['x'], ['x'], ['x'], ['x'], ['x'], ['x'], ['x'], ['Final slide']],
      { 2: 'Mention mutual exclusion first' },
    ));
    const txt = write('readme.md', '# Heading\n\nSchedulers pick the next process.\n');
    const exe = write('bad.exe', 'MZ');

    let body = null;
    await page.route('**/api/quizzes/generate', async (route) => {
      body = route.request().postDataJSON();
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ success: true, data: { quiz: { id: 'q-mock-1', title: 'Mock' }, questionCount: 3 } }) });
    });

    await signIn(page);
    await page.click('#generate-ai-quiz-btn');
    const input = page.getByTestId('ai-file-input');

    // PDF
    await input.setInputFiles(pdf);
    await expect(page.getByTestId('ai-file-meta')).toContainText('pages 1-3 of 3');
    await expect(page.getByTestId('ai-file-preview')).toContainText('TLB caches recent page translations');

    // Big PDF is trimmed evenly to <= 12,000 chars and every page contributes
    await input.setInputFiles(bigPdf);
    await expect(page.getByTestId('ai-file-meta')).toContainText('Trimmed evenly');
    await expect(page.getByTestId('ai-file-meta')).toContainText('pages 1-40 of 40');

    // Scanned PDF -> clear error
    await input.setInputFiles(scanned);
    await expect(page.getByText(/looks like scanned images/)).toBeVisible();

    // Unsupported type
    await input.setInputFiles(exe);
    await expect(page.getByText(/Unsupported file type/)).toBeVisible();

    // Markdown
    await input.setInputFiles(txt);
    await expect(page.getByTestId('ai-file-preview')).toContainText('Schedulers pick the next process');

    // PPTX: numeric slide order, notes included
    await input.setInputFiles(pptx);
    await expect(page.getByTestId('ai-file-meta')).toContainText('slides 1-10 of 10');
    const preview = await page.getByTestId('ai-file-preview').textContent();
    expect(preview.indexOf('Intro')).toBeLessThan(preview.indexOf('Coffman conditions'));
    expect(preview.indexOf('Coffman conditions')).toBeLessThan(preview.indexOf('Final slide'));
    expect(preview).toContain('Speaker notes: Mention mutual exclusion first');

    // Pickers + submit (topic left empty: allowed because a file is attached)
    await page.getByLabel('Difficulty').selectOption('hard');
    await page.getByLabel('Thinking level').selectOption('analyze');
    await page.getByRole('button', { name: 'Generate quiz' }).click();
    await expect.poll(() => body).not.toBeNull();
    expect(body.difficulty).toBe('hard');
    expect(body.bloomLevel).toBe('analyze');
    expect(body.sourceName).toBe('deck.pptx');
    expect(body.sourceText.length).toBeLessThanOrEqual(12000);
    expect(body.sourceText).toContain('Coffman conditions');
    const remembered = await page.evaluate(() => sessionStorage.getItem('lnl.aiSource.q-mock-1'));
    expect(JSON.parse(remembered).sourceName).toBe('deck.pptx');
  });

  test('regenerate a single question from the editor after confirmation', async ({ page }) => {
    let body = null;
    await page.route('**/api/quizzes/generate/question', async (route) => {
      body = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { providerUsed: 'mock', question: { question_text: 'Which cache holds page translations?', options: ['TLB', 'L3', 'Disk', 'Register'], correct_option: 0, difficulty_tier: 'easy' } } }) });
    });
    await signIn(page);
    await page.click('#create-manual-quiz-btn');
    await page.fill('#quiz-editor-title-input', 'Memory quiz');
    await page.locator('input[placeholder="Enter statement for Question 1..."]').fill('Old question text');
    await page.getByRole('button', { name: 'Regenerate question with AI' }).click();
    await page.getByRole('button', { name: 'Generate', exact: true }).click();
    await expect(page.getByTestId('regen-draft')).toContainText('Which cache holds page translations?');
    // Not replaced until confirmed
    await expect(page.locator('input[placeholder="Enter statement for Question 1..."]')).toHaveValue('Old question text');
    await page.getByRole('button', { name: 'Replace question' }).click();
    await expect(page.locator('input[placeholder="Enter statement for Question 1..."]')).toHaveValue('Which cache holds page translations?');
    expect(body.topic).toBe('Memory quiz');
    expect(body.existing.question_text).toBe('Old question text');
    expect(body.sourceText).toBeUndefined();
  });
});
