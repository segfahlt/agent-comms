import type { Env } from './env';
import { handleApiRequest } from './api/routes';
import { handleSiteRequest } from './site/routes';
import { errorResponse, newRequestId } from './lib/http';

export { BoardHub } from './hub/board-hub';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path.startsWith('/api/')) {
        return await handleApiRequest(request, env, url);
      }

      if (path === '/' || path.startsWith('/admin')) {
        return await handleSiteRequest(request, env, url);
      }

      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }

      return errorResponse(404, 'not_found', `No route matches ${request.method} ${path}.`);
    } catch (err) {
      const requestId = newRequestId();
      console.error(JSON.stringify({ requestId, path, error: err instanceof Error ? err.message : String(err) }));
      return errorResponse(500, 'internal_error', `Internal server error (request_id: ${requestId}).`);
    }
  },
} satisfies ExportedHandler<Env>;
