import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Folder,
  ChevronRight,
  Search,
  RefreshCw,
  HardDrive,
  Users,
  Check,
  AlertCircle,
} from 'lucide-react';
import { GoogleDriveConfig } from '../types/comic';
import { browseAuthenticatedDriveFolders } from '../utils/googleDrive';

interface DriveFolderPickerModalProps {
  isOpen: boolean;
  config: GoogleDriveConfig;
  onClose: () => void;
  onSelectFolder: (folder: { id: string; name: string }) => void;
}

export const DriveFolderPickerModal: React.FC<DriveFolderPickerModalProps> = ({
  isOpen,
  config,
  onClose,
  onSelectFolder,
}) => {
  const [tab, setTab] = useState<'my-drive' | 'shared'>('my-drive');
  const [breadcrumbs, setBreadcrumbs] = useState<{ id: string; name: string }[]>([
    { id: 'root', name: 'Saját meghajtó' },
  ]);
  const [searchQuery, setSearchQuery] = useState('');
  const [folders, setFolders] = useState<{ id: string; name: string }[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentCrumb = breadcrumbs[breadcrumbs.length - 1];

  const loadFolders = useCallback(async () => {
    if (!isOpen) return;
    setIsLoading(true);
    setError(null);
    try {
      const results = await browseAuthenticatedDriveFolders(config, {
        parentId: tab === 'my-drive' ? currentCrumb.id : undefined,
        sharedWithMe: tab === 'shared' && breadcrumbs.length === 1,
        searchQuery: searchQuery.trim() || undefined,
      });
      setFolders(results);
    } catch (err: any) {
      setError(err?.message || 'Nem sikerült betölteni a Google Drive mappákat.');
    } finally {
      setIsLoading(false);
    }
  }, [isOpen, config, tab, currentCrumb.id, breadcrumbs.length, searchQuery]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      loadFolders();
    }, searchQuery.trim() ? 250 : 0);
    return () => clearTimeout(timer);
  }, [isOpen, loadFolders, searchQuery]);

  if (!isOpen) return null;

  const handleSwitchTab = (nextTab: 'my-drive' | 'shared') => {
    setTab(nextTab);
    setSearchQuery('');
    setBreadcrumbs([
      nextTab === 'my-drive'
        ? { id: 'root', name: 'Saját meghajtó' }
        : { id: 'shared-root', name: 'Velem megosztva' },
    ]);
  };

  const handleEnterFolder = (folder: { id: string; name: string }) => {
    setSearchQuery('');
    if (tab === 'shared' && breadcrumbs[0]?.id === 'shared-root' && breadcrumbs.length === 1) {
      setBreadcrumbs([breadcrumbs[0], folder]);
    } else {
      setBreadcrumbs((prev) => [...prev, folder]);
    }
  };

  const canAttachCurrentOpenFolder =
    !searchQuery.trim() &&
    !(tab === 'shared' && currentCrumb.id === 'shared-root');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#161925] border border-slate-300 dark:border-white/[0.14] rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#121520]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
              <Folder className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                Google Drive Mappa Kiválasztása
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Válaszd ki a képregényeidet tartalmazó főmappát (privát vagy megosztott)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs & Search */}
        <div className="px-6 py-3 bg-slate-100/75 dark:bg-[#0e1018] border-b border-slate-200 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 bg-white dark:bg-[#181b28] p-1 rounded-xl border border-slate-200 dark:border-white/10 shadow-sm">
            <button
              type="button"
              onClick={() => handleSwitchTab('my-drive')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                tab === 'my-drive'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Saját meghajtó</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('shared')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                tab === 'shared'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Velem megosztva</span>
            </button>
          </div>

          <div className="relative flex-1 sm:max-w-[230px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Mappa keresése név alapján..."
              className="app-input w-full pl-8 pr-3 py-1.5 rounded-xl text-xs"
            />
          </div>
        </div>

        {/* Breadcrumbs */}
        {!searchQuery.trim() && (
          <div className="px-6 py-2.5 bg-slate-50 dark:bg-[#141722] border-b border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center flex-wrap gap-1 text-xs">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => setBreadcrumbs((prev) => prev.slice(0, idx + 1))}
                      className={`px-2 py-0.5 rounded-lg transition ${
                        isLast
                          ? 'font-semibold text-indigo-700 bg-indigo-500/15 dark:text-sky-300 dark:bg-sky-500/15'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10'
                      }`}
                    >
                      {crumb.name}
                    </button>
                    {!isLast && (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-600" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            <button
              type="button"
              onClick={loadFolders}
              className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-white/10 transition"
              title="Frissítés"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isLoading ? 'animate-spin text-indigo-600 dark:text-sky-400' : ''
                }`}
              />
            </button>
          </div>
        )}

        {/* Folder List */}
        <div className="p-4 overflow-y-auto flex-1 min-h-[260px] space-y-1.5">
          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/40 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-500 dark:text-zinc-400 text-xs">
              <RefreshCw className="w-6 h-6 text-indigo-600 dark:text-sky-400 animate-spin" />
              <span>Google Drive mappák betöltése...</span>
            </div>
          ) : folders.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-500 dark:text-zinc-400 space-y-1">
              <p className="font-medium text-slate-700 dark:text-zinc-200">
                Nincs további almappa itt.
              </p>
              {canAttachCurrentOpenFolder && currentCrumb.id !== 'root' && (
                <p>
                  Az alábbi gombbal csatolhatod a jelenlegi ({currentCrumb.name}) mappát!
                </p>
              )}
            </div>
          ) : (
            folders.map((f) => (
              <div
                key={f.id}
                onClick={() => handleEnterFolder(f)}
                className="group cursor-pointer flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50 hover:bg-indigo-50/60 border border-slate-200 hover:border-indigo-400/60 dark:bg-[#1e2231] dark:hover:bg-[#262b3d] dark:border-white/10 dark:hover:border-sky-400/50 transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2 rounded-lg bg-indigo-500/12 text-indigo-600 dark:bg-sky-500/15 dark:text-sky-400 shrink-0">
                    <Folder className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-medium text-slate-800 group-hover:text-indigo-950 dark:text-zinc-200 dark:group-hover:text-white truncate">
                    {f.name}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectFolder(f);
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600/12 hover:bg-indigo-600 text-indigo-700 hover:text-white dark:bg-sky-600/20 dark:hover:bg-sky-600 dark:text-sky-300 dark:hover:text-white border border-indigo-500/25 dark:border-sky-500/30 text-xs font-semibold transition flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Csatolás</span>
                  </button>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-600 dark:text-zinc-500 dark:group-hover:text-sky-400" />
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-white/10 bg-slate-50/90 dark:bg-[#121520] flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-zinc-400 truncate">
            Kattints egy mappára a belépéshez, vagy nyomj a <strong>Csatolás</strong> gombra!
          </span>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-200/80 dark:text-zinc-300 dark:hover:bg-white/10 transition"
            >
              Mégse
            </button>

            {canAttachCurrentOpenFolder && currentCrumb.id !== 'root' && (
              <button
                type="button"
                onClick={() => {
                  onSelectFolder(currentCrumb);
                  onClose();
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25 transition flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>„{currentCrumb.name}” csatolása</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
