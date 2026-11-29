import React, { useState } from 'react';
import { X, Key, Cloud, ExternalLink, CheckCircle2, Info } from 'lucide-react';
import { GoogleDriveConfig } from '../types/comic';

interface DriveConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: GoogleDriveConfig;
  onSave: (newConfig: GoogleDriveConfig) => void;
}

export const DriveConfigModal: React.FC<DriveConfigModalProps> = ({
  isOpen,
  onClose,
  config,
  onSave,
}) => {
  const [clientId, setClientId] = useState(config.clientId);
  const [apiKey, setApiKey] = useState(config.apiKey);
  const [appId, setAppId] = useState(config.appId || '');
  const [activeTab, setActiveTab] = useState<'credentials' | 'guide'>('credentials');

  if (!isOpen) return null;

  const currentOrigin = window.location.origin;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      clientId: clientId.trim(),
      apiKey: apiKey.trim(),
      appId: appId.trim(),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-900/90">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-500/20 text-indigo-400">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">
                Google Drive Integráció Beállítása
              </h2>
              <p className="text-xs text-slate-400">
                Csatlakoztasd saját Google Cloud OAuth2 alkalmazásodat a Drive megnyitáshoz
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-800 bg-slate-950/40 px-6">
          <button
            type="button"
            onClick={() => setActiveTab('credentials')}
            className={`py-3 px-4 text-sm font-medium border-b-2 transition ${
              activeTab === 'credentials'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            API Kulcsok Megadása
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('guide')}
            className={`py-3 px-4 text-sm font-medium border-b-2 transition ${
              activeTab === 'guide'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Útmutató: Hogyan csatold a Google Drive-ba?
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-5">
          {activeTab === 'credentials' ? (
            <form id="drive-config-form" onSubmit={handleSubmit} className="space-y-4">
              <div className="p-3.5 rounded-xl bg-indigo-950/40 border border-indigo-500/30 flex gap-3 text-xs text-indigo-200">
                <Info className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
                <div>
                  A Google Drive böngészéshez és a Drive felületéről történő közvetlen megnyitáshoz
                  mindössze egy <strong>Google OAuth 2.0 Client ID</strong> szükséges. Az adatok
                  kizárólag a saját böngésződben (LocalStorage) tárolódnak.
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-200 mb-1.5">
                  OAuth 2.0 Client ID <span className="text-rose-400">*</span>
                </label>
                <div className="relative">
                  <Key className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    placeholder="pl. 1234567890-abcdefg.apps.googleusercontent.com"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Kötelező a Google bejelentkezéshez, a Drive képregény-mappa szkenneléshez és a
                  &quot;Megnyitás ezzel&quot; funkcióhoz.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-200 mb-1.5">
                  Google API Key <span className="text-slate-500 font-normal">(Opcionális)</span>
                </label>
                <input
                  type="text"
                  placeholder="pl. AIzaSyA1B2C3D4..."
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="w-full px-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
                <p className="text-xs text-slate-400 mt-1">
                  Csak a hivatalos Google Picker felugró fájlválasztó ablakhoz szükséges. Enélkül is
                  működik a beépített Drive Képregény Böngésző!
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-200 mb-1.5">
                  Google Cloud Project Number / App ID{' '}
                  <span className="text-slate-500 font-normal">(Opcionális)</span>
                </label>
                <input
                  type="text"
                  placeholder="pl. 1234567890"
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  className="w-full px-4 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </form>
          ) : (
            <div className="space-y-4 text-sm text-slate-300 leading-relaxed">
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <h3 className="font-semibold text-white flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  1. Google Cloud Projekt &amp; OAuth Client ID létrehozása
                </h3>
                <ol className="list-decimal list-inside space-y-2 text-xs text-slate-300">
                  <li>
                    Nyisd meg a{' '}
                    <a
                      href="https://console.cloud.google.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-indigo-400 hover:underline inline-flex items-center gap-1"
                    >
                      Google Cloud Console-t <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    és hozz létre egy új projektet.
                  </li>
                  <li>
                    Az <strong>APIs &amp; Services &rarr; Library</strong> menüben kapcsold be a{' '}
                    <strong>Google Drive API</strong>-t (és opcionálisan a{' '}
                    <strong>Google Picker API</strong>-t).
                  </li>
                  <li>
                    Az <strong>OAuth consent screen</strong> alatt állítsd be az alkalmazás nevét
                    (pl. <em>DriveComic Reader</em>), és add hozzá a{' '}
                    <code className="px-1.5 py-0.5 bg-slate-800 rounded text-indigo-300">
                      .../auth/drive.readonly
                    </code>{' '}
                    és{' '}
                    <code className="px-1.5 py-0.5 bg-slate-800 rounded text-indigo-300">
                      .../auth/drive.install
                    </code>{' '}
                    jogosultságokat (Scopes).
                  </li>
                  <li>
                    A <strong>Credentials &rarr; Create Credentials &rarr; OAuth client ID</strong>{' '}
                    alatt válaszd a <strong>Web application</strong> típust, és az{' '}
                    <strong>Authorized JavaScript origins</strong>-hez add hozzá ezt az URL-t:
                    <div className="mt-1.5 p-2 bg-slate-900 border border-slate-700 rounded font-mono text-xs text-emerald-300 select-all">
                      {currentOrigin}
                    </div>
                  </li>
                </ol>
              </div>

              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <h3 className="font-semibold text-white flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  2. Csatolás a Google Drive &quot;Megnyitás ezzel&quot; (Open with) menüjébe
                </h3>
                <ol className="list-decimal list-inside space-y-2 text-xs text-slate-300">
                  <li>
                    A Google Cloud Console-ban menj a{' '}
                    <strong>Google Drive API &rarr; Drive UI Integration</strong> fülre.
                  </li>
                  <li>
                    Az <strong>Open URL</strong> mezőbe írd be az alkalmazásod címét:
                    <div className="mt-1.5 p-2 bg-slate-900 border border-slate-700 rounded font-mono text-xs text-emerald-300 select-all">
                      {currentOrigin}/
                    </div>
                  </li>
                  <li>
                    A <strong>Default File Extensions</strong> mezőhöz add hozzá:{' '}
                    <code className="px-1.5 py-0.5 bg-slate-800 rounded text-amber-300">cbr</code>,{' '}
                    <code className="px-1.5 py-0.5 bg-slate-800 rounded text-amber-300">cbz</code>
                  </li>
                  <li>
                    A <strong>Default MIME Types</strong> mezőhöz add hozzá:{' '}
                    <code className="px-1.5 py-0.5 bg-slate-800 rounded text-amber-300">
                      application/vnd.comicbook-rar
                    </code>
                    ,{' '}
                    <code className="px-1.5 py-0.5 bg-slate-800 rounded text-amber-300">
                      application/vnd.comicbook+zip
                    </code>
                    ,{' '}
                    <code className="px-1.5 py-0.5 bg-slate-800 rounded text-amber-300">
                      application/x-cbr
                    </code>
                  </li>
                  <li>
                    Ezután a Google Drive-ban bármelyik <code>.cbr</code> vagy <code>.cbz</code>{' '}
                    fájlra jobb klikkelve a <strong>Megnyitás ezzel</strong> menüben megjelenik a
                    saját olvasód, amely automatikusan megnyitja a kiválasztott képregényt!
                  </li>
                </ol>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-800 bg-slate-900/90">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-medium text-slate-300 hover:bg-slate-800 transition"
          >
            Mégse
          </button>
          {activeTab === 'credentials' ? (
            <button
              type="submit"
              form="drive-config-form"
              className="px-5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/30 transition"
            >
              Beállítások Mentése
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('credentials')}
              className="px-5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition"
            >
              Vissza a Kulcsokhoz
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
