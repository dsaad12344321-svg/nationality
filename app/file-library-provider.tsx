"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export type SharedFolderKind = "reservations" | "registration";
export type SharedFolderEntry = {
  path: string;
  relativePath: string;
  name: string;
  size: number;
  mtimeMs: number;
  rootPath?: string;
};
type FolderState = {
  path: string;
  entries: SharedFolderEntry[];
  loading: boolean;
  loaded: boolean;
  error: string;
};
type FileLibraryContextValue = {
  reservations: FolderState;
  registrations: FolderState;
  refreshFolder: (kind: SharedFolderKind, rootPath?: string) => Promise<SharedFolderEntry[]>;
  setFolderPath: (kind: SharedFolderKind, rootPath: string) => Promise<SharedFolderEntry[]>;
  setFolderFiles: (kind: SharedFolderKind, files: File[]) => SharedFolderEntry[];
  removeFolderFiles: (kind: SharedFolderKind, folderName: string) => Promise<number>;
  readBytes: (kind: SharedFolderKind, entry: SharedFolderEntry) => Promise<Uint8Array>;
  getFile: (kind: SharedFolderKind, entry: SharedFolderEntry) => Promise<File>;
  getFiles: (kind: SharedFolderKind, entries?: SharedFolderEntry[]) => Promise<File[]>;
  savePersistentFiles: (bucket: string, files: File[]) => Promise<void>;
  loadPersistentFiles: (bucket: string) => Promise<File[]>;
  clearPersistentFiles: (bucket: string) => Promise<void>;
};
const emptyFolder: FolderState = { path: "", entries: [], loading: false, loaded: false, error: "" };
const FileLibraryContext = createContext<FileLibraryContextValue | null>(null);

type StoredBrowserFile = { id: string; bucket: string; file: File; relativePath: string };
const FILE_DB_NAME = "nationality-browser-files-v1";
const FILE_STORE_NAME = "files";
let fileDbPromise: Promise<IDBDatabase> | null = null;
function openFileDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("التخزين الدائم غير متاح في هذا المتصفح."));
  if (!fileDbPromise) fileDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(FILE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILE_STORE_NAME)) {
        const store = db.createObjectStore(FILE_STORE_NAME, { keyPath: "id" });
        store.createIndex("bucket", "bucket", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("تعذر فتح قاعدة الملفات المحلية."));
  });
  return fileDbPromise;
}

export function FileLibraryProvider({ children }: { children: ReactNode }) {
  const [reservations, setReservations] = useState<FolderState>(emptyFolder);
  const [registrations, setRegistrations] = useState<FolderState>(emptyFolder);
  const folderStateRef = useRef({ reservations, registrations });
  useEffect(() => { folderStateRef.current = { reservations, registrations }; }, [reservations, registrations]);
  const browserFiles = useRef(new Map<string, File>());
  const byteCache = useRef(new Map<string, Uint8Array>());
  const cachedBytes = useRef(0);
  const maxCacheBytes = 256 * 1024 * 1024;
  const savePersistentFiles = useCallback(async (bucket: string, files: File[]) => {
    const db = await openFileDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FILE_STORE_NAME, "readwrite");
      const store = tx.objectStore(FILE_STORE_NAME);
      const index = store.index("bucket");
      const cursorRequest = index.openCursor(IDBKeyRange.only(bucket));
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (cursor) { cursor.delete(); cursor.continue(); }
        else {
          files.filter(file => file instanceof File).forEach((file, i) => {
            const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
            store.put({ id: bucket + "|" + relativePath + "|" + i, bucket, file, relativePath } satisfies StoredBrowserFile);
          });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("تعذر حفظ الملفات في المتصفح."));
      tx.onabort = () => reject(tx.error || new Error("تم إلغاء حفظ الملفات."));
    });
    try { await navigator.storage?.persist?.(); } catch { /* browser may deny persistent-storage permission */ }
  }, []);

  const loadPersistentFiles = useCallback(async (bucket: string) => {
    const db = await openFileDatabase();
    return new Promise<File[]>((resolve, reject) => {
      const tx = db.transaction(FILE_STORE_NAME, "readonly");
      const request = tx.objectStore(FILE_STORE_NAME).index("bucket").getAll(IDBKeyRange.only(bucket));
      request.onsuccess = () => resolve((request.result as StoredBrowserFile[]).map(item => {
        const file = item.file;
        try { Object.defineProperty(file, "webkitRelativePath", { configurable: true, value: item.relativePath }); } catch { /* File remains readable even without relative path */ }
        return file;
      }));
      request.onerror = () => reject(request.error || new Error("تعذر استعادة الملفات المحفوظة."));
    });
  }, []);

  const clearPersistentFiles = useCallback(async (bucket: string) => {
    const db = await openFileDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FILE_STORE_NAME, "readwrite");
      const request = tx.objectStore(FILE_STORE_NAME).index("bucket").openCursor(IDBKeyRange.only(bucket));
      request.onsuccess = () => { const cursor = request.result; if (cursor) { cursor.delete(); cursor.continue(); } };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("تعذر حذف الملفات المحفوظة."));
    });
  }, []);

  const updateFolder = useCallback((kind: SharedFolderKind, updater: (current: FolderState) => FolderState) => {
    (kind === "reservations" ? setReservations : setRegistrations)(updater);
  }, []);

  const setFolderFiles = useCallback((kind: SharedFolderKind, files: File[]) => {
    const prefix = kind + "|";
    const current = kind === "reservations" ? folderStateRef.current.reservations : folderStateRef.current.registrations;
    const merged = new Map<string, File>();
    for (const entry of current.entries) {
      const existing = browserFiles.current.get(prefix + entry.path);
      if (existing) merged.set(entry.path, existing);
    }
    for (const file of files.filter(item => item instanceof File)) {
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      merged.set(relativePath || file.name, file);
    }
    for (const key of [...browserFiles.current.keys()]) if (key.startsWith(prefix)) browserFiles.current.delete(key);
    const allFiles = [...merged.entries()];
    const entries = allFiles.map(([path, file]) => {
      browserFiles.current.set(prefix + path, file);
      return { path, relativePath: path, name: file.name, size: file.size, mtimeMs: file.lastModified, rootPath: "browser-session" };
    });
    void savePersistentFiles(kind === "reservations" ? "shared-reservations" : "shared-registration", allFiles.map(([, file]) => file)).catch(error => console.warn("تعذر حفظ الملفات المشتركة محليًا:", error));
    const folderLabel = allFiles.find(([path]) => path.includes("/"))?.[0].split("/")[0];
    const label = folderLabel || (entries.length ? "ملفات PDF محددة من المتصفح" : "");
    updateFolder(kind, () => ({ path: label, entries, loading: false, loaded: true, error: "" }));
    return entries;
  }, [updateFolder, savePersistentFiles]);

  const removeFolderFiles = useCallback(async (kind: SharedFolderKind, folderName: string) => {
    const prefix = kind + "|";
    const current = kind === "reservations" ? folderStateRef.current.reservations : folderStateRef.current.registrations;
    const kept = new Map<string, File>();
    let removed = 0;
    for (const entry of current.entries) {
      const rootName = entry.relativePath.includes("/") ? entry.relativePath.split("/")[0] : entry.relativePath;
      const file = browserFiles.current.get(prefix + entry.path);
      if (rootName === folderName) {
        removed++;
      } else if (file) {
        kept.set(entry.path, file);
      }
    }
    for (const key of [...browserFiles.current.keys()]) if (key.startsWith(prefix)) browserFiles.current.delete(key);
    const allFiles = [...kept.entries()];
    const entries = allFiles.map(([path, file]) => {
      browserFiles.current.set(prefix + path, file);
      return { path, relativePath: path, name: file.name, size: file.size, mtimeMs: file.lastModified, rootPath: "browser-session" };
    });
    await savePersistentFiles(kind === "reservations" ? "shared-reservations" : "shared-registration", allFiles.map(([, file]) => file));
    const folderNames = [...new Set(entries.map(entry => entry.relativePath.includes("/") ? entry.relativePath.split("/")[0] : "ملفات بدون مجلد"))];
    updateFolder(kind, () => ({ path: folderNames.join("، "), entries, loading: false, loaded: true, error: "" }));
    return removed;
  }, [updateFolder, savePersistentFiles]);

  const refreshFolder = useCallback(async (kind: SharedFolderKind, requestedPath?: string) => {
    if (!window.desktopBridge) {
      const current = kind === "reservations" ? folderStateRef.current.reservations : folderStateRef.current.registrations;
      if (requestedPath || !current.loaded) {
        updateFolder(kind, value => ({ ...value, loading: false, loaded: true, error: current.entries.length ? "" : "اختر مجلدًا أو ملفات من جهازك لبدء الفهرسة." }));
      }
      return current.entries;
    }
    updateFolder(kind, current => ({ ...current, loading: true, error: "" }));
    try {
      const rootPath = requestedPath || (kind === "reservations"
        ? await window.desktopBridge.getSavedFolderPath()
        : await window.desktopBridge.getSavedRCExtractorFolderPath());
      if (!rootPath) {
        updateFolder(kind, () => ({ ...emptyFolder, loaded: true }));
        return [];
      }
      const listedEntries = await window.desktopBridge.listFolderFiles(rootPath);
      const entries = listedEntries.map(entry => ({ ...entry, rootPath }));
      updateFolder(kind, () => ({ path: rootPath, entries, loading: false, loaded: true, error: "" }));
      return entries;
    } catch (error) {
      const message = error instanceof Error ? error.message : "تعذر فحص المجلد.";
      updateFolder(kind, current => ({ ...current, loading: false, loaded: true, error: message }));
      throw error;
    } finally {
      updateFolder(kind, current => ({ ...current, loading: false }));
    }
  }, [updateFolder]);

  const setFolderPath = useCallback(async (kind: SharedFolderKind, rootPath: string) => {
    if (!window.desktopBridge) throw new Error("في المتصفح اختر المجلد من زر اختيار الملفات بدلًا من إدخال مسار Windows.");
    if (kind === "reservations") await window.desktopBridge.saveFolderPath(rootPath);
    else await window.desktopBridge.saveRCExtractorFolderPath(rootPath);
    return refreshFolder(kind, rootPath);
  }, [refreshFolder]);

  const readBytes = useCallback(async (kind: SharedFolderKind, entry: SharedFolderEntry) => {
    const key = kind + "|" + entry.path + "|" + entry.size + "|" + entry.mtimeMs;
    const cached = byteCache.current.get(key);
    if (cached) return cached.slice();
    let bytes: Uint8Array;
    if (window.desktopBridge) {
      const folder = kind === "reservations" ? reservations : registrations;
      const rootPath = entry.rootPath || folder.path;
      if (!rootPath) throw new Error("المجلد غير متاح حاليًا.");
      bytes = new Uint8Array(await window.desktopBridge.readFile(rootPath, entry.path));
    } else {
      const file = browserFiles.current.get(kind + "|" + entry.path);
      if (!file) throw new Error("انتهت جلسة الملفات. أعد اختيار المجلد أو الملفات من جهازك.");
      bytes = new Uint8Array(await file.arrayBuffer());
    }
    if (bytes.byteLength <= maxCacheBytes) {
      while (cachedBytes.current + bytes.byteLength > maxCacheBytes && byteCache.current.size) {
        const oldestKey = byteCache.current.keys().next().value as string | undefined;
        if (!oldestKey) break;
        const oldest = byteCache.current.get(oldestKey);
        if (oldest) cachedBytes.current -= oldest.byteLength;
        byteCache.current.delete(oldestKey);
      }
      byteCache.current.set(key, bytes);
      cachedBytes.current += bytes.byteLength;
    }
    return bytes.slice();
  }, [reservations, registrations]);

  const getFile = useCallback(async (kind: SharedFolderKind, entry: SharedFolderEntry) => {
    const bytes = await readBytes(kind, entry);
    return new File([bytes.buffer as ArrayBuffer], entry.name, { lastModified: entry.mtimeMs });
  }, [readBytes]);
  const getFiles = useCallback(async (kind: SharedFolderKind, selectedEntries?: SharedFolderEntry[]) => {
    const folder = kind === "reservations" ? reservations : registrations;
    return Promise.all((selectedEntries || folder.entries).map(entry => getFile(kind, entry)));
  }, [reservations, registrations, getFile]);

  useEffect(() => {
    if (window.desktopBridge) return;
    let cancelled = false;
    void Promise.all([
      loadPersistentFiles("shared-reservations"),
      loadPersistentFiles("shared-registration"),
    ]).then(([reservationFiles, registrationFiles]) => {
      if (cancelled) return;
      for (const [kind, files] of [["reservations", reservationFiles], ["registration", registrationFiles]] as const) {
        const prefix = kind + "|";
        for (const key of [...browserFiles.current.keys()]) if (key.startsWith(prefix)) browserFiles.current.delete(key);
        const entries = files.map(file => {
          const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
          browserFiles.current.set(prefix + relativePath, file);
          return { path: relativePath, relativePath, name: file.name, size: file.size, mtimeMs: file.lastModified, rootPath: "browser-persistent" };
        });
        const label = entries[0]?.relativePath.split("/")[0] || "";
        updateFolder(kind, () => ({ path: label, entries, loading: false, loaded: true, error: "" }));
      }
    }).catch(error => {
      if (!cancelled) console.warn("تعذرت استعادة الملفات المحفوظة:", error);
    });
    return () => { cancelled = true; };
  }, [loadPersistentFiles, updateFolder]);

  useEffect(() => {
    if (!window.desktopBridge) return;
    void Promise.all([
      refreshFolder("reservations").catch(() => []),
      refreshFolder("registration").catch(() => []),
    ]);
  }, [refreshFolder]);

  const value = useMemo(() => ({ reservations, registrations, refreshFolder, setFolderPath, setFolderFiles, removeFolderFiles, readBytes, getFile, getFiles, savePersistentFiles, loadPersistentFiles, clearPersistentFiles }),
    [reservations, registrations, refreshFolder, setFolderPath, setFolderFiles, removeFolderFiles, readBytes, getFile, getFiles, savePersistentFiles, loadPersistentFiles, clearPersistentFiles]);
  return <FileLibraryContext.Provider value={value}>{children}</FileLibraryContext.Provider>;
}
export function useFileLibrary() {
  const value = useContext(FileLibraryContext);
  if (!value) throw new Error("useFileLibrary must be used inside FileLibraryProvider");
  return value;
}
