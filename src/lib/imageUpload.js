// Client side of question image uploads: shrink big photos in the browser,
// then send the raw bytes to the API, which stores them in Supabase Storage.

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // must match the server and bucket limit
const MAX_SOURCE_BYTES = 15 * 1024 * 1024; // refuse absurd files before decoding them
const MAX_DIMENSION = 1600;
const ALLOWED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be read as an image.')); };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Validates the chosen file and, for PNG/JPEG/WebP, scales it down to at most
 * 1600px on the long side and re-encodes it so it fits under 2 MB.
 * GIFs are sent untouched so animation is kept.
 */
export async function prepareImage(file) {
  if (!file) throw new Error('No file selected.');
  if (!ALLOWED.includes(file.type)) throw new Error('Choose a PNG, JPEG, WebP or GIF image.');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('That image is too large. Choose one under 15 MB.');

  if (file.type === 'image/gif') {
    if (file.size > MAX_UPLOAD_BYTES) throw new Error('GIFs must be under 2 MB.');
    return file;
  }

  const img = await loadImage(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
  if (scale === 1 && file.size <= MAX_UPLOAD_BYTES) return file;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

  // PNG keeps transparency for diagrams; fall back to WebP/JPEG if it is still too big.
  const attempts = file.type === 'image/png'
    ? [['image/png'], ['image/webp', 0.9], ['image/jpeg', 0.85]]
    : [['image/webp', 0.85], ['image/jpeg', 0.82], ['image/jpeg', 0.7]];
  for (const [type, quality] of attempts) {
    const blob = await canvasToBlob(canvas, type, quality);
    if (blob && ALLOWED.includes(blob.type) && blob.size <= MAX_UPLOAD_BYTES) return blob;
  }
  throw new Error('Could not shrink that image under 2 MB. Try a smaller one.');
}

/** Uploads a prepared image and resolves to its public https URL. */
export async function uploadQuestionImage(blob, token) {
  if (!token) throw new Error('Sign in again to upload images.');
  let res;
  try {
    res = await fetch('/api/uploads/question-image', {
      method: 'POST',
      headers: { 'Content-Type': blob.type, Authorization: `Bearer ${token}` },
      body: blob,
    });
  } catch {
    throw new Error('Upload failed. Check your connection and try again.');
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON error */ }
  if (!res.ok || !json?.success || !json?.data?.url) {
    if (res.status === 413) throw new Error('That image is larger than 2 MB.');
    if (res.status === 429) throw new Error('Too many uploads. Wait a minute and try again.');
    throw new Error(json?.error || `Upload failed (${res.status}).`);
  }
  return json.data.url;
}
