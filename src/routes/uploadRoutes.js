import { verifyAuthToken } from '../utils/cryptoUtils.js';
import { rateLimits } from '../utils/rateLimits.js';
import { imageUploadService, ImageUploadError, MAX_IMAGE_BYTES } from '../services/imageUploadService.js';

function tokenFrom(request) {
  const header = request.headers?.authorization;
  return header && header.startsWith('Bearer ') ? header.slice(7) : null;
}

/**
 * Question image uploads. The browser sends the raw image bytes
 * (Content-Type: image/*); the server checks the token, sniffs the real file
 * type and stores it in Supabase Storage with the service-role key.
 * Scoped to this plugin so other routes keep their JSON-only parsing.
 */
export async function uploadRoutes(fastify) {
  fastify.addContentTypeParser(
    /^image\/(png|jpeg|jpg|webp|gif)$/i,
    { parseAs: 'buffer', bodyLimit: MAX_IMAGE_BYTES + 1024 },
    (request, body, done) => done(null, body)
  );

  fastify.post(
    '/uploads/question-image',
    {
      bodyLimit: MAX_IMAGE_BYTES + 1024,
      config: { rateLimit: rateLimits.upload },
    },
    async (request, reply) => {
      const decoded = verifyAuthToken(tokenFrom(request));
      if (!decoded || !decoded.userId) {
        return reply.code(401).send({ success: false, error: 'Sign in to upload images' });
      }
      if (!Buffer.isBuffer(request.body)) {
        return reply.code(415).send({ success: false, error: 'Send the image file as PNG, JPEG, WebP or GIF' });
      }
      try {
        const result = await imageUploadService.uploadQuestionImage({ userId: decoded.userId, buffer: request.body });
        return reply.code(201).send({ success: true, data: { url: result.url, contentType: result.contentType, bytes: result.bytes } });
      } catch (err) {
        const status = err instanceof ImageUploadError ? err.statusCode : 500;
        if (status >= 500) request.log.error({ err: err.message }, 'Question image upload failed');
        return reply.code(status).send({ success: false, error: err.message });
      }
    }
  );
}
