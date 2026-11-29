export default async function handler(req, res) {
  const folderId = req.query?.id;
  if (!folderId || !/^[a-zA-Z0-9_-]{10,}$/.test(folderId)) {
    res.status(400).send('Invalid folder ID');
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
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.status(upstream.status).send(html);
  } catch (err) {
    res.status(502).send(`Upstream fetch error: ${err?.message || err}`);
  }
}
