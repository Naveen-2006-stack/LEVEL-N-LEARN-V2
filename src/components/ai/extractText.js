/**
 * Client-side text extraction for "AI from files". Nothing is uploaded: the
 * file is parsed in the browser and only the trimmed text is sent to the API.
 * pdfjs-dist and jszip are lazy-loaded so the main bundle does not grow.
 */

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_CHARS = 12000;

export class ExtractError extends Error {}

const clean = (s) => String(s || '').replace(/\u0000/g, '').replace(/[ \t\f\v ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

/**
 * Trim units evenly so the total fits `budget` chars. Short units are kept
 * whole; the remaining budget is shared among longer ones (water-filling).
 * units: [{label, text}] -> [{label, text}] (units with no text are dropped)
 */
export function fitToBudget(units, budget = MAX_CHARS) {
  const items = units.map((u) => ({ label: u.label, text: clean(u.text) })).filter((u) => u.text);
  const joinCost = 1; // newline between units
  const total = items.reduce((n, u) => n + u.text.length + joinCost, 0);
  if (total <= budget) return items;
  let lo = 1;
  let hi = Math.max(...items.map((u) => u.text.length));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const used = items.reduce((n, u) => n + Math.min(u.text.length, mid) + joinCost, 0);
    if (used <= budget) lo = mid; else hi = mid - 1;
  }
  const cap = lo;
  const trimmed = items.map((u) => {
    if (u.text.length <= cap) return u;
    const cut = u.text.slice(0, cap);
    const sp = cut.lastIndexOf(' ');
    return { label: u.label, text: (sp > cap * 0.6 ? cut.slice(0, sp) : cut).trim() };
  });
  // If even 1 char per unit overflows (huge page counts), keep the earliest units.
  const out = [];
  let used = 0;
  for (const u of trimmed) {
    if (used + u.text.length + joinCost > budget) break;
    out.push(u);
    used += u.text.length + joinCost;
  }
  return out;
}

function finish(units, name, totalUnits, kind) {
  const fitted = fitToBudget(units);
  if (!fitted.length) {
    throw new ExtractError(kind === 'pdf'
      ? 'No readable text found. This PDF looks like scanned images. Use a text-based PDF, or paste the notes instead.'
      : 'No readable text found in this file.');
  }
  const text = fitted.map((u) => u.text).join('\n');
  const fullLen = units.reduce((n, u) => n + clean(u.text).length, 0);
  return {
    text,
    sourceName: name,
    kind,
    totalUnits,
    usedLabels: fitted.map((u) => u.label),
    trimmed: fullLen > text.length,
    originalChars: fullLen,
  };
}

async function extractPdf(file) {
  const [pdfjs, workerMod] = await Promise.all([
    import('pdfjs-dist/build/pdf.min.mjs'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
  const data = new Uint8Array(await file.arrayBuffer());
  let doc;
  try {
    doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  } catch (e) {
    if (e?.name === 'PasswordException') throw new ExtractError('This PDF is password protected. Remove the password and try again.');
    throw new ExtractError('Could not read this PDF. It may be damaged.');
  }
  const units = [];
  try {
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      const lines = [];
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        line += item.str;
        if (item.hasEOL) { lines.push(line); line = ''; } else if (item.str && !item.str.endsWith(' ')) line += ' ';
      }
      if (line) lines.push(line);
      units.push({ label: `Page ${i}`, text: lines.join('\n') });
    }
  } finally {
    doc.destroy?.();
  }
  return finish(units, file.name, units.length, 'pdf');
}

const slideNum = (p) => Number(/slide(\d+)\.xml$/.exec(p)?.[1] || 0);

function textOfXml(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out = [];
  // Paragraph by paragraph so line breaks survive; a:t runs are concatenated.
  const paras = doc.getElementsByTagName('a:p');
  if (paras.length) {
    for (const p of paras) {
      const t = Array.from(p.getElementsByTagName('a:t')).map((n) => n.textContent).join('');
      if (t.trim()) out.push(t);
    }
  } else {
    for (const n of doc.getElementsByTagName('a:t')) out.push(n.textContent);
  }
  return out.join('\n');
}

async function extractPptx(file) {
  const { default: JSZip } = await import('jszip');
  let zip;
  try {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  } catch {
    throw new ExtractError('Could not read this PowerPoint file. Only .pptx is supported (not the older .ppt).');
  }
  const slidePaths = Object.keys(zip.files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a, b) => slideNum(a) - slideNum(b));
  if (!slidePaths.length) throw new ExtractError('No slides found in this file. Only .pptx is supported (not the older .ppt).');
  const units = [];
  for (const p of slidePaths) {
    const n = slideNum(p);
    let text = textOfXml(await zip.file(p).async('string'));
    const notes = zip.file(`ppt/notesSlides/notesSlide${n}.xml`);
    if (notes) {
      const nt = textOfXml(await notes.async('string'));
      if (nt.trim()) text += `\nSpeaker notes: ${nt}`;
    }
    units.push({ label: `Slide ${n}`, text });
  }
  return finish(units, file.name, units.length, 'pptx');
}

async function extractPlain(file) {
  const raw = await file.text();
  // Split on blank lines so trimming is spread across the document.
  const chunks = raw.split(/\n\s*\n/);
  const units = chunks.map((t, i) => ({ label: `Section ${i + 1}`, text: t }));
  const res = finish(units, file.name, units.length, 'text');
  return { ...res, usedLabels: [] };
}

/** Extract text from a File (.pdf, .pptx, .txt, .md). Throws ExtractError with a user-facing message. */
export async function extractTextFromFile(file) {
  if (!file) throw new ExtractError('Choose a file first.');
  if (file.size > MAX_FILE_BYTES) throw new ExtractError('That file is larger than 20 MB. Choose a smaller file.');
  if (file.size === 0) throw new ExtractError('That file is empty.');
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return extractPdf(file);
  if (name.endsWith('.pptx')) return extractPptx(file);
  if (name.endsWith('.ppt')) throw new ExtractError('The older .ppt format is not supported. Save it as .pptx and try again.');
  if (name.endsWith('.txt') || name.endsWith('.md') || name.endsWith('.markdown') || file.type.startsWith('text/')) return extractPlain(file);
  throw new ExtractError('Unsupported file type. Use a PDF, PowerPoint (.pptx), .txt or .md file.');
}

/** Compact "Pages 1-5, 7" style summary of used labels. */
export function summariseLabels(labels, totalUnits, kind) {
  if (!labels?.length) return '';
  const noun = kind === 'pdf' ? 'page' : 'slide';
  const nums = labels.map((l) => Number(String(l).replace(/\D+/g, ''))).filter(Boolean);
  if (!nums.length) return '';
  const ranges = [];
  let start = nums[0];
  let prev = nums[0];
  for (const n of nums.slice(1).concat([null])) {
    if (n === prev + 1) { prev = n; continue; }
    ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = n; prev = n;
  }
  return `${noun}${nums.length > 1 ? 's' : ''} ${ranges.join(', ')} of ${totalUnits}`;
}
