import React, { useEffect, useState } from 'react';
import { X, Key, Cloud, ExternalLink, CheckCircle2, Info, LogIn } from 'lucide-react';
import { GoogleDriveConfig } from '../types/comic';

interface DriveConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: GoogleDriveConfig;
  onSave: (newConfig: GoogleDriveConfig, signInImmediately?: boolean) => void;
}

export const DriveConfigModal: React.FC<DriveConfigModalProps> = ({
  isOpen,
  onClose,
  config,
  onSave,
}) => {
  const [clientId, setClientId] = useState(config.clientId);
  const [activeTab, setActiveTab] = useState<'credentials' | 'guide'>('credentials');

  useEffect(() => {
    if (isOpen) {
      setClientId(config.clientId || '');
    }
  }, [isOpen, config.clientId]);

  if (!isOpen) return null;

  const currentOrigin = window.location.origin;
  const currentRedirectUri = window.location.origin + window.location.pathname;
  const trimmedId = clientId.trim();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      ...config,
      clientId: trimmedId,
    });
    onClose();
  };

  const handleSaveAndSignIn = () => {
    if (!trimmedId) return;
    onSave(
      {
        ...config,
        clientId: trimmedId,
      },
      true
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#161925] border border-slate-300 dark:border-white/[0.14] rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#121520]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Opcionális Google OAuth Beállítás (Haladó)
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Megosztott Drive mappákhoz nem szükséges — csak privát mappákhoz és közvetlen Drive-íráshoz
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 dark:border-white/10 bg-slate-100/70 dark:bg-[#0e1018] px-6">
          <button
            type="button"
            onClick={() => setActiveTab('credentials')}
            className={`py-3 px-4 text-sm font-medium border-b-2 transition ${
              activeTab === 'credentials'
                ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            Opcionális Client ID
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('guide')}
            className={`py-3 px-4 text-sm font-medium border-b-2 transition ${
              activeTab === 'guide'
                ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            Útmutató (ha privát mappát használnál)
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-5">
          {activeTab === 'credentials' ? (
            <form id="drive-config-form" onSubmit={handleSubmit} className="space-y-4">
              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/30 flex gap-3 text-xs text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <strong>Megosztott Google Drive mappákhoz nincs szükség Client ID-ra!</strong> Ha a
                  mappád megosztása <em>„A link birtokában bárki (Olvasó)”</em>, egyszerűen zárd be
                  ezt az ablakot, és illeszd be a mappa linkjét a főoldalon!
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-500/30 flex gap-3 text-xs text-indigo-900 dark:text-indigo-200">
                <Info className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                <div>
                  <strong>Mit ad pluszban a Client ID?</strong> Google-bejelentkezés után közvetlenül
                  tallózhatod a nem megosztott (privát) saját Drive mappáidat is, és egy kattintással
                  visszaírhatod a szerkesztett <code>metadata.json</code> fájlt a Google Drive-ra.
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 dark:text-zinc-200 mb-1.5">
                  OAuth 2.0 Client ID{' '}
                  <span className="text-slate-400 dark:text-zinc-500 font-normal">
                    (opcionális)
                  </span>
                </label>
                <div className="relative">
                  <Key className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    placeholder="pl. 1234567890-abcdefg.apps.googleusercontent.com (üresen hagyható)"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="app-input w-full pl-10 pr-4 py-2.5 rounded-xl text-sm"
                  />
                </div>
              </div>
            </form>
          ) : (
            <div className="space-y-4 text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0e1018] border border-slate-200 dark:border-white/10 space-y-3">
                <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  Ingyenes Google OAuth Client ID létrehozása (API Key nélkül)
                </h3>
                <ol className="list-decimal list-inside space-y-2.5 text-xs text-slate-600 dark:text-zinc-300">
                  <li>
                    Nyisd meg a{' '}
                    <a
                      href="https://console.cloud.google.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-indigo-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1 font-medium"
                    >
                      Google Cloud Console-t <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    és hozz létre egy új projektet (pl. <strong>CBdrive</strong>).
                  </li>
                  <li>
                    Az <strong>APIs &amp; Services &rarr; Library</strong> menüben kapcsold be a{' '}
                    <strong>Google Drive API</strong>-t.
                  </li>
                  <li>
                    Az <strong>OAuth consent screen</strong> alatt válaszd az{' '}
                    <strong>External</strong> módot, add meg az alkalmazás nevét (<em>CBdrive</em>)
                    és az e-mail címedet (a <em>Test users</em> listához add hozzá magadat, vagy
                    nyomj a <em>Publish App</em> gombra).
                  </li>
                  <li>
                    A <strong>Credentials &rarr; + Create Credentials &rarr; OAuth client ID</strong>{' '}
                    alatt válaszd a <strong>Web application</strong> típust:
                    <div className="mt-2 space-y-2 pl-4">
                      <div>
                        <span className="text-slate-500 dark:text-zinc-400 block mb-1">
                          Authorized JavaScript origins:
                        </span>
                        <div className="p-2 bg-white dark:bg-[#161925] border border-slate-300 dark:border-white/15 rounded-lg font-mono text-xs text-emerald-700 dark:text-emerald-300 select-all">
                          {currentOrigin}
                        </div>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-zinc-400 block mb-1">
                          Authorized redirect URIs (az átirányításos OAuth belépéshez):
                        </span>
                        <div className="p-2 bg-white dark:bg-[#161925] border border-slate-300 dark:border-white/15 rounded-lg font-mono text-xs text-emerald-700 dark:text-emerald-300 select-all">
                          {currentRedirectUri}
                        </div>
                      </div>
                    </div>
                  </li>
                </ol>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 px-6 py-4 border-t border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#121520]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-200/80 dark:text-zinc-300 dark:hover:bg-white/10 transition"
          >
            Mégse
          </button>
          {activeTab === 'credentials' ? (
            <>
              <button
                type="submit"
                form="drive-config-form"
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-slate-200 hover:bg-slate-300 text-slate-900 dark:bg-white/10 dark:hover:bg-white/15 dark:text-white transition"
              >
                Mentés
              </button>
              {trimmedId && (
                <button
                  type="button"
                  onClick={handleSaveAndSignIn}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25 transition"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Mentés és Google-belépés</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('credentials')}
              className="px-5 py-2 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition"
            >
              Vissza a Beviteli Mezőhöz
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
