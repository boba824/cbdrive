import React, { useState, useEffect } from 'react';
import {
  X,
  FileJson,
  CloudUpload,
  Download,
  Save,
  Sparkles,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { ComicMetadata } from '../types/comic';

export interface EditingComicTarget {
  cacheKey: string;
  filename: string;
  source: 'drive' | 'local' | 'demo';
  driveFolderId?: string;
  driveMetadataFileId?: string;
  hasLocalDirHandle?: boolean;
  embeddedXmlMeta?: ComicMetadata;
  folderMasterMeta?: ComicMetadata;
  initialMergedMeta?: ComicMetadata;
}

interface MetadataEditorModalProps {
  target: EditingComicTarget | null;
  hasGoogleClientId: boolean;
  onClose: () => void;
  onSaveLocalAndDisk: (target: EditingComicTarget, updated: ComicMetadata) => Promise<void>;
  onSaveToGoogleDrive: (target: EditingComicTarget, updated: ComicMetadata) => Promise<void>;
  onDownloadMetadataJson: (target: EditingComicTarget, updated: ComicMetadata) => void;
}

export const MetadataEditorModal: React.FC<MetadataEditorModalProps> = ({
  target,
  hasGoogleClientId,
  onClose,
  onSaveLocalAndDisk,
  onSaveToGoogleDrive,
  onDownloadMetadataJson,
}) => {
  const [title, setTitle] = useState('');
  const [series, setSeries] = useState('');
  const [number, setNumber] = useState('');
  const [year, setYear] = useState('');
  const [writer, setWriter] = useState('');
  const [penciller, setPenciller] = useState('');
  const [publisher, setPublisher] = useState('');
  const [genre, setGenre] = useState('');
  const [language, setLanguage] = useState('');
  const [manga, setManga] = useState<'no' | 'yes' | 'rtl'>('no');
  const [summary, setSummary] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!target) return;
    const m = target.initialMergedMeta || {};
    setTitle(m.title || '');
    setSeries(m.series || '');
    setNumber(m.number || '');
    setYear(m.year ? String(m.year) : '');
    setWriter(m.writer || '');
    setPenciller(m.penciller || '');
    setPublisher(m.publisher || '');
    setGenre(m.genre || '');
    setLanguage(m.language || '');
    setManga(m.manga || 'no');
    setSummary(m.summary || '');
    setStatusMsg(null);
  }, [target]);

  if (!target) return null;

  const buildMetadataObject = (): ComicMetadata => {
    const parsedYear = year.trim() && /^\d{4}$/.test(year.trim()) ? Number(year.trim()) : undefined;
    return {
      title: title.trim() || undefined,
      series: series.trim() || undefined,
      number: number.trim() || undefined,
      year: parsedYear,
      writer: writer.trim() || undefined,
      penciller: penciller.trim() || undefined,
      publisher: publisher.trim() || undefined,
      genre: genre.trim() || undefined,
      language: language.trim() || undefined,
      manga: manga !== 'no' ? manga : undefined,
      summary: summary.trim() || undefined,
    };
  };

  const handleSaveLocal = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setStatusMsg(null);
    try {
      await onSaveLocalAndDisk(target, buildMetadataObject());
      setStatusMsg({
        type: 'ok',
        text: target.hasLocalDirHandle
          ? 'Elmentve az alkalmazásba és a helyi mappa metadata.json fájljába!'
          : 'Elmentve! (A Drive mappához letöltheted vagy szinkronizálhatod a metadata.json fájlt.)',
      });
    } catch (err: any) {
      setStatusMsg({ type: 'err', text: err?.message || 'Mentési hiba történt.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveDrive = async () => {
    setIsSaving(true);
    setStatusMsg(null);
    try {
      await onSaveToGoogleDrive(target, buildMetadataObject());
      setStatusMsg({
        type: 'ok',
        text: 'Sikeresen elmentve közvetlenül a Google Drive mappa metadata.json fájljába!',
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'err',
        text: err?.message || 'Nem sikerült menteni a Google Drive-ra.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-900/95">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 shrink-0">
              <FileJson className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-white truncate">
                Metaadatok Szerkesztése
              </h2>
              <p className="text-xs text-slate-400 truncate">
                Fájl: <code className="text-sky-300">{target.filename}</code>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Source Priority Indicator */}
        <div className="px-6 py-2.5 bg-slate-950/70 border-b border-slate-800/80 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-slate-400">Felismert források:</span>
          {target.embeddedXmlMeta ? (
            <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
              Belső ComicInfo.xml ✓
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-500">
              Nincs belső ComicInfo.xml
            </span>
          )}
          {target.folderMasterMeta ? (
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
              Külső metadata.json (MASTER) ✓
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-400">
              Új metadata.json bejegyzés
            </span>
          )}
        </div>

        {/* Form Body */}
        <form
          id="comic-metadata-form"
          onSubmit={handleSaveLocal}
          className="p-6 overflow-y-auto space-y-4 text-sm"
        >
          {statusMsg && (
            <div
              className={`p-3 rounded-xl border flex items-center gap-2.5 text-xs ${
                statusMsg.type === 'ok'
                  ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
              }`}
            >
              {statusMsg.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Epizód / Képregény Címe (Title)
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="pl. A Baglyok Bírósága"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Sorozat (Series)
              </label>
              <input
                type="text"
                value={series}
                onChange={(e) => setSeries(e.target.value)}
                placeholder="pl. Batman"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Lapszám (#)
                </label>
                <input
                  type="text"
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                  placeholder="pl. 1"
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Kiadás éve
                </label>
                <input
                  type="text"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  placeholder="pl. 1989"
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Író (Writer)
              </label>
              <input
                type="text"
                value={writer}
                onChange={(e) => setWriter(e.target.value)}
                placeholder="pl. Scott Snyder"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Rajzoló (Penciller)
              </label>
              <input
                type="text"
                value={penciller}
                onChange={(e) => setPenciller(e.target.value)}
                placeholder="pl. Greg Capullo"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Kiadó (Publisher)
              </label>
              <input
                type="text"
                value={publisher}
                onChange={(e) => setPublisher(e.target.value)}
                placeholder="pl. DC Comics / Kingpin"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Műfaj (Genre)
                </label>
                <input
                  type="text"
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  placeholder="pl. Szuperhős"
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Nyelv (ISO)
                </label>
                <input
                  type="text"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  placeholder="pl. hu"
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Olvasási irány / Manga mód
              </label>
              <select
                value={manga}
                onChange={(e) => setManga(e.target.value as 'no' | 'yes' | 'rtl')}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white focus:outline-none focus:border-sky-500"
              >
                <option value="no">Hagyományos nyugati képregény (Balról jobbra)</option>
                <option value="rtl">Manga — Jobbról balra (Automatikus RTL mód)</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Tartalomleírás / Fülszöveg (Summary)
              </label>
              <textarea
                rows={3}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Rövid ismertető a történetről..."
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500 resize-y"
              />
            </div>
          </div>

          {target.embeddedXmlMeta && (
            <button
              type="button"
              onClick={() => {
                const xml = target.embeddedXmlMeta!;
                if (xml.title) setTitle(xml.title);
                if (xml.series) setSeries(xml.series);
                if (xml.number) setNumber(xml.number);
                if (xml.year) setYear(String(xml.year));
                if (xml.writer) setWriter(xml.writer);
                if (xml.penciller) setPenciller(xml.penciller);
                if (xml.publisher) setPublisher(xml.publisher);
                if (xml.genre) setGenre(xml.genre);
                if (xml.language) setLanguage(xml.language);
                if (xml.manga) setManga(xml.manga);
                if (xml.summary) setSummary(xml.summary);
              }}
              className="inline-flex items-center gap-1.5 text-xs text-indigo-400 hover:underline"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Mezők visszaállítása a belső ComicInfo.xml alapján
            </button>
          )}
        </form>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-6 py-4 border-t border-slate-800 bg-slate-900/95">
          <button
            type="button"
            onClick={() => onDownloadMetadataJson(target, buildMetadataObject())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition"
            title="A mappa teljes, frissített metadata.json fájljának letöltése"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" />
            <span>metadata.json letöltése</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {target.driveFolderId && (
              <button
                type="button"
                disabled={isSaving}
                onClick={handleSaveDrive}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold shadow-lg shadow-sky-600/20 transition"
                title={
                  hasGoogleClientId
                    ? 'Közvetlen írás a Google Drive mappában lévő metadata.json fájlba'
                    : 'Google OAuth Client ID szükséges a közvetlen Drive íráshoz'
                }
              >
                <CloudUpload className="w-4 h-4" />
                <span>Mentés Drive-ra</span>
              </button>
            )}

            <button
              type="submit"
              form="comic-metadata-form"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold shadow-lg shadow-indigo-600/25 transition"
            >
              <Save className="w-4 h-4" />
              <span>{target.hasLocalDirHandle ? 'Mentés Mappába' : 'Mentés Helyben'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
