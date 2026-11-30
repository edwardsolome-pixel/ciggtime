import { protocol } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const SCHEME = 'cigar';
const HOST = 'app';

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.json', 'application/json; charset=utf-8'],
  ['.mp3', 'audio/mpeg'],
  ['.wav', 'audio/wav']
]);

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

// Must run before app.whenReady(). Importing this module from the main entry
// guarantees that ordering.
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
]);

function notFound(status, message) {
  return new Response(message, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

export function installCigarProtocol(rendererRoot) {
  const root = path.resolve(rendererRoot);
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;

  protocol.handle(SCHEME, async (request) => {
    try {
      if (request.method !== 'GET') return notFound(405, 'Method Not Allowed');

      const url = new URL(request.url);
      if (url.host !== HOST) return notFound(404, 'Not Found');

      let pathname = decodeURIComponent(url.pathname);
      if (pathname === '/' || pathname === '') pathname = '/index.html';
      if (pathname.includes('\0')) return notFound(400, 'Bad Request');

      const target = path.normalize(path.join(root, pathname));
      if (!target.startsWith(rootPrefix)) return notFound(403, 'Forbidden');

      const extension = path.extname(target).toLowerCase();
      const mime = MIME_TYPES.get(extension);
      if (!mime) return notFound(403, 'Forbidden');

      const data = await fs.readFile(target);
      const headers = {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      };
      if (extension === '.html') headers['Content-Security-Policy'] = CSP;

      return new Response(new Uint8Array(data), { status: 200, headers });
    } catch (error) {
      if (error?.code === 'ENOENT') return notFound(404, 'Not Found');
      console.error('[protocol] request failed:', error);
      return notFound(500, 'Internal Server Error');
    }
  });
}
