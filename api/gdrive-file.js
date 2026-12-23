import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export default async function handler(req, res) {
  const fileId = req.query?.id;
  const rangeParam = req.query?.range;
  if (!fileId || !/^[a-zA-Z0-9_-]{10,}$/.test(fileId)) {
    res.status(400).send('Invalid file ID');
    return;
  }

  const buildHeaders = () => {
    const h = {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    };
    if (rangeParam && /^\d+-\d+$/.test(rangeParam)) {
      h['Range'] = `bytes=${rangeParam}`;
    } else if (req.headers?.range) {
      h['Range'] = String(req.headers.range);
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
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.status(upstream.status).send(html);
        return;
      }
    }

    res.statusCode = upstream.status;
    res.setHeader(
      'Content-Type',
      upstream.headers.get('content-type') || 'application/octet-stream'
    );
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const disposition = upstream.headers.get('content-disposition');
    if (disposition) res.setHeader('Content-Disposition', disposition);

    if (upstream.body) {
      await pipeline(Readable.fromWeb(upstream.body), res);
    } else {
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.end(buf);
    }
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).send(`Upstream download error: ${err?.message || err}`);
    } else if (!res.writableEnded) {
      res.destroy();
    }
  }
}
