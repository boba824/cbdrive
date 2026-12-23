# CBdrive

Comic Book reader for CBR & CBZ files, with local and shared Google Drive folder support.

Képregényolvasó **CBR (RAR4/RAR5)** és **CBZ (ZIP)** támogatással, helyi és megosztott Google Drive mappa kezeléssel, automatikus borító-előnézettel és szerkeszthető metaadatokkal.

## Főbb Funkciók

- **100% Böngészőn belüli CBR & CBZ kicsomagolás:** WebAssembly (`node-unrar-js` + `fflate`) segítségével, automatikus magic-byte formátumfelismeréssel.
- **Megosztott Google Drive Mappa & Fájl kezelés (0 beállítással, helyben és GitHub Pages-en is):**
  - Elég egyszer megosztani a fő (root) képregényes mappát olvasási joggal — a `CBdrive` elmenti a mappát, kezeli az almappákat (*breadcrumbs* és rekurzív kibontás), és automatikusan frissít fülváltáskor.
  - Statikus hosztoláson (pl. GitHub Pages) is működik böngészős CORS-letöltéssel és automatikus mappalista-lekéréssel.
  - Opcionális Google OAuth belépés (1 kattintásos *„Mentés és Google-belépés”* beállítás) privát fájlok eléréséhez, Google Pickerhez és közvetlen felhő mentéshez.
- **Borítóra épített letöltésjelző & megszakítás:** Letöltés közben közvetlenül a kattintott képregény borítóján jelenik meg a körkörös folyamatjelző százalékkal, MB-számlálóval és **Megszakítás** gombbal; egyszerre csak egy letöltés futhat.
- **Modern UI, Világos / Sötét mód & összecsukható panelek:**
  - Új, letisztult alkalmazáslogó és faviconok.
  - Váltható **Light Mode / Dark Mode** téma, ahol sötét módban a palaszürke háttér határozottan elkülönül a sötét grafitszürke ablakoktól és kártyáktól.
  - A *„Helyi Fájlok & Szinkronizált Mappák”* és a *„Megosztott Google Drive Mappa & Fájl”* panelek alapértelmezetten összecsukva jelennek meg, így több hely marad a képregényeknek.
- **Okos `HTTP 206 Range` Borító-előnézet:** A teljes 20–50 MB-os archívum letöltése helyett csak az első ~1,5 MB szeletet kéri le a látható kártyákhoz, és örökre eltárolja `IndexedDB`-ben.
- **5-elemű Horizontális Polc elrendezés:** Mappánként 5 képregény jelenik meg egymás mellett, közvetlenül alattuk horizontális görgetősávval és léptető gombokkal.
- **Metaadat Kezelés & Szerkesztő (`ComicInfo.xml` + `metadata.json` Master):**
  - Automatikusan kiolvassa a belső `ComicInfo.xml` adatokat és a mappában lévő külső `metadata.json` fájlt (utóbbi a *master*).
  - Alkalmazáson belüli Metaadat Szerkesztő helyi mentéssel, közvetlen helyi mappa írással, Google Drive írással és 1 kattintásos `metadata.json` exporttal.
- **Olvasó funkciók:** Egyoldalas, Kétoldalas (LTR), Manga (RTL) és Webtoon módok, nagyítás szabad egérrel húzható (*grab-to-pan*) mozgatással, valamint automatikus olvasási pozíció mentés.

## Fejlesztés és Build

```bash
npm install
npm run dev
```

Éles build (pl. GitHub Pages / Vercel / statikus hosztoláshoz):

```bash
npm run build
```
