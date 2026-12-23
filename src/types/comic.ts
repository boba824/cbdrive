export type ReadingMode = 'single' | 'double-ltr' | 'double-rtl' | 'webtoon';

export type FitMode = 'height' | 'width' | 'original';

export interface ComicMetadata {
  title?: string;
  series?: string;
  number?: string;
  volume?: string;
  year?: number;
  writer?: string;
  penciller?: string;
  publisher?: string;
  genre?: string;
  language?: string;
  summary?: string;
  manga?: 'no' | 'yes' | 'rtl';
}

export interface FolderMetadataDocument {
  version: number;
  updatedAt?: string;
  folderDefaults?: Partial<ComicMetadata>;
  comics: Record<string, ComicMetadata>;
}

export interface ComicPage {
  name: string;
  url: string;
  blob: Blob;
  index: number;
}

export interface ComicItem {
  id: string; // 'local-filename-size' or 'drive-fileId' or 'demo-id'
  filename?: string;
  title: string;
  source: 'local' | 'drive' | 'demo';
  driveFileId?: string;
  parentFolderId?: string;
  size?: number;
  coverDataUrl?: string;
  totalPages: number;
  currentPage: number; // 0-indexed
  lastReadAt: number;
  format: 'CBR' | 'CBZ' | 'DEMO';
  metadata?: ComicMetadata;
}

export interface GoogleDriveConfig {
  clientId: string;
  apiKey: string;
  appId?: string;
}

export interface GoogleUserProfile {
  name?: string;
  email?: string;
  picture?: string;
}

export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
}

export interface SavedDriveFolder {
  id: string;
  name: string;
  url: string;
  addedAt: number;
}

export interface DriveFolderContents {
  folderId: string;
  folderName: string;
  metadataFileId?: string;
  folderMetadata?: FolderMetadataDocument;
  subfolders: { id: string; name: string }[];
  files: DriveFileMetadata[];
}
