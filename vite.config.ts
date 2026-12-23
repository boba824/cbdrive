import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { Readable, pipeline } from 'node:stream';

/**
 * Built-in local proxy middleware for Google Drive public shared folders & files.
 * Supports HTTP Range partial requests (?range=0-1572863) for fast CBR/CBZ cover extraction!
 */
function googleDriveLocalProxyPlugin(): Plugin {
  const attachMiddleware = (middlewares: any) => {
    middlewares.use(async (req: any, res: any, next: any) => {
      if (!req.url) return next();

      const parsedUrl = new URL(req.url, 'http://localhost');

      // 1. Proxy Shared Folder HTML listing: /api/gdrive-folder?id=FOLDER_ID
      if (parsedUrl.pathname === '/api/gdrive-folder') {
        const folderId = parsedUrl.searchParams.get('id');
        if (!folderId || !/^[a-zA-Z0-9_-]{10,}$/.test(folderId)) {
          res.statusCode = 400;
          res.end('Invalid folder ID');
          return;
        }

        try {
          const targetUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(
            folderId
          )}`;
          const upstream = await fetch(targetUrl, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              'Accept-Language': 'hu-HU,hu;q=0.9,en-US;q=0.8,en;q=0.7',
            },
            redirect: 'follow',
          });

          const html = await upstream.text();
          res.statusCode = upstream.status;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.end(html);
        } catch (err: any) {
          res.statusCode = 502;
          res.end(`Upstream fetch error: ${err?.message || err}`);
        }
        return;
      }

      // 2. Proxy Shared File Binary Download (supports ?range=0-1572863 partial fetch & >100MB virus-scan bypass)
      if (parsedUrl.pathname === '/api/gdrive-file') {
        const fileId = parsedUrl.searchParams.get('id');
        const rangeParam = parsedUrl.searchParams.get('range'); // e.g. "0-1572863"
        if (!fileId || !/^[a-zA-Z0-9_-]{10,}$/.test(fileId)) {
          res.statusCode = 400;
          res.end('Invalid file ID');
          return;
        }

        const buildHeaders = (): Record<string, string> => {
          const h: Record<string, string> = {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          };
          if (rangeParam && /^\d+-\d+$/.test(rangeParam)) {
            h['Range'] = `bytes=${rangeParam}`;
          } else if (req.headers['range']) {
            h['Range'] = String(req.headers['range']);
          }
          return h;
        };

        try {
          const baseDownloadUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
            fileId
          )}&export=download&confirm=t`;

          let upstream = await fetch(baseDownloadUrl, {
            headers: buildHeaders(),
            redirect: 'follow',
          });

          const contentType = upstream.headers.get('content-type') || '';

          // Handle Google Drive's large file (>100MB) virus-scan confirmation HTML page automatically
          if (contentType.includes('text/html')) {
            const html = await upstream.text();
            const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/i);
            const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/i);

            if (uuidMatch) {
              const confirmVal = confirmMatch ? confirmMatch[1] : 't';
              const confirmedUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
                fileId
              )}&export=download&confirm=${encodeURIComponent(
                confirmVal
              )}&uuid=${encodeURIComponent(uuidMatch[1])}`;

              upstream = await fetch(confirmedUrl, {
                headers: buildHeaders(),
                redirect: 'follow',
              });
            } else {
              res.statusCode = upstream.status;
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.end(html);
              return;
            }
          }

          res.statusCode = upstream.status;
          res.setHeader(
            'Content-Type',
            upstream.headers.get('content-type') || 'application/octet-stream'
          );
          const contentLength = upstream.headers.get('content-length');
          if (contentLength) {
            res.setHeader('Content-Length', contentLength);
          }
          const contentRange = upstream.headers.get('content-range');
          if (contentRange) {
            res.setHeader('Content-Range', contentRange);
          }
          const disposition = upstream.headers.get('content-disposition');
          if (disposition) {
            res.setHeader('Content-Disposition', disposition);
          }
          if (parsedUrl.searchParams.get('nocache') === '1') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else {
            res.setHeader('Cache-Control', 'private, max-age=3600');
          }

          if (upstream.body) {
            pipeline(Readable.fromWeb(upstream.body as any), res, () => {
              if (!res.writableEnded) {
                res.destroy();
              }
            });
          } else {
            const buf = Buffer.from(await upstream.arrayBuffer());
            res.end(buf);
          }
        } catch (err: any) {
          res.statusCode = 502;
          res.end(`Upstream file download error: ${err?.message || err}`);
        }
        return;
      }

      next();
    });
  };

  return {
    name: 'google-drive-local-proxy',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), googleDriveLocalProxyPlugin()],
  css: {
    postcss: {
      plugins: [
        tailwindcss({
          darkMode: 'class',
          content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
          theme: {
            extend: {},
          },
          plugins: [],
        }),
        autoprefixer(),
      ],
    },
  },
  optimizeDeps: {
    exclude: ['node-unrar-js'],
  },
});
