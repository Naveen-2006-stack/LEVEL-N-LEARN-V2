import crypto from 'crypto';
import { supabase } from '../config/supabase.js';

export const QUESTION_IMAGE_BUCKET = 'question-images';
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB (bucket limit matches)

const SIGNATURES = [
  { mime: 'image/png', ext: 'png', test: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', ext: 'gif', test: (b) => b.length > 6 && b.toString('ascii', 0, 4) === 'GIF8' },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
];

export class ImageUploadError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

/** Identifies the real image type from the file's first bytes (never trusts the client's Content-Type). */
export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  return SIGNATURES.find((s) => s.test(buffer)) || null;
}

/**
 * Accepts only http(s) links for question images. Inline data: URLs are refused
 * because they bloat the questions table and request bodies.
 */
export function sanitizeImageUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2048) {
    throw new Error('Image link is too long (max 2048 characters)');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Image must be a valid http(s) link or an uploaded file');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Image must be a valid http(s) link or an uploaded file');
  }
  return parsed.toString();
}

export const imageUploadService = {
  /**
   * Stores a question image in Supabase Storage with the service-role client
   * and returns its public URL.
   */
  async uploadQuestionImage({ userId, buffer }) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new ImageUploadError('No image data received');
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new ImageUploadError('Image is larger than 2 MB', 413);
    }
    const type = detectImageType(buffer);
    if (!type) {
      throw new ImageUploadError('Only PNG, JPEG, WebP or GIF images are allowed', 415);
    }

    const safeUser = String(userId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'anon';
    const objectPath = `${safeUser}/${Date.now()}-${crypto.randomUUID()}.${type.ext}`;

    const { error } = await supabase.storage
      .from(QUESTION_IMAGE_BUCKET)
      .upload(objectPath, buffer, {
        contentType: type.mime,
        cacheControl: '31536000',
        upsert: false,
      });

    if (error) {
      const msg = String(error.message || '');
      if (/bucket not found/i.test(msg) || error.statusCode === '404') {
        throw new ImageUploadError('Image storage is not set up yet. Paste an image link instead.', 503);
      }
      console.error('[imageUpload] Supabase Storage upload failed:', msg);
      throw new ImageUploadError('Image upload failed. Try again in a moment.', 502);
    }

    const { data } = supabase.storage.from(QUESTION_IMAGE_BUCKET).getPublicUrl(objectPath);
    return { url: data.publicUrl, path: objectPath, contentType: type.mime, bytes: buffer.length };
  },
};
