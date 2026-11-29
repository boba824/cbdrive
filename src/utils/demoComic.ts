import { zipSync } from 'fflate';

function createPageCanvasBlob(
  pageNumber: number,
  title: string,
  subtitle: string,
  accentColor: string,
  panels: { label: string; text: string; bg: string }[]
): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d')!;

    // Paper background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Outer comic border
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 10;
    ctx.strokeRect(30, 30, canvas.width - 60, canvas.height - 60);

    // Header banner
    ctx.fillStyle = accentColor;
    ctx.fillRect(55, 55, canvas.width - 110, 130);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.fillText(title, 85, 115);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText(subtitle, 85, 158);

    // Comic panels
    const panelStartY = 215;
    const panelHeight = 320;
    panels.forEach((panel, idx) => {
      const y = panelStartY + idx * (panelHeight + 30);

      // Panel box
      ctx.fillStyle = panel.bg;
      ctx.fillRect(55, y, canvas.width - 110, panelHeight);

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 4;
      ctx.strokeRect(55, y, canvas.width - 110, panelHeight);

      // Caption box in top-left of panel
      ctx.fillStyle = '#facc15';
      ctx.fillRect(75, y + 20, 300, 48);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      ctx.strokeRect(75, y + 20, 300, 48);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillText(panel.label, 90, y + 52);

      // Speech bubble
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(100, y + 110, canvas.width - 200, 160, 24);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 26px system-ui, sans-serif';
      const words = panel.text.split(' ');
      let line = '';
      let lineY = y + 165;
      for (const word of words) {
        const testLine = line + word + ' ';
        if (ctx.measureText(testLine).width > canvas.width - 260) {
          ctx.fillText(line, 135, lineY);
          line = word + ' ';
          lineY += 38;
        } else {
          line = testLine;
        }
      }
      ctx.fillText(line, 135, lineY);
    });

    // Footer page number
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillText(`DRIVE COMIC READER • ${pageNumber}. OLDAL`, 310, canvas.height - 55);

    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          resolve(new Uint8Array());
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/jpeg',
      0.88
    );
  });
}

export async function generateDemoCbzArchive(): Promise<{
  buffer: ArrayBuffer;
  filename: string;
}> {
  const page1 = await createPageCanvasBlob(
    1,
    'CYBER-BUDAPEST 2099 #1',
    '1. Fejezet: A Felhő Archívum Rejtélye',
    '#6366f1',
    [
      {
        label: '1. PANEL • ÉRKEZÉS',
        text: 'Üdvözlünk a DriveComic CBR & CBZ olvasóban! Ez egy valódi, böngészőben generált és kicsomagolt képregény.',
        bg: '#1e1b4b',
      },
      {
        label: '2. PANEL • GOOGLE DRIVE',
        text: 'Csatlakoztathatod a saját Google Drive fiókodat, vagy közvetlenül a Drive felületéről is megnyithatsz CBR/CBZ fájlokat!',
        bg: '#312e81',
      },
      {
        label: '3. PANEL • NAVIGÁCIÓ',
        text: 'Használd a jobb és bal nyilakat, az egérgörgőt, vagy válts Egyoldalas, Kétoldalas (Manga) és Webtoon módok között!',
        bg: '#1e293b',
      },
    ]
  );

  const page2 = await createPageCanvasBlob(
    2,
    'CYBER-BUDAPEST 2099 #1',
    '2. Oldal: WebAssembly Kicsomagolás',
    '#0ea5e9',
    [
      {
        label: '4. PANEL • PRIVÁT & GYORS',
        text: 'Minden .cbr (RAR) és .cbz (ZIP) fájl kicsomagolása 100%-ban helyben, a böngésződben történik WebAssembly segítségével.',
        bg: '#0c4a6e',
      },
      {
        label: '5. PANEL • KÉTOLDALAS MÓD',
        text: 'Próbáld ki a felső eszköztáron a Kétoldalas (2 oldal egymás mellett) vagy a Függőleges Webtoon görgetési módot is!',
        bg: '#075985',
      },
      {
        label: '6. PANEL • AUTOMATIKUS MENTÉS',
        text: 'Az olvasási pozíciódat és a borítóképet automatikusan elmentjük a Könyvtárba, így bármikor ott folytathatod, ahol abbahagytad.',
        bg: '#1e293b',
      },
    ]
  );

  const page3 = await createPageCanvasBlob(
    3,
    'CYBER-BUDAPEST 2099 #1',
    '3. Oldal: Kalandra Fel!',
    '#10b981',
    [
      {
        label: '7. PANEL • BILLENTYŰPARANCSOK',
        text: 'Nyíl gombok / Space: Lapozás | F: Teljes képernyő | M: Olvasási mód váltás | + / -: Nagyítás | ESC: Vissza a könyvtárba.',
        bg: '#064e3b',
      },
      {
        label: '8. PANEL • DRAG & DROP',
        text: 'Húzz be bármilyen .cbr vagy .cbz fájlt a számítógépedről, vagy kattints a Google Drive gombra a saját gyűjteményedhez!',
        bg: '#065f46',
      },
      {
        label: '9. PANEL • FOLYTATÁS KÖVETKEZIK...',
        text: 'Jó olvasást kívánunk! Kattints a bal felső sarokban a Könyvtár gombra saját képregény megnyitásához.',
        bg: '#0f172a',
      },
    ]
  );

  const zipped = zipSync({
    '001_cover.jpg': page1,
    '002_page.jpg': page2,
    '003_page.jpg': page3,
  });

  return {
    buffer: zipped.buffer as ArrayBuffer,
    filename: 'Cyber-Budapest-2099-Demo.cbz',
  };
}
