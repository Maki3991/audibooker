import {
  BarChart3,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  FastForward,
  FileAudio,
  FolderOpen,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Rewind,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
} from "lucide-react";
import { type CSSProperties, type ChangeEvent, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import ThemeControl from "./ThemeControl";
import VolumeControl from "./VolumeControl";

type TrackMeta = {
  id: string;
  name: string;
  path: string;
  size: number;
  lastModified: number;
  duration?: number;
};

type BookMeta = {
  id: string;
  title: string;
  importedAt: string;
  tracks: TrackMeta[];
};

type TrackProgress = {
  currentTime: number;
  duration?: number;
  completed?: boolean;
  updatedAt: string;
};

type BookProgress = {
  currentTrackId?: string;
  tracks: Record<string, TrackProgress>;
};

type AudioBookmark = {
  bookId: string;
  trackId: string;
  timeSeconds: number;
  createdAt: string;
};

type TrackStats = {
  name: string;
  seconds: number;
};

type BookStats = {
  title: string;
  seconds: number;
  tracks: Record<string, TrackStats>;
};

type DayStats = {
  seconds: number;
  books: Record<string, BookStats>;
};

type Checklist = Record<string, boolean>;

type SavedState = {
  books: BookMeta[];
  progress: Record<string, BookProgress>;
  bookmarks: AudioBookmark[];
  stats: Record<string, DayStats>;
  checklist: Checklist;
  lastBookId?: string;
  playbackRate: number;
};

type SessionFiles = Record<string, File>;

type AudioSource = {
  bookId: string;
  trackId: string;
  file: File;
  url: string;
};

type DataBackup = {
  app: "Audibooker";
  version: 1;
  exportedAt: string;
  state: SavedState;
};

type ImportScanResult = {
  rootTitle: string;
  audioFiles: File[];
  ignoredFileCount: number;
  ignoredFolders: string[];
};

type ImportEntry = {
  file: File;
  path: string;
  relativeParts: string[];
};

type ImportGroup = {
  title: string;
  entries: ImportEntry[];
};

type ImportPlan = {
  rootTitle: string;
  entries: ImportEntry[];
  directEntries: ImportEntry[];
  childGroups: ImportGroup[];
  ignoredFileCount: number;
  ignoredFolders: string[];
  directoryHandle?: any;
};

type ImportPlanMode = "single" | "split" | "root-only";

const STORAGE_KEY = "audibooker-lab-state-v1";
const HANDLE_DB_NAME = "audibooker-handles";
const HANDLE_STORE_NAME = "handles";
const LAST_DIRECTORY_HANDLE_KEY = "last-directory";
const BOOK_DIRECTORY_HANDLE_PREFIX = "book-directory:";

const AUDIO_EXTENSIONS = new Set(["mp3", "m4a", "m4b", "aac", "flac", "wav", "ogg", "opus", "webm"]);
const DATA_BACKUP_VERSION = 1;
const APP_START_YEAR = 2026;
const FUTURE_STATS_YEARS = 2;

const collator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

const createEmptyState = (): SavedState => ({
  books: [],
  progress: {},
  bookmarks: [],
  stats: {},
  checklist: {},
  playbackRate: 1,
});

const loadState = (): SavedState => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    return { ...createEmptyState(), ...JSON.parse(raw) };
  } catch {
    return createEmptyState();
  }
};

const saveState = (state: SavedState) => {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
};

const PROGRESS_REFRESH_MS = 1000;
const PLAYING_SAVE_MS = 4000;
const PAUSED_SAVE_MS = 100;

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isAudioBookmark = (value: unknown): value is AudioBookmark =>
  isObjectRecord(value) &&
  typeof value.bookId === "string" &&
  typeof value.trackId === "string" &&
  typeof value.timeSeconds === "number" &&
  Number.isFinite(value.timeSeconds) &&
  value.timeSeconds >= 0 &&
  typeof value.createdAt === "string";

const normalizeImportedState = (value: unknown): SavedState | undefined => {
  const maybeBackup = isObjectRecord(value) && isObjectRecord(value.state) ? value.state : value;
  if (!isObjectRecord(maybeBackup)) return undefined;
  if (!Array.isArray(maybeBackup.books)) return undefined;
  if (!isObjectRecord(maybeBackup.progress)) return undefined;
  if (!isObjectRecord(maybeBackup.stats)) return undefined;

  return {
    ...createEmptyState(),
    books: maybeBackup.books as BookMeta[],
    progress: maybeBackup.progress as Record<string, BookProgress>,
    bookmarks: Array.isArray(maybeBackup.bookmarks) ? maybeBackup.bookmarks.filter(isAudioBookmark) : [],
    stats: maybeBackup.stats as Record<string, DayStats>,
    checklist: isObjectRecord(maybeBackup.checklist) ? maybeBackup.checklist as Checklist : {},
    lastBookId: typeof maybeBackup.lastBookId === "string" ? maybeBackup.lastBookId : undefined,
    playbackRate: typeof maybeBackup.playbackRate === "number" ? maybeBackup.playbackRate : 1,
  };
};

const todayKey = (date = new Date()) => {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const formatClock = (seconds = 0) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${`${m}`.padStart(2, "0")}:${`${s}`.padStart(2, "0")}`;
  return `${m}:${`${s}`.padStart(2, "0")}`;
};

const formatDurationText = (seconds = 0) => {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} 小时 ${m} 分钟`;
  if (m > 0) return `${m} 分钟 ${s} 秒`;
  return `${s} 秒`;
};

const formatBytes = (bytes = 0) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
};

const hashString = (value: string) => {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
};

const getExtension = (fileName: string) => {
  const part = fileName.split(".").pop();
  return part ? part.toLowerCase() : "";
};

const isAudioFile = (file: File) => {
  if (file.type.startsWith("audio/")) return true;
  return AUDIO_EXTENSIONS.has(getExtension(file.name));
};

const isAudioFileName = (fileName: string) => AUDIO_EXTENSIONS.has(getExtension(fileName));

const normalizePath = (file: File, fallbackRoot?: string) => {
  const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  if (relativePath) return relativePath;
  return fallbackRoot ? `${fallbackRoot}/${file.name}` : file.name;
};

const pathParts = (path: string) => path.split("/").filter(Boolean);

const trackNameFromPath = (path: string) => {
  const parts = pathParts(path);
  return parts[parts.length - 1] || path;
};

const rootTitleFromFiles = (files: File[], fallbackTitle?: string) => {
  const fallback = fallbackTitle?.trim() || "手动导入";
  const firstPath = files.map((file) => (file as File & { webkitRelativePath?: string }).webkitRelativePath).find(Boolean);
  if (!firstPath) return fallback;
  return pathParts(firstPath)[0] || fallback;
};

const relativePartsFromPath = (path: string, rootTitle: string) => {
  const parts = pathParts(path);
  return parts[0] === rootTitle ? parts.slice(1) : parts;
};

const folderNamesWithoutAudio = (paths: string[], audioPaths: string[], rootTitle: string) => {
  const folders = new Set<string>();
  const audioFolders = new Set<string>();

  for (const path of paths) {
    const relativeParts = relativePartsFromPath(path, rootTitle);
    if (relativeParts.length > 1) folders.add(relativeParts[0]);
  }

  for (const path of audioPaths) {
    const relativeParts = relativePartsFromPath(path, rootTitle);
    if (relativeParts.length > 1) audioFolders.add(relativeParts[0]);
  }

  return [...folders].filter((folder) => !audioFolders.has(folder)).sort(collator.compare);
};

const buildTrackId = (bookTitle: string, path: string, file: File) =>
  `track-${hashString(`${bookTitle}|${path}|${file.size}|${file.lastModified}`)}`;

const buildBookId = (title: string) => `book-${hashString(title)}`;

const getTrackProgress = (state: SavedState, bookId?: string, trackId?: string) => {
  if (!bookId || !trackId) return undefined;
  return state.progress[bookId]?.tracks[trackId];
};

const getBookProgress = (state: SavedState, bookId?: string) => {
  if (!bookId) return undefined;
  return state.progress[bookId];
};

const chooseInitialTrack = (state: SavedState, book: BookMeta) => {
  const savedTrackId = state.progress[book.id]?.currentTrackId;
  if (savedTrackId && book.tracks.some((track) => track.id === savedTrackId)) return savedTrackId;
  return book.tracks[0]?.id;
};

const exportFile = (fileName: string, content: string, type = "text/markdown;charset=utf-8") => {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

type CalendarDay = {
  key: string;
  inYear: boolean;
  month: number;
};

const MONTH_LABELS = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];

const getMondayBasedDay = (date: Date) => (date.getDay() + 6) % 7;

const getYearCalendar = (year: number) => {
  const firstDay = new Date(year, 0, 1);
  const firstGridDay = new Date(firstDay);
  firstGridDay.setDate(firstDay.getDate() - getMondayBasedDay(firstDay));

  const lastDay = new Date(year, 11, 31);
  const lastGridDay = new Date(lastDay);
  lastGridDay.setDate(lastDay.getDate() + (6 - getMondayBasedDay(lastDay)));

  const weeks: CalendarDay[][] = [];
  const monthLabels: Array<{ month: number; weekIndex: number }> = [];
  const seenMonths = new Set<number>();
  const current = new Date(firstGridDay);

  while (current <= lastGridDay) {
    const week: CalendarDay[] = [];
    for (let i = 0; i < 7; i += 1) {
      const inYear = current.getFullYear() === year;
      const month = current.getMonth();
      if (inYear && !seenMonths.has(month)) {
        monthLabels.push({ month, weekIndex: weeks.length });
        seenMonths.add(month);
      }
      week.push({
        key: todayKey(current),
        inYear,
        month,
      });
      current.setDate(current.getDate() + 1);
    }
    weeks.push(week);
  }

  return { weeks, monthLabels };
};

const getHeatColor = (seconds: number) => {
  const minutes = seconds / 60;
  if (minutes <= 0) return "var(--heat-0)";
  if (minutes < 15) return "var(--heat-1)";
  if (minutes < 30) return "var(--heat-2)";
  if (minutes < 60) return "var(--heat-3)";
  return "var(--heat-4)";
};

const openHandleDb = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(HANDLE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(HANDLE_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const saveDirectoryHandle = async (handle: unknown) => {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readwrite");
    transaction.objectStore(HANDLE_STORE_NAME).put(handle, LAST_DIRECTORY_HANDLE_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
};

const bookDirectoryHandleKey = (bookId: string) => `${BOOK_DIRECTORY_HANDLE_PREFIX}${bookId}`;

const saveBookDirectoryHandle = async (bookId: string, handle: unknown) => {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readwrite");
    transaction.objectStore(HANDLE_STORE_NAME).put(handle, bookDirectoryHandleKey(bookId));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
};

const loadDirectoryHandle = async () => {
  const db = await openHandleDb();
  const handle = await new Promise<any>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readonly");
    const request = transaction.objectStore(HANDLE_STORE_NAME).get(LAST_DIRECTORY_HANDLE_KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return handle;
};

const loadBookDirectoryHandle = async (bookId: string) => {
  const db = await openHandleDb();
  const handle = await new Promise<any>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readonly");
    const request = transaction.objectStore(HANDLE_STORE_NAME).get(bookDirectoryHandleKey(bookId));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return handle;
};

const clearBookDirectoryHandle = async (bookId: string) => {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readwrite");
    transaction.objectStore(HANDLE_STORE_NAME).delete(bookDirectoryHandleKey(bookId));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
};

const clearDirectoryHandle = async () => {
  const db = await openHandleDb();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readwrite");
    transaction.objectStore(HANDLE_STORE_NAME).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
};

const verifyDirectoryPermission = async (handle: any) => {
  if (!handle?.queryPermission || !handle?.requestPermission) return true;
  const options = { mode: "read" };
  if ((await handle.queryPermission(options)) === "granted") return true;
  return (await handle.requestPermission(options)) === "granted";
};

const scanDirectoryHandle = async (dirHandle: any): Promise<ImportScanResult> => {
  const audioFiles: File[] = [];
  const ignoredPaths: string[] = [];
  const visitedFolders: string[] = [];

  const walk = async (directoryHandle: any, prefix: string) => {
    if (prefix) visitedFolders.push(`${dirHandle.name}/${prefix.replace(/\/$/, "")}`);
    let hasEntry = false;
    for await (const [name, handle] of directoryHandle.entries()) {
      hasEntry = true;
      if (handle.kind === "file") {
        if (!isAudioFileName(name)) {
          ignoredPaths.push(`${dirHandle.name}/${prefix}${name}`);
          continue;
        }
        const file = await handle.getFile();
        Object.defineProperty(file, "webkitRelativePath", {
          value: `${dirHandle.name}/${prefix}${name}`,
          configurable: true,
        });
        audioFiles.push(file);
      } else if (handle.kind === "directory") {
        await walk(handle, `${prefix}${name}/`);
      }
    }
    if (!hasEntry && prefix) visitedFolders.push(`${dirHandle.name}/${prefix.replace(/\/$/, "")}`);
  };

  await walk(dirHandle, "");
  return {
    rootTitle: dirHandle.name,
    audioFiles,
    ignoredFileCount: ignoredPaths.length,
    ignoredFolders: folderNamesWithoutAudio(visitedFolders, audioFiles.map((file) => normalizePath(file, dirHandle.name)), dirHandle.name),
  };
};

const scanFiles = (files: File[], fallbackTitle?: string): ImportScanResult => {
  const rootTitle = rootTitleFromFiles(files, fallbackTitle);
  const audioFiles = files.filter(isAudioFile);
  const ignoredPaths = files
    .filter((file) => !isAudioFile(file))
    .map((file) => normalizePath(file, rootTitle));
  const allPaths = files.map((file) => normalizePath(file, rootTitle));
  const audioPaths = audioFiles.map((file) => normalizePath(file, rootTitle));

  return {
    rootTitle,
    audioFiles,
    ignoredFileCount: ignoredPaths.length,
    ignoredFolders: folderNamesWithoutAudio(allPaths, audioPaths, rootTitle),
  };
};

function PreviousTrackButton({ label, size, disabled, onPrevious, onRestart }: {
  label: string;
  size: number;
  disabled: boolean;
  onPrevious: () => void;
  onRestart: () => void;
}) {
  const press = useRef<{ pointerId: number; startedAt: number } | null>(null);
  const restarted = useRef(false);

  const cancelPress = () => {
    press.current = null;
  };

  return (
    <button
      className="previous-track-button"
      type="button"
      aria-label={label}
      aria-description="长按从头播放当前音频"
      disabled={disabled}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        restarted.current = false;
        press.current = { pointerId: event.pointerId, startedAt: performance.now() };
      }}
      onPointerUp={(event) => {
        const started = press.current;
        if (started?.pointerId !== event.pointerId) return;
        cancelPress();
        if (performance.now() - started.startedAt >= 600) {
          restarted.current = true;
          onRestart();
        }
      }}
      onPointerCancel={cancelPress}
      onPointerLeave={cancelPress}
      onContextMenu={(event) => event.preventDefault()}
      onClick={(event) => {
        if (restarted.current && event.detail > 0) {
          restarted.current = false;
          return;
        }
        onPrevious();
      }}
    >
      <SkipBack size={size} aria-hidden="true" />
    </button>
  );
}

function App() {
  const [state, setState] = useState<SavedState>(() => loadState());
  const [sessionFiles, setSessionFiles] = useState<SessionFiles>({});
  const [selectedBookId, setSelectedBookId] = useState<string | undefined>(() => loadState().lastBookId);
  const [selectedTrackId, setSelectedTrackId] = useState<string | undefined>();
  const [bookTitleInput, setBookTitleInput] = useState("");
  const [status, setStatus] = useState("选择一本有声书文件夹，开始听书。");
  const [isPlaying, setIsPlaying] = useState(false);
  const [activePanel, setActivePanel] = useState<"library" | "stats" | "backup" | "data">("library");
  const [selectedStatsYear, setSelectedStatsYear] = useState(() =>
    Math.max(APP_START_YEAR, new Date().getFullYear()),
  );
  const [isPlayerCollapsed, setIsPlayerCollapsed] = useState(false);
  const [lastBookmark, setLastBookmark] = useState<AudioBookmark>();
  const [pendingImportPlan, setPendingImportPlan] = useState<ImportPlan | undefined>();
  const [storageInfo, setStorageInfo] = useState<StorageEstimate | undefined>();

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mobilePlayerRef = useRef<HTMLDialogElement | null>(null);
  const mobilePlayerScreenRef = useRef<HTMLDivElement | null>(null);
  const directoryInputRef = useRef<HTMLInputElement | null>(null);
  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const dataInputRef = useRef<HTMLInputElement | null>(null);
  const importModeRef = useRef<"merge" | "replace">("merge");
  const audioSourceRef = useRef<AudioSource | null>(null);
  const pendingSaveRef = useRef<SavedState | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const lastMediaTimeRef = useRef(0);
  const lastWallTimeRef = useRef(0);
  const lastProgressRefreshRef = useRef(0);
  const pendingListeningSecondsRef = useRef(0);
  const seekingRef = useRef(false);
  const longPressTimerRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);

  const books = state.books;
  const selectedBook = books.find((book) => book.id === selectedBookId) || books[0];
  const selectedTrack = selectedBook?.tracks.find((track) => track.id === selectedTrackId) || selectedBook?.tracks[0];
  const selectedFile = selectedTrack ? sessionFiles[selectedTrack.id] : undefined;
  const todayStats = state.stats[todayKey()];
  const importedTrackCount = Object.keys(sessionFiles).length;
  const reconnectNeeded = Boolean(selectedBook && selectedTrack && !selectedFile);

  const flushStateSave = () => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    if (!pendingSaveRef.current) return;
    saveState(pendingSaveRef.current);
    pendingSaveRef.current = null;
  };

  const scheduleStateSave = (delay: number) => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(flushStateSave, delay);
  };

  useLayoutEffect(() => {
    pendingSaveRef.current = state;
  }, [state]);

  useEffect(() => {
    if (!pendingSaveRef.current || (isPlaying && saveTimerRef.current !== null)) return;
    scheduleStateSave(isPlaying ? PLAYING_SAVE_MS : PAUSED_SAVE_MS);
  }, [state, isPlaying]);

  useEffect(() => {
    if (pendingSaveRef.current) scheduleStateSave(PAUSED_SAVE_MS);
  }, [state.books, state.bookmarks]);

  const saveOnPageExit = useEffectEvent(() => {
    flushSync(() => handleTimeUpdate(true));
    flushStateSave();
  });

  useEffect(() => {
    const onPageHidden = () => {
      if (document.visibilityState === "hidden") saveOnPageExit();
    };
    const onPageHide = () => saveOnPageExit();
    document.addEventListener("visibilitychange", onPageHidden);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onPageHidden);
      window.removeEventListener("pagehide", onPageHide);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!lastBookmark) return;
    const timeout = window.setTimeout(() => setLastBookmark(undefined), 1800);
    return () => window.clearTimeout(timeout);
  }, [lastBookmark]);

  useEffect(() => {
    const dialog = mobilePlayerRef.current;
    const screen = mobilePlayerScreenRef.current;
    if (!dialog || !screen) return;

    const handleFullscreenChange = () => {
      if (!document.fullscreenElement && dialog.open) dialog.close();
    };

    screen.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => screen.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const refreshStorageEstimate = async () => {
    if (!navigator.storage?.estimate) {
      setStorageInfo(undefined);
      return;
    }
    setStorageInfo(await navigator.storage.estimate());
  };

  useEffect(() => {
    void refreshStorageEstimate();
  }, []);

  useEffect(() => {
    directoryInputRef.current?.setAttribute("webkitdirectory", "");
    directoryInputRef.current?.setAttribute("directory", "");
  }, []);

  useEffect(() => {
    if (!selectedBook) return;
    const trackId = chooseInitialTrack(state, selectedBook);
    if (!selectedTrackId || !selectedBook.tracks.some((track) => track.id === selectedTrackId)) {
      setSelectedTrackId(trackId);
    }
  }, [selectedBook, selectedTrackId, state]);

  useEffect(() => {
    if (selectedFile && selectedBook && selectedTrack) {
      const progress = getTrackProgress(state, selectedBook.id, selectedTrack.id);
      loadTrackAudio(selectedBook.id, selectedTrack, selectedFile, progress?.currentTime ?? 0);
    } else if (audioSourceRef.current) {
      URL.revokeObjectURL(audioSourceRef.current.url);
      audioSourceRef.current = null;
      pendingListeningSecondsRef.current = 0;
      audioRef.current?.removeAttribute("src");
      audioRef.current?.load();
      setIsPlaying(false);
    }
  }, [selectedBook?.id, selectedFile, selectedTrack?.id]);

  useEffect(() => () => {
    if (!audioSourceRef.current) return;
    URL.revokeObjectURL(audioSourceRef.current.url);
    audioSourceRef.current = null;
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !selectedBook || !selectedTrack) return;
    audio.playbackRate = state.playbackRate;
    if (!("mediaSession" in navigator)) return;

    navigator.mediaSession.metadata = new MediaMetadata({
      title: selectedTrack.name,
      artist: selectedBook.title,
      album: "Audibooker",
    });

    const play = () => void handlePlay();
    const pause = () => handlePause();
    const previous = () => selectAdjacentTrack(-1);
    const next = () => selectAdjacentTrack(1, false);
    const seekBackward = () => seekBy(-15);
    const seekForward = () => seekBy(15);

    navigator.mediaSession.setActionHandler("play", play);
    navigator.mediaSession.setActionHandler("pause", pause);
    navigator.mediaSession.setActionHandler("previoustrack", previous);
    navigator.mediaSession.setActionHandler("nexttrack", next);
    navigator.mediaSession.setActionHandler("seekbackward", seekBackward);
    navigator.mediaSession.setActionHandler("seekforward", seekForward);

    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
      navigator.mediaSession.setActionHandler("seekbackward", null);
      navigator.mediaSession.setActionHandler("seekforward", null);
    };
  }, [selectedBook?.id, selectedTrack?.id, sessionFiles, state.playbackRate]);

  const setStateWith = (updater: (state: SavedState) => SavedState) => {
    setState((current) => updater(current));
  };

  const buildImportPlan = (scan: ImportScanResult, directoryHandle?: any): ImportPlan => {
    const entries = scan.audioFiles.map((file) => {
      const path = normalizePath(file, scan.rootTitle);
      return {
        file,
        path,
        relativeParts: relativePartsFromPath(path, scan.rootTitle),
      };
    });
    const directEntries = entries.filter((entry) => entry.relativeParts.length <= 1);
    const childMap = new Map<string, ImportEntry[]>();

    for (const entry of entries) {
      if (entry.relativeParts.length <= 1) continue;
      const childName = entry.relativeParts[0];
      const childEntries = childMap.get(childName) || [];
      childEntries.push(entry);
      childMap.set(childName, childEntries);
    }

    return {
      rootTitle: scan.rootTitle,
      entries,
      directEntries,
      childGroups: [...childMap.entries()]
        .map(([title, groupEntries]) => ({ title, entries: groupEntries }))
        .sort((a, b) => collator.compare(a.title, b.title)),
      ignoredFileCount: scan.ignoredFileCount,
      ignoredFolders: scan.ignoredFolders,
      directoryHandle,
    };
  };

  const groupsForImportMode = (plan: ImportPlan, mode: ImportPlanMode) => {
    if (mode === "root-only") {
      return plan.directEntries.length ? [{ title: plan.rootTitle, entries: plan.directEntries }] : [];
    }

    if (mode === "split") {
      const groups = [...plan.childGroups];
      if (plan.directEntries.length) groups.unshift({ title: plan.rootTitle, entries: plan.directEntries });
      return groups;
    }

    return [{ title: plan.rootTitle, entries: plan.entries }];
  };

  const importPlan = (plan: ImportPlan, mode: ImportPlanMode) => {
    const groups = groupsForImportMode(plan, mode).filter((group) => group.entries.length > 0);
    const audioCount = groups.reduce((total, group) => total + group.entries.length, 0);
    if (!audioCount) {
      setPendingImportPlan(undefined);
      setStatus("没有可导入的音频文件");
      return;
    }

    const importedBooks: BookMeta[] = [];
    const nextSessionFiles: SessionFiles = {};

    for (const { title, entries } of groups) {
      const sortedEntries = [...entries].sort((a, b) => collator.compare(a.path, b.path));
      const bookId = buildBookId(title);
      const existingBook = state.books.find((book) => book.id === bookId || book.title === title);
      const tracks = sortedEntries.map(({ file, path }) => {
        const trackName = trackNameFromPath(path);
        const matchingTrack =
          existingBook?.tracks.find((track) => track.path === path && track.size === file.size) ||
          existingBook?.tracks.find((track) => track.name === trackName && track.size === file.size);
        const track: TrackMeta = {
          id: matchingTrack?.id || buildTrackId(title, path, file),
          name: trackName,
          path,
          size: file.size,
          lastModified: file.lastModified,
        };
        nextSessionFiles[track.id] = file;
        return track;
      });
      importedBooks.push({
        id: bookId,
        title,
        importedAt: new Date().toISOString(),
        tracks,
      });
    }

    const firstBook = importedBooks[0];
    const restoredTrackId = firstBook ? chooseInitialTrack(state, firstBook) : undefined;
    const reconnected = Boolean(firstBook && state.progress[firstBook.id]);
    const restoredTrack = firstBook?.tracks.find((track) => track.id === restoredTrackId);

    if (plan.directoryHandle) {
      void Promise.all(importedBooks.map((book) => saveBookDirectoryHandle(book.id, plan.directoryHandle)));
    }
    setSessionFiles((current) => ({ ...current, ...nextSessionFiles }));
    setStateWith((current) => {
      const byId = new Map(current.books.map((book) => [book.id, book]));
      for (const book of importedBooks) byId.set(book.id, book);
      return {
        ...current,
        books: Array.from(byId.values()).sort((a, b) => {
          if (a.id === current.lastBookId) return -1;
          if (b.id === current.lastBookId) return 1;
          return collator.compare(a.title, b.title);
        }),
        lastBookId: importedBooks[0]?.id || current.lastBookId,
      };
    });
    setSelectedBookId(firstBook?.id);
    setSelectedTrackId(restoredTrackId || firstBook?.tracks[0]?.id);
    setPendingImportPlan(undefined);
    const ignoredText = plan.ignoredFileCount || plan.ignoredFolders.length
      ? `，已忽略 ${plan.ignoredFileCount} 个非音频文件${plan.ignoredFolders.length ? `、${plan.ignoredFolders.length} 个无音频文件夹` : ""}`
      : "";
    if (reconnected && firstBook && restoredTrack) {
      const progress = state.progress[firstBook.id]?.tracks[restoredTrack.id];
      setStatus(`已重新连接《${firstBook.title}》，可从 ${restoredTrack.name} ${formatClock(progress?.currentTime || 0)} 继续。`);
    } else {
      setStatus(`已导入 ${importedBooks.length} 本书，共 ${audioCount} 个音频${ignoredText}`);
    }
  };

  const processImportScan = (scan: ImportScanResult, allowPreview = true, directoryHandle?: any) => {
    const plan = buildImportPlan(scan, directoryHandle);
    if (!plan.entries.length) {
      setPendingImportPlan(undefined);
      const ignoredText = plan.ignoredFileCount || plan.ignoredFolders.length
        ? `，已忽略 ${plan.ignoredFileCount} 个非音频文件${plan.ignoredFolders.length ? `、${plan.ignoredFolders.length} 个无音频文件夹` : ""}`
        : "";
      setStatus(`没有识别到音频文件${ignoredText}`);
      return;
    }

    if (allowPreview && plan.childGroups.length > 0) {
      setPendingImportPlan(plan);
      setStatus("发现子文件夹里也有音频，请在导入预览里选择处理方式。");
      return;
    }

    importPlan(plan, "single");
  };

  const entriesForBookFromPlan = (plan: ImportPlan, book: BookMeta, allowLooseSingleFolder = false) => {
    if (buildBookId(plan.rootTitle) === book.id || plan.rootTitle === book.title) return plan.entries;
    const childGroup = plan.childGroups.find((group) => buildBookId(group.title) === book.id || group.title === book.title);
    if (childGroup) return childGroup.entries;
    if (allowLooseSingleFolder && plan.childGroups.length === 0) return plan.entries;
    return [];
  };

  const restoreBookFromHandle = async (book: BookMeta, handle: any, allowLooseSingleFolder = false) => {
    const scan = await scanDirectoryHandle(handle);
    const plan = buildImportPlan(scan, handle);
    const entries = entriesForBookFromPlan(plan, book, allowLooseSingleFolder);

    if (!entries.length) {
      setStatus(`没有在保存的文件夹里找到《${book.title}》的音频。请重新选择这本书的文件夹。`);
      return false;
    }

    const nextSessionFiles: SessionFiles = {};
    const sortedEntries = [...entries].sort((a, b) => collator.compare(a.path, b.path));
    const tracks = sortedEntries.map(({ file, path }) => {
      const trackName = trackNameFromPath(path);
      const matchingTrack =
        book.tracks.find((track) => track.path === path && track.size === file.size) ||
        book.tracks.find((track) => track.name === trackName && track.size === file.size);
      const track: TrackMeta = {
        id: matchingTrack?.id || buildTrackId(book.title, path, file),
        name: trackName,
        path,
        size: file.size,
        lastModified: file.lastModified,
        duration: matchingTrack?.duration,
      };
      nextSessionFiles[track.id] = file;
      return track;
    });
    const restoredBook: BookMeta = {
      ...book,
      tracks,
    };
    const restoredTrackId = chooseInitialTrack(state, restoredBook) || restoredBook.tracks[0]?.id;
    const restoredTrack = restoredBook.tracks.find((track) => track.id === restoredTrackId);

    await saveBookDirectoryHandle(book.id, handle);
    setSessionFiles((current) => ({ ...current, ...nextSessionFiles }));
    setStateWith((current) => ({
      ...current,
      books: current.books.map((item) => item.id === book.id ? restoredBook : item),
      lastBookId: book.id,
    }));
    setSelectedBookId(book.id);
    setSelectedTrackId(restoredTrackId);
    setPendingImportPlan(undefined);
    setStatus(restoredTrack
      ? `已恢复《${book.title}》，可从 ${restoredTrack.name} 继续。`
      : `已恢复《${book.title}》。`);
    return true;
  };

  const mergeImportedFiles = (files: File[], fallbackTitle?: string, allowPreview = true) => {
    const title = fallbackTitle?.trim() || bookTitleInput.trim() || "手动导入";
    processImportScan(scanFiles(files, title), allowPreview);
  };

  const handleDirectoryInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    mergeImportedFiles(files);
    event.target.value = "";
  };

  const handleMultiInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    mergeImportedFiles(files, bookTitleInput.trim() || "手动导入", false);
    event.target.value = "";
  };

  const handleShowDirectoryPicker = async () => {
    try {
      const picker = (window as Window & { showDirectoryPicker?: (options?: unknown) => Promise<any> })
        .showDirectoryPicker;
      if (!picker) {
        setStatus("当前浏览器不支持新版文件夹选择，请试试传统文件夹选择");
        return;
      }
      const dirHandle = await picker({ mode: "read" });
      await saveDirectoryHandle(dirHandle);
      const scan = await scanDirectoryHandle(dirHandle);
      processImportScan(scan, true, dirHandle);
      setStateWith((current) => ({ ...current, checklist: { ...current.checklist, folder: true } }));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "文件夹选择被取消");
    }
  };

  const handleRestoreCurrentBook = async () => {
    try {
      if (!selectedBook) {
        setStatus("请先选择一本书。");
        return;
      }
      const bookHandle = await loadBookDirectoryHandle(selectedBook.id);
      const handle = bookHandle || await loadDirectoryHandle();
      if (!handle) {
        setStatus(`《${selectedBook.title}》还没有保存过文件夹授权。请重新选择这本书的文件夹。`);
        return;
      }
      const granted = await verifyDirectoryPermission(handle);
      if (!granted) {
        setStatus("浏览器没有获得文件夹访问权限，请重新选择文件夹。");
        return;
      }
      await restoreBookFromHandle(selectedBook, handle, Boolean(bookHandle));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "恢复当前书失败，请重新选择这本书的文件夹。");
    }
  };

  const updateProgress = (currentTime: number, duration?: number, completed = false) => {
    if (!selectedBook || !selectedTrack) return;
    const updatedAt = new Date().toISOString();
    setStateWith((current) => {
      const bookProgress = current.progress[selectedBook.id];
      const trackProgress = bookProgress?.tracks[selectedTrack.id];
      if (
        trackProgress?.currentTime === currentTime && trackProgress.duration === duration &&
        Boolean(trackProgress.completed) === completed && bookProgress?.currentTrackId === selectedTrack.id &&
        current.lastBookId === selectedBook.id
      ) return current;

      return {
        ...current,
        lastBookId: selectedBook.id,
        progress: {
          ...current.progress,
          [selectedBook.id]: {
            currentTrackId: selectedTrack.id,
            tracks: {
              ...bookProgress?.tracks,
              [selectedTrack.id]: { currentTime, duration, completed, updatedAt },
            },
          },
        },
      };
    });
  };

  const addListeningSeconds = (seconds: number) => {
    if (!selectedBook || !selectedTrack || seconds <= 0) return;
    const day = todayKey();
    setStateWith((current) => {
      const dayStats = current.stats[day] || { seconds: 0, books: {} };
      const bookStats = dayStats.books[selectedBook.id] || {
        title: selectedBook.title,
        seconds: 0,
        tracks: {},
      };
      const trackStats = bookStats.tracks[selectedTrack.id] || {
        name: selectedTrack.name,
        seconds: 0,
      };
      return {
        ...current,
        stats: {
          ...current.stats,
          [day]: {
            seconds: dayStats.seconds + seconds,
            books: {
              ...dayStats.books,
              [selectedBook.id]: {
                title: selectedBook.title,
                seconds: bookStats.seconds + seconds,
                tracks: {
                  ...bookStats.tracks,
                  [selectedTrack.id]: {
                    name: selectedTrack.name,
                    seconds: trackStats.seconds + seconds,
                  },
                },
              },
            },
          },
        },
      };
    });
  };

  const loadTrackAudio = (bookId: string, track: TrackMeta, file: File, startTime: number) => {
    const audio = audioRef.current;
    if (!audio) return;

    const previous = audioSourceRef.current;
    if (previous?.file === file && previous.bookId === bookId && previous.trackId === track.id) return;

    const url = URL.createObjectURL(file);
    audioSourceRef.current = { bookId, trackId: track.id, file, url };
    audio.src = url;
    audio.load();
    setIsPlaying(false);
    audio.playbackRate = state.playbackRate;
    audio.currentTime = Number.isFinite(startTime) ? Math.max(0, startTime) : 0;
    resetListeningSample(audio);
    lastProgressRefreshRef.current = 0;
    pendingListeningSecondsRef.current = 0;
    seekingRef.current = false;
    if (previous) URL.revokeObjectURL(previous.url);
    setStatus(`已载入：${track.name}`);
  };

  const getCurrentAudio = () => {
    const audio = audioRef.current;
    const source = audioSourceRef.current;
    if (
      !audio || !source || source.bookId !== selectedBook?.id || source.trackId !== selectedTrack?.id ||
      audio.currentSrc !== source.url || audio.readyState < HTMLMediaElement.HAVE_METADATA
    ) return undefined;
    return audio;
  };

  const resetListeningSample = (audio: HTMLAudioElement, now = performance.now()) => {
    lastMediaTimeRef.current = audio.currentTime;
    lastWallTimeRef.current = now;
  };

  const sampleListeningTime = (audio: HTMLAudioElement, now: number, wasPlaying = false) => {
    if ((!audio.paused || wasPlaying) && !audio.seeking && !seekingRef.current) {
      const mediaDelta = audio.currentTime - lastMediaTimeRef.current;
      const wallDelta = (now - lastWallTimeRef.current) / 1000;
      const listened = Math.min(wallDelta, mediaDelta / Math.max(audio.playbackRate, 0.1));
      if (listened > 0 && listened < 120) pendingListeningSecondsRef.current += listened;
    }
    resetListeningSample(audio, now);
  };

  const handleTimeUpdate = (force = false, wasPlaying = false) => {
    const audio = getCurrentAudio();
    if (!audio || !selectedTrack) return;

    const now = performance.now();
    sampleListeningTime(audio, now, wasPlaying);
    if (!force && (audio.paused || audio.seeking || now - lastProgressRefreshRef.current < PROGRESS_REFRESH_MS)) return;

    lastProgressRefreshRef.current = now;
    const progress = getTrackProgress(state, selectedBook?.id, selectedTrack.id);
    if (!audio.ended && (!audio.paused || !progress?.completed)) {
      const duration = Number.isFinite(audio.duration) ? audio.duration : selectedTrack.duration;
      updateProgress(audio.currentTime, duration);
    }

    const listened = pendingListeningSecondsRef.current;
    pendingListeningSecondsRef.current = 0;
    if (listened > 0) addListeningSeconds(listened);
  };

  const handleLoadedMetadata = () => {
    const audio = getCurrentAudio();
    if (!audio || !selectedBook || !selectedTrack) return;
    const duration = audio.duration;
    setStateWith((current) => ({
      ...current,
      books: current.books.map((book) =>
        book.id === selectedBook.id
          ? {
              ...book,
              tracks: book.tracks.map((track) =>
                track.id === selectedTrack.id ? { ...track, duration } : track,
              ),
            }
          : book,
      ),
    }));
  };

  const handlePlay = async () => {
    const audio = audioRef.current;
    const source = audioSourceRef.current;
    if (!audio || !source) {
      setStatus("请先在当前设备上重新选择音频文件");
      return;
    }
    try {
      resetListeningSample(audio);
      await audio.play();
      setStateWith((current) => ({ ...current, checklist: { ...current.checklist, play: true } }));
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setStatus(error instanceof Error ? error.message : "浏览器阻止了播放");
    }
  };

  const handlePause = () => {
    const audio = audioRef.current;
    audio?.pause();
    setIsPlaying(false);
  };

  const togglePlayback = () => {
    if (audioRef.current?.paused === false) handlePause();
    else void handlePlay();
  };

  const seekTo = (audio: HTMLAudioElement, time: number) => {
    const duration = Number.isFinite(audio.duration) ? audio.duration : selectedTrack?.duration;
    const target = Math.max(0, Math.min(duration ?? Infinity, time));
    if (!Number.isFinite(target) || target === audio.currentTime) return;

    const now = performance.now();
    sampleListeningTime(audio, now);
    audio.currentTime = target;
    seekingRef.current = audio.seeking;
    resetListeningSample(audio, now);
    lastProgressRefreshRef.current = now;
    updateProgress(audio.currentTime, duration);
  };

  const seekBy = (seconds: number) => {
    const audio = getCurrentAudio();
    if (audio) seekTo(audio, audio.currentTime + seconds);
  };

  const openMobilePlayer = () => {
    setLastBookmark(undefined);
    mobilePlayerRef.current?.showModal();
    if (document.fullscreenEnabled && !document.fullscreenElement) {
      void mobilePlayerScreenRef.current?.requestFullscreen({ navigationUI: "hide" }).catch(() => {
        // The dialog still covers the available viewport if fullscreen is denied.
      });
    }
  };

  const exitMobileFullscreen = () => {
    if (document.fullscreenElement === mobilePlayerScreenRef.current) {
      void document.exitFullscreen().catch(() => undefined);
    }
  };

  const markCurrentTime = () => {
    const audio = audioRef.current;
    if (!selectedBook || !selectedTrack || !selectedFile || !audio || audio.readyState < HTMLMediaElement.HAVE_METADATA) return;

    const bookmark: AudioBookmark = {
      bookId: selectedBook.id,
      trackId: selectedTrack.id,
      timeSeconds: audio.currentTime,
      createdAt: new Date().toISOString(),
    };
    setStateWith((current) => ({ ...current, bookmarks: [...current.bookmarks, bookmark] }));
    setLastBookmark(bookmark);
  };

  const selectTrack = (track: TrackMeta, { autoplay = false, fromStart = false } = {}) => {
    if (!selectedBook) return;

    const bookId = selectedBook.id;
    const file = sessionFiles[track.id];
    const progress = getTrackProgress(state, bookId, track.id);
    const restart = Boolean(file && (fromStart || (autoplay && progress?.completed)));
    const isCurrentTrack = selectedTrack?.id === track.id;
    if (!isCurrentTrack && !getCurrentAudio()?.ended) handleTimeUpdate(true);

    setSelectedBookId(bookId);
    setSelectedTrackId(track.id);
    const updatedAt = new Date().toISOString();
    setStateWith((current) => {
      const tracks = current.progress[bookId]?.tracks || {};
      return {
        ...current,
        lastBookId: bookId,
        progress: {
          ...current.progress,
          [bookId]: {
            currentTrackId: track.id,
            tracks: restart ? {
              ...tracks,
              [track.id]: { currentTime: 0, completed: false, duration: tracks[track.id]?.duration ?? track.duration, updatedAt },
            } : tracks,
          },
        },
      };
    });

    if (!file) return;
    loadTrackAudio(bookId, track, file, restart ? 0 : (progress?.currentTime ?? 0));
    if (restart && isCurrentTrack && audioRef.current) audioRef.current.currentTime = 0;
    if (autoplay) void handlePlay();
  };

  const selectAdjacentTrack = (direction: -1 | 1, autoplay = direction === -1 || isPlaying) => {
    if (!selectedBook || !selectedTrack) return;
    const currentIndex = selectedBook.tracks.findIndex((track) => track.id === selectedTrack.id);
    const next = selectedBook.tracks[currentIndex + direction];
    if (!next) return;
    selectTrack(next, { autoplay });
  };

  const restartCurrentTrack = () => {
    if (selectedTrack && selectedFile) selectTrack(selectedTrack, { autoplay: true, fromStart: true });
  };

  const handleEnded = () => {
    const audio = getCurrentAudio();
    if (!audio?.ended || !selectedBook || !selectedTrack) return;
    handleTimeUpdate(true, true);
    updateProgress(audio.duration || audio.currentTime, audio.duration, true);
    const index = selectedBook.tracks.findIndex((track) => track.id === selectedTrack.id);
    const nextTrack = selectedBook.tracks[index + 1];
    if (nextTrack) {
      selectTrack(nextTrack, { autoplay: true });
    } else {
      setIsPlaying(false);
      setStatus("这本书已经播放完");
    }
  };

  const setPlaybackRate = (rate: number) => {
    const audio = getCurrentAudio();
    if (audio) {
      sampleListeningTime(audio, performance.now());
      audio.playbackRate = rate;
    }
    setStateWith((current) => ({ ...current, playbackRate: rate }));
  };

  const clearBookLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const deleteBook = (book: BookMeta) => {
    const confirmed = window.confirm(`从书架删除《${book.title}》？\n\n这只会删除网页里这本书的进度、时间标记和统计记录，不会删除你本地的音频文件。`);
    if (!confirmed) return;

    const remainingBooks = books.filter((item) => item.id !== book.id);
    const nextSelectedBook = selectedBookId === book.id ? remainingBooks[0] : selectedBook;
    if (selectedBookId === book.id) handlePause();

    setSessionFiles((current) => {
      const next = { ...current };
      for (const track of book.tracks) delete next[track.id];
      return next;
    });
    void clearBookDirectoryHandle(book.id);

    setStateWith((current) => {
      const nextProgress = { ...current.progress };
      delete nextProgress[book.id];

      const nextStats = Object.fromEntries(
        Object.entries(current.stats).flatMap(([day, stats]) => {
          const nextBooks = { ...stats.books };
          delete nextBooks[book.id];
          const nextSeconds = Object.values(nextBooks).reduce((total, item) => total + item.seconds, 0);
          if (nextSeconds <= 0) return [];
          return [[day, { seconds: nextSeconds, books: nextBooks }]];
        }),
      );

      return {
        ...current,
        books: current.books.filter((item) => item.id !== book.id),
        progress: nextProgress,
        bookmarks: current.bookmarks.filter((bookmark) => bookmark.bookId !== book.id),
        stats: nextStats,
        lastBookId: current.lastBookId === book.id ? remainingBooks[0]?.id : current.lastBookId,
      };
    });

    setSelectedBookId(nextSelectedBook?.id);
    setSelectedTrackId(nextSelectedBook ? chooseInitialTrack(state, nextSelectedBook) : undefined);
    setStatus(`已从书架删除《${book.title}》。本地音频文件没有被删除。`);
    void refreshStorageEstimate();
  };

  const startBookLongPress = (book: BookMeta) => {
    clearBookLongPress();
    longPressTriggeredRef.current = false;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressTriggeredRef.current = true;
      deleteBook(book);
    }, 700);
  };

  const handleClearSiteCache = async () => {
    try {
      const cacheNames = "caches" in window ? await caches.keys() : [];
      await Promise.all(cacheNames.map((name) => caches.delete(name)));
      await refreshStorageEstimate();
      setStatus(`已清理当前网站缓存${cacheNames.length ? `：${cacheNames.length} 项` : ""}。书架和听书记录仍保留。`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "清理当前网站缓存失败");
    }
  };

  const handleForgetDirectory = async () => {
    try {
      await clearDirectoryHandle();
      await refreshStorageEstimate();
      setStatus("已清除所有书的文件夹授权记录。下次需要重新选择对应书籍的文件夹。");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "清除文件夹授权记录失败");
    }
  };

  const handleResetAppData = async () => {
    const confirmed = window.confirm("确定清空 Audibooker 的书架、进度、时间标记和统计吗？\n\n这不会删除你本地的音频文件，但网页里的听书记录会被清空。");
    if (!confirmed) return;

    handlePause();
    await clearDirectoryHandle().catch(() => undefined);
    pendingSaveRef.current = null;
    window.localStorage.removeItem(STORAGE_KEY);
    setSessionFiles({});
    setState(createEmptyState());
    setSelectedBookId(undefined);
    setSelectedTrackId(undefined);
    setStatus("已清空网页里的书架、进度、时间标记和统计。本地音频文件没有被删除。");
    await refreshStorageEstimate();
  };

  const handleProgressChange = (event: ChangeEvent<HTMLInputElement>) => {
    const audio = getCurrentAudio();
    if (audio) seekTo(audio, Number(event.target.value));
  };

  const buildMarkdown = () => {
    const day = todayKey();
    const sortedDays = Object.keys(state.stats).sort();
    const lines: string[] = [];
    lines.push("# Audibooker 听书记录");
    lines.push("");
    lines.push(`导出时间：${new Date().toLocaleString()}`);
    lines.push("");
    lines.push("## 总览");
    lines.push("");
    lines.push(`- 书籍数量：${state.books.length}`);
    lines.push(`- 记录天数：${sortedDays.length}`);
    lines.push(`- 全部累计：${formatDurationText(allTimeSeconds)}`);
    lines.push("");
    lines.push("## 今日");
    lines.push("");
    lines.push(`- 日期：${day}`);
    lines.push(`- 总时长：${formatDurationText(state.stats[day]?.seconds || 0)}`);
    lines.push("");

    const dayStats = state.stats[day];
    if (dayStats) {
      for (const book of Object.values(dayStats.books)) {
        lines.push(`### ${book.title}`);
        lines.push("");
        lines.push(`- 今日累计：${formatDurationText(book.seconds)}`);
        for (const track of Object.values(book.tracks)) {
          lines.push(`- ${track.name}：${formatDurationText(track.seconds)}`);
        }
        lines.push("");
      }
    }

    lines.push("## 每日明细");
    lines.push("");
    if (!sortedDays.length) {
      lines.push("- 暂无记录");
      lines.push("");
    }
    for (const statDay of sortedDays) {
      const stats = state.stats[statDay];
      lines.push(`### ${statDay}`);
      lines.push("");
      lines.push(`- 当日总时长：${formatDurationText(stats.seconds)}`);
      for (const book of Object.values(stats.books)) {
        lines.push(`- ${book.title}：${formatDurationText(book.seconds)}`);
        for (const track of Object.values(book.tracks)) {
          lines.push(`  - ${track.name}：${formatDurationText(track.seconds)}`);
        }
      }
      lines.push("");
    }

    lines.push("## 书籍进度");
    lines.push("");
    for (const book of state.books) {
      const bookProgress = state.progress[book.id];
      const currentTrack = book.tracks.find((track) => track.id === bookProgress?.currentTrackId);
      lines.push(`### ${book.title}`);
      lines.push("");
      if (currentTrack) {
        const progress = bookProgress?.tracks[currentTrack.id];
        lines.push(`- 当前音频：${currentTrack.name}`);
        lines.push(`- 停在：${formatClock(progress?.currentTime || 0)} / ${formatClock(progress?.duration || currentTrack.duration || 0)}`);
      } else {
        lines.push("- 当前音频：无");
      }
      lines.push(`- 音频数量：${book.tracks.length}`);
      lines.push(`- 累计听书：${formatDurationText(bookSeconds.get(book.id) || 0)}`);
      lines.push("");
    }

    lines.push("## 说明");
    lines.push("");
    lines.push("这份 Markdown 是 Audibooker 导出的可读备份。网页仍以浏览器本地保存作为运行数据。");
    return lines.join("\n");
  };

  const handleExportMarkdown = () => {
    exportFile(`audibooker-${todayKey()}-log.md`, buildMarkdown());
    setStateWith((current) => ({ ...current, checklist: { ...current.checklist, markdown: true } }));
  };

  const buildDataBackup = () => {
    const backup: DataBackup = {
      app: "Audibooker",
      version: DATA_BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      state,
    };
    return JSON.stringify(backup, null, 2);
  };

  const handleExportDataBackup = () => {
    exportFile(`audibooker-${todayKey()}-data.json`, buildDataBackup(), "application/json;charset=utf-8");
    setStatus("已导出可导入的数据备份。它不包含音频文件。");
  };

  const getBookProgressLabel = (sourceState: SavedState, book: BookMeta) => {
    const progress = sourceState.progress[book.id];
    const track = book.tracks.find((item) => item.id === progress?.currentTrackId);
    if (!track) return "没有当前进度";
    const trackProgress = progress?.tracks[track.id];
    return `${track.name} ${formatClock(trackProgress?.currentTime || 0)}`;
  };

  const findMatchingTrack = (sourceTrack: TrackMeta, targetBook: BookMeta) =>
    targetBook.tracks.find((track) => track.id === sourceTrack.id) ||
    targetBook.tracks.find((track) => track.path === sourceTrack.path && track.size === sourceTrack.size) ||
    targetBook.tracks.find((track) => track.name === sourceTrack.name && track.size === sourceTrack.size) ||
    targetBook.tracks.find((track) => track.path === sourceTrack.path) ||
    targetBook.tracks.find((track) => track.name === sourceTrack.name);

  const remapBookProgress = (sourceBook: BookMeta, sourceProgress: BookProgress | undefined, targetBook: BookMeta) => {
    if (!sourceProgress) return undefined;
    const nextTracks: Record<string, TrackProgress> = {};
    for (const [sourceTrackId, progress] of Object.entries(sourceProgress.tracks)) {
      const sourceTrack = sourceBook.tracks.find((track) => track.id === sourceTrackId);
      const targetTrack = sourceTrack ? findMatchingTrack(sourceTrack, targetBook) : undefined;
      nextTracks[targetTrack?.id || sourceTrackId] = progress;
    }

    const sourceCurrentTrack = sourceBook.tracks.find((track) => track.id === sourceProgress.currentTrackId);
    const targetCurrentTrack = sourceCurrentTrack ? findMatchingTrack(sourceCurrentTrack, targetBook) : undefined;
    return {
      currentTrackId: targetCurrentTrack?.id || sourceProgress.currentTrackId,
      tracks: nextTracks,
    };
  };

  const hasProgressConflict = (localState: SavedState, importedState: SavedState, localBook: BookMeta, importedBook: BookMeta) => {
    const localProgress = localState.progress[localBook.id];
    const importedProgress = importedState.progress[importedBook.id];
    if (!localProgress || !importedProgress) return false;

    const remappedImported = remapBookProgress(importedBook, importedProgress, localBook);
    const localTrackId = localProgress.currentTrackId;
    const importedTrackId = remappedImported?.currentTrackId;
    const localTime = localTrackId ? localProgress.tracks[localTrackId]?.currentTime || 0 : 0;
    const importedTime = importedTrackId ? remappedImported?.tracks[importedTrackId]?.currentTime || 0 : 0;

    return localTrackId !== importedTrackId || Math.abs(localTime - importedTime) > 2;
  };

  const mergeBookStats = (localBook: BookStats | undefined, importedBook: BookStats) => {
    if (!localBook) return importedBook;
    const tracks = { ...localBook.tracks };
    for (const [trackId, importedTrack] of Object.entries(importedBook.tracks)) {
      const localTrack = tracks[trackId] || Object.values(tracks).find((track) => track.name === importedTrack.name);
      tracks[trackId] = {
        name: importedTrack.name,
        seconds: Math.max(localTrack?.seconds || 0, importedTrack.seconds),
      };
    }
    return {
      title: importedBook.title || localBook.title,
      seconds: Math.max(localBook.seconds, importedBook.seconds),
      tracks,
    };
  };

  const mergeImportedState = (current: SavedState, imported: SavedState) => {
    const booksById = new Map(current.books.map((book) => [book.id, book]));
    for (const importedBook of imported.books) {
      if (!booksById.has(importedBook.id)) booksById.set(importedBook.id, importedBook);
    }

    const nextProgress: Record<string, BookProgress> = { ...current.progress };
    for (const importedBook of imported.books) {
      const localBook = current.books.find((book) => book.id === importedBook.id);
      const targetBook = localBook || importedBook;
      const importedProgress = remapBookProgress(importedBook, imported.progress[importedBook.id], targetBook);
      if (!importedProgress) continue;

      if (!localBook || !current.progress[localBook.id]) {
        nextProgress[targetBook.id] = importedProgress;
        continue;
      }

      if (!hasProgressConflict(current, imported, localBook, importedBook)) {
        nextProgress[targetBook.id] = importedProgress;
        continue;
      }

      const useImported = window.confirm(
        `《${targetBook.title}》两边都有进度。\n\n当前设备：${getBookProgressLabel(current, localBook)}\n导入数据：${getBookProgressLabel(imported, importedBook)}\n\n点“确定”使用导入进度，点“取消”保留当前设备进度。`,
      );
      if (useImported) nextProgress[targetBook.id] = importedProgress;
    }

    const nextStats: Record<string, DayStats> = { ...current.stats };
    for (const [day, importedDay] of Object.entries(imported.stats)) {
      const localDay = nextStats[day] || { seconds: 0, books: {} };
      const books = { ...localDay.books };
      for (const [bookId, importedBookStats] of Object.entries(importedDay.books)) {
        books[bookId] = mergeBookStats(books[bookId], importedBookStats);
      }
      nextStats[day] = {
        seconds: Object.values(books).reduce((total, book) => total + book.seconds, 0),
        books,
      };
    }

    const importedBookmarks = imported.bookmarks.map((bookmark) => {
      const sourceBook = imported.books.find((book) => book.id === bookmark.bookId);
      const sourceTrack = sourceBook?.tracks.find((track) => track.id === bookmark.trackId);
      const targetBook = booksById.get(bookmark.bookId);
      const targetTrack = sourceTrack && targetBook ? findMatchingTrack(sourceTrack, targetBook) : undefined;
      return targetTrack ? { ...bookmark, trackId: targetTrack.id } : bookmark;
    });
    const bookmarksByKey = new Map(
      [...current.bookmarks, ...importedBookmarks].map((bookmark) => [
        JSON.stringify([bookmark.bookId, bookmark.trackId, bookmark.timeSeconds, bookmark.createdAt]),
        bookmark,
      ]),
    );

    const nextBooks = Array.from(booksById.values()).sort((a, b) => collator.compare(a.title, b.title));
    return {
      ...current,
      books: nextBooks,
      progress: nextProgress,
      bookmarks: [...bookmarksByKey.values()],
      stats: nextStats,
      checklist: { ...current.checklist, ...imported.checklist },
      lastBookId: current.lastBookId || imported.lastBookId || nextBooks[0]?.id,
      playbackRate: current.playbackRate || imported.playbackRate,
    };
  };

  const openDataImport = (mode: "merge" | "replace") => {
    importModeRef.current = mode;
    dataInputRef.current?.click();
  };

  const handleImportDataBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const raw = await file.text();
      const imported = normalizeImportedState(JSON.parse(raw));
      if (!imported) {
        setStatus("这个文件不是有效的 Audibooker 数据备份。");
        return;
      }

      const mode = importModeRef.current;
      const confirmed =
        mode === "replace"
          ? window.confirm(
              "覆盖导入会完全替换当前网页里的书架、进度、时间标记和统计。\n\n它不会删除本地音频文件，但当前网页记录会被导入文件覆盖。\n\n确定覆盖导入吗？",
            )
          : window.confirm(
              "合并导入会保留当前设备已有书籍，并加入导入文件里的书籍和记录。\n\n同一本书两边进度不同时，会逐本询问保留哪边。\n\n确定合并导入吗？",
            );
      if (!confirmed) return;

      handlePause();
      setSessionFiles({});
      const nextState = mode === "replace" ? imported : mergeImportedState(state, imported);
      setState(nextState);
      const nextBookId = nextState.lastBookId || nextState.books[0]?.id;
      const nextBook = nextState.books.find((book) => book.id === nextBookId) || nextState.books[0];
      setSelectedBookId(nextBook?.id);
      setSelectedTrackId(nextBook ? chooseInitialTrack(nextState, nextBook) : undefined);
      setStatus(mode === "replace"
        ? "已覆盖导入数据备份。请重新选择本地音频文件夹。"
        : "已合并导入数据备份。没有本地音频的书需要重新选择文件夹后才能播放。");
      await refreshStorageEstimate();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "导入数据备份失败");
    }
  };

  const { allTimeSeconds, bookSeconds, recordedDays } = useMemo(() => {
    const bookSeconds = new Map<string, number>();
    let allTimeSeconds = 0;
    let recordedDays = 0;
    for (const day of Object.values(state.stats)) {
      allTimeSeconds += day.seconds;
      if (day.seconds > 0) recordedDays++;
      for (const [bookId, book] of Object.entries(day.books)) {
        bookSeconds.set(bookId, (bookSeconds.get(bookId) || 0) + book.seconds);
      }
    }
    return { allTimeSeconds, bookSeconds, recordedDays };
  }, [state.stats]);
  const selectedProgress = getTrackProgress(state, selectedBook?.id, selectedTrack?.id);
  const selectedTrackDuration = selectedProgress?.duration || selectedTrack?.duration || 0;
  const selectedTrackTime = selectedTrackDuration ? Math.min(selectedProgress?.currentTime || 0, selectedTrackDuration) : 0;
  const selectedTrackIndex = selectedBook?.tracks.findIndex((track) => track.id === selectedTrack?.id) ?? -1;
  const canSeek = Boolean(selectedFile && selectedTrackDuration);
  const markFeedback = lastBookmark && lastBookmark.trackId === selectedTrack?.id
    ? `已标记 ${formatClock(lastBookmark.timeSeconds)}`
    : "";
  const progressPercent = selectedTrackDuration ? Math.min(100, (selectedTrackTime / selectedTrackDuration) * 100) : 0;
  const bookProgress = getBookProgress(state, selectedBook?.id);
  const completedCount = selectedBook
    ? selectedBook.tracks.filter((track) => state.progress[selectedBook.id]?.tracks[track.id]?.completed).length
    : 0;
  const bookTotals = activePanel === "stats" ? books
    .map((book) => ({
      id: book.id,
      title: book.title,
      seconds: bookSeconds.get(book.id) || 0,
    }))
    .sort((a, b) => b.seconds - a.seconds || collator.compare(a.title, b.title)) : [];
  const statsYearOptions = useMemo(() => {
    const currentYear = Math.max(APP_START_YEAR, new Date().getFullYear());
    const yearsWithStats = Object.keys(state.stats)
      .map((day) => Number(day.slice(0, 4)))
      .filter((year) => Number.isInteger(year) && year >= APP_START_YEAR);
    const lastYear = Math.max(currentYear + FUTURE_STATS_YEARS, ...yearsWithStats);
    return Array.from({ length: lastYear - APP_START_YEAR + 1 }, (_, index) => APP_START_YEAR + index);
  }, [state.stats]);
  const statsYear = selectedStatsYear;
  const yearCalendar = useMemo(() => getYearCalendar(statsYear), [statsYear]);
  const yearSeconds = Object.entries(state.stats).reduce(
    (total, [day, stats]) => (day.startsWith(`${statsYear}-`) ? total + stats.seconds : total),
    0,
  );
  const storageUsage = storageInfo?.usage || 0;
  const storageQuota = storageInfo?.quota || 0;
  const storagePercent = storageQuota ? Math.min(100, (storageUsage / storageQuota) * 100) : 0;
  const heroStatus = reconnectNeeded
    ? `进度还在。请重新选择《${selectedBook?.title}》的文件夹，网页会自动接回上次章节。`
    : status;

  return (
    <div className={isPlayerCollapsed ? "app-shell player-is-collapsed" : "app-shell"}>
      <header className="topbar">
        <div>
          <p className="eyebrow">Audibooker</p>
          <h1>本地有声书播放器</h1>
        </div>
        <ThemeControl />
      </header>

      <main className="content">
        <section className="hero-panel">
          <div>
            <p className="label">继续播放</p>
            <h2>{selectedBook ? selectedBook.title : "还没有导入有声书"}</h2>
            <p className="muted">{heroStatus}</p>
          </div>
          <div className="hero-stats">
            <div>
              <strong>{books.length}</strong>
              <span>本书</span>
            </div>
            <div>
              <strong>{selectedBook ? `${completedCount}/${selectedBook.tracks.length}` : "0/0"}</strong>
              <span>已听章节</span>
            </div>
            <div>
              <strong>{formatDurationText(todayStats?.seconds || 0)}</strong>
              <span>今日</span>
            </div>
          </div>
        </section>

        <section className="panel import-panel">
          <div className="section-heading">
            <FolderOpen size={19} />
            <h2>{books.length > 0 ? "打开书库" : "导入一本书"}</h2>
          </div>
          <div className="primary-actions">
            {books.length > 0 && (
              <button type="button" onClick={handleRestoreCurrentBook} title="恢复当前书">
                <RefreshCw size={18} />
                <span>恢复当前书</span>
              </button>
            )}
            <button type="button" onClick={handleShowDirectoryPicker} title="选择文件夹">
              <FolderOpen size={18} />
              <span>{books.length > 0 ? "选择其他文件夹" : "选择文件夹"}</span>
            </button>
          </div>
          {pendingImportPlan && (
            <div className="import-preview">
              <div className="section-heading spread">
                <div>
                  <div className="inline-title">
                    <FolderOpen size={18} />
                    <h2>导入预览</h2>
                  </div>
                  <p className="muted">你选择的是《{pendingImportPlan.rootTitle}》。先确认导入方式，再写入书架。</p>
                </div>
              </div>
              <div className="import-preview-grid">
                <div>
                  <strong>{pendingImportPlan.entries.length}</strong>
                  <span>音频文件</span>
                </div>
                <div>
                  <strong>{pendingImportPlan.directEntries.length}</strong>
                  <span>当前层音频</span>
                </div>
                <div>
                  <strong>{pendingImportPlan.childGroups.length}</strong>
                  <span>含音频子文件夹</span>
                </div>
                <div>
                  <strong>{pendingImportPlan.ignoredFileCount}</strong>
                  <span>忽略的非音频</span>
                </div>
              </div>
              <div className="import-preview-lists">
                <div>
                  <span className="label">可拆分为</span>
                  <div className="import-folder-list">
                    {pendingImportPlan.directEntries.length > 0 && (
                      <span>
                        {pendingImportPlan.rootTitle}
                        <small>{pendingImportPlan.directEntries.length} 个音频</small>
                      </span>
                    )}
                    {pendingImportPlan.childGroups.map((group) => (
                      <span key={group.title}>
                        {group.title}
                        <small>{group.entries.length} 个音频</small>
                      </span>
                    ))}
                  </div>
                </div>
                {(pendingImportPlan.ignoredFolders.length > 0 || pendingImportPlan.ignoredFileCount > 0) && (
                  <div>
                    <span className="label">会忽略</span>
                    <p className="muted">
                      {pendingImportPlan.ignoredFileCount > 0 ? `${pendingImportPlan.ignoredFileCount} 个非音频文件` : ""}
                      {pendingImportPlan.ignoredFileCount > 0 && pendingImportPlan.ignoredFolders.length > 0 ? "，" : ""}
                      {pendingImportPlan.ignoredFolders.length > 0
                        ? `无音频文件夹：${pendingImportPlan.ignoredFolders.slice(0, 4).join("、")}${pendingImportPlan.ignoredFolders.length > 4 ? " 等" : ""}`
                        : ""}
                    </p>
                  </div>
                )}
              </div>
              <div className="import-preview-actions">
                <button type="button" onClick={() => importPlan(pendingImportPlan, "single")}>
                  合并为一本书
                </button>
                <button type="button" onClick={() => importPlan(pendingImportPlan, "split")}>
                  按子文件夹拆书
                </button>
                {pendingImportPlan.directEntries.length > 0 && (
                  <button type="button" onClick={() => importPlan(pendingImportPlan, "root-only")}>
                    只导入当前层
                  </button>
                )}
                <button className="ghost-button" type="button" onClick={() => setPendingImportPlan(undefined)}>
                  取消
                </button>
              </div>
            </div>
          )}
          <details className="fallback-import">
            <summary>备用导入方式</summary>
            <div className="import-grid">
              <label className="field">
                <span>多选音频时的书名</span>
                <input
                  value={bookTitleInput}
                  onChange={(event) => setBookTitleInput(event.target.value)}
                  placeholder="例如 Rich Dad Poor Dad"
                />
              </label>
              <div className="button-row">
                <label className="file-button" title="传统文件夹选择">
                  <Upload size={18} />
                  <span>兼容文件夹</span>
                  <input ref={directoryInputRef} type="file" multiple onChange={handleDirectoryInput} />
                </label>
                <label className="file-button" title="选择多个音频文件">
                  <FileAudio size={18} />
                  <span>多个音频</span>
                  <input
                    ref={multiInputRef}
                    type="file"
                    multiple
                    accept="audio/*,.mp3,.m4a,.m4b,.aac,.flac,.wav,.ogg,.opus,.webm"
                    onChange={handleMultiInput}
                  />
                </label>
              </div>
            </div>
          </details>
        </section>

        <nav className="tabs" aria-label="Audibooker 页面分区">
          <button
            className={activePanel === "library" ? "active" : ""}
            type="button"
            onClick={() => setActivePanel("library")}
          >
            <BookOpen size={18} />
            <span>书架</span>
          </button>
          <button
            className={activePanel === "stats" ? "active" : ""}
            type="button"
            onClick={() => setActivePanel("stats")}
          >
            <BarChart3 size={18} />
            <span>统计</span>
          </button>
          <button
            className={activePanel === "backup" ? "active" : ""}
            type="button"
            onClick={() => setActivePanel("backup")}
          >
            <Download size={18} />
            <span>导入导出</span>
          </button>
          <button
            className={activePanel === "data" ? "active" : ""}
            type="button"
            onClick={() => setActivePanel("data")}
          >
            <Database size={18} />
            <span>数据</span>
          </button>
        </nav>

        {activePanel === "library" && (
          <section className="workspace">
            <div className="panel">
              <div className="section-heading">
                <BookOpen size={19} />
                <h2>书架</h2>
              </div>
              <div className="book-list">
                {books.length === 0 && <p className="empty">导入一本书后，这里会显示书架。</p>}
                {books.map((book) => {
                  const progress = state.progress[book.id];
                  const track = book.tracks.find((item) => item.id === progress?.currentTrackId);
                  return (
                    <button
                      className={book.id === selectedBook?.id ? "book-row active" : "book-row"}
                      type="button"
                      key={book.id}
                      onClick={() => {
                        if (longPressTriggeredRef.current) {
                          longPressTriggeredRef.current = false;
                          return;
                        }
                        setSelectedBookId(book.id);
                        setSelectedTrackId(chooseInitialTrack(state, book));
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        deleteBook(book);
                      }}
                      onTouchCancel={clearBookLongPress}
                      onTouchEnd={clearBookLongPress}
                      onTouchMove={clearBookLongPress}
                      onTouchStart={() => startBookLongPress(book)}
                      title="左键打开，右键或长按删除"
                    >
                      <span className="book-mark">{book.title.slice(0, 1).toUpperCase()}</span>
                      <span>
                        <strong>{book.title}</strong>
                        <small>
                          {track ? `上次：${track.name}` : `${book.tracks.length} 个音频`}
                          {` · 累计 ${formatDurationText(bookSeconds.get(book.id) || 0)}`}
                        </small>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="panel">
              <div className="section-heading spread">
                <div>
                  <div className="inline-title">
                    <FileAudio size={19} />
                    <h2>章节</h2>
                  </div>
                  {selectedBook && (
                    <p className="muted">
                      {completedCount}/{selectedBook.tracks.length} 已听完
                    </p>
                  )}
                </div>
                {selectedBook && (
                  <button
                    className="ghost-button compact"
                    type="button"
                    onClick={() => {
                      setSelectedTrackId(chooseInitialTrack(state, selectedBook));
                      setSelectedBookId(selectedBook.id);
                    }}
                    title="继续播放"
                  >
                    <RefreshCw size={17} />
                    <span>继续</span>
                  </button>
                )}
              </div>
              <div className="track-list">
                {!selectedBook && <p className="empty">选择或导入一本书。</p>}
                {selectedBook?.tracks.map((track, index) => {
                  const progress = state.progress[selectedBook.id]?.tracks[track.id];
                  const active = selectedTrack?.id === track.id;
                  const hasFile = Boolean(sessionFiles[track.id]);
                  return (
                    <button
                      className={active ? "track-row active" : "track-row"}
                      type="button"
                      key={track.id}
                      onClick={() => selectTrack(track, { autoplay: Boolean(progress?.completed) })}
                    >
                      <span className="track-index">{`${index + 1}`.padStart(2, "0")}</span>
                      <span className="track-main">
                        <strong>{track.name}</strong>
                        <small>
                          {progress?.completed
                            ? "已听完"
                            : progress?.currentTime
                              ? `听到 ${formatClock(progress.currentTime)}`
                              : "未听"}
                          {!hasFile ? " · 需重新选择文件" : ""}
                        </small>
                      </span>
                      <span className={progress?.completed ? "status-dot done" : progress?.currentTime ? "status-dot mid" : "status-dot"} />
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {activePanel === "stats" && (
          <section className="stats-page">
            <div className="stats-overview">
              <article className="panel metric-card">
                <span>今日时长</span>
                <strong>{formatDurationText(todayStats?.seconds || 0)}</strong>
                <small>{todayStats ? `今天听了 ${Object.keys(todayStats.books).length} 本书` : "播放后开始累计"}</small>
              </article>
              <article className="panel metric-card">
                <span>总共时长</span>
                <strong>{formatDurationText(allTimeSeconds)}</strong>
                <small>共记录 {recordedDays} 天</small>
              </article>
              <article className="panel metric-card book-total-card">
                <span>每本书时长</span>
                <div className="book-total-list">
                  {bookTotals.length === 0 && <small>听书后会显示每本书累计时长</small>}
                  {bookTotals.map((book) => (
                    <div className="book-total-row" key={book.id}>
                      <span>{book.title}</span>
                      <strong>{formatDurationText(book.seconds)}</strong>
                    </div>
                  ))}
                </div>
              </article>
            </div>

            <div className="panel year-panel">
              <div className="section-heading year-heading">
                <div className="inline-title">
                  <BarChart3 size={19} />
                  <h2>{statsYear} 听书热力图</h2>
                </div>
                <div className="year-switcher" aria-label="选择统计年份">
                  {statsYearOptions.map((year) => (
                    <button
                      className={year === statsYear ? "active" : ""}
                      type="button"
                      key={year}
                      onClick={() => setSelectedStatsYear(year)}
                    >
                      {year}
                    </button>
                  ))}
                </div>
              </div>
              <p className="muted">{statsYear} 年累计 {formatDurationText(yearSeconds)}，每个格子代表一天。</p>
              <div className="year-heatmap-scroll">
                <div className="year-months" style={{ gridTemplateColumns: `repeat(${yearCalendar.weeks.length}, 14px)` }}>
                  {yearCalendar.monthLabels.map((label) => (
                    <span key={label.month} style={{ gridColumn: `${label.weekIndex + 1} / span 4` }}>
                      {MONTH_LABELS[label.month]}
                    </span>
                  ))}
                </div>
                <div className="year-heatmap-body">
                  <div className="weekday-labels" aria-hidden="true">
                    <span>一</span>
                    <span />
                    <span>三</span>
                    <span />
                    <span>五</span>
                    <span />
                    <span />
                  </div>
                  <div className="year-heatmap-grid" style={{ gridTemplateColumns: `repeat(${yearCalendar.weeks.length}, 14px)` }}>
                    {yearCalendar.weeks.flatMap((week, weekIndex) =>
                      week.map((day, dayIndex) => {
                        const seconds = state.stats[day.key]?.seconds || 0;
                        return (
                          <span
                            aria-label={`${day.key} ${formatDurationText(seconds)}`}
                            className={day.inYear ? "year-heat-cell" : "year-heat-cell outside"}
                            key={`${weekIndex}-${dayIndex}`}
                            style={{ background: day.inYear ? getHeatColor(seconds) : "transparent" }}
                            title={day.inYear ? `${day.key} ${formatDurationText(seconds)}` : ""}
                          />
                        );
                      }),
                    )}
                  </div>
                </div>
              </div>
              <div className="legend">
                <span>少</span>
                <span className="legend-cell one" />
                <span className="legend-cell two" />
                <span className="legend-cell three" />
                <span className="legend-cell four" />
                <span>多</span>
              </div>
            </div>
          </section>
        )}

        {activePanel === "backup" && (
          <section className="workspace">
            <div className="panel">
              <div className="section-heading">
                <Download size={19} />
                <h2>Markdown 备份</h2>
              </div>
              <p className="muted">
                导出文件会记录每日听书、每本书累计时长和当前停留位置。浏览器负责自动保存运行数据，Markdown 用来备份和查看。
              </p>
              <div className="backup-summary">
                <div>
                  <strong>{formatDurationText(allTimeSeconds)}</strong>
                  <span>全部累计</span>
                </div>
                <div>
                  <strong>{state.books.length}</strong>
                  <span>书籍记录</span>
                </div>
              </div>
            </div>
            <div className="panel">
              <div className="section-heading">
                <Download size={19} />
                <h2>备份与导入</h2>
              </div>
              <p className="muted">
                Markdown 适合阅读和归档；JSON 适合跨设备导入恢复。JSON 不包含音频文件，导入后仍需重新选择本地音频文件夹。
              </p>
              <div className="data-actions">
                <button type="button" onClick={handleExportMarkdown}>
                  <Download size={18} />
                  <span>导出 Markdown</span>
                </button>
                <button type="button" onClick={handleExportDataBackup}>
                  <Download size={18} />
                  <span>导出数据 JSON</span>
                </button>
                <button type="button" onClick={() => openDataImport("merge")}>
                  <Upload size={18} />
                  <span>合并导入 JSON</span>
                </button>
                <button className="danger-button" type="button" onClick={() => openDataImport("replace")}>
                  <Upload size={18} />
                  <span>覆盖导入 JSON</span>
                </button>
                <input
                  ref={dataInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(event) => void handleImportDataBackup(event)}
                  style={{ display: "none" }}
                />
              </div>
            </div>
          </section>
        )}

        {activePanel === "data" && (
          <section className="workspace">
            <div className="panel">
              <div className="section-heading">
                <Database size={19} />
                <h2>缓存与数据</h2>
              </div>
              <p className="muted">
                这里清理的是 Audibooker 当前网站能控制的数据。浏览器或系统自己临时复制的音频缓存，可能仍需要在 Chrome 的网站设置里清理。
              </p>
              <div className="storage-card">
                <div className="storage-row">
                  <span>当前网站占用估算</span>
                  <strong>{storageInfo ? formatBytes(storageUsage) : "不可用"}</strong>
                </div>
                <div className="storage-meter" aria-label="当前网站占用比例">
                  <div style={{ width: `${storagePercent}%` }} />
                </div>
                <p className="muted">
                  {storageInfo && storageQuota
                    ? `浏览器给当前站点的可用上限约 ${formatBytes(storageQuota)}。`
                    : "当前浏览器没有提供网站占用估算。"}
                </p>
              </div>
              <div className="data-actions">
                <button type="button" onClick={() => void refreshStorageEstimate()}>
                  <RefreshCw size={18} />
                  <span>刷新占用</span>
                </button>
                <button className="ghost-button" type="button" onClick={() => void handleClearSiteCache()}>
                  <Trash2 size={18} />
                  <span>清理网页缓存</span>
                </button>
                <button className="ghost-button" type="button" onClick={() => void handleForgetDirectory()}>
                  <FolderOpen size={18} />
                  <span>清除文件夹授权</span>
                </button>
              </div>
            </div>
            <div className="panel">
              <div className="section-heading">
                <Trash2 size={19} />
                <h2>删除记录</h2>
              </div>
              <p className="muted">
                电脑上可以右键书架里的书删除；手机上长按书名可以删除。删除只影响网页里的记录，不会删除本地音频文件。
              </p>
              <div className="data-actions">
                <button className="danger-button" type="button" onClick={() => void handleResetAppData()}>
                  <Trash2 size={18} />
                  <span>清空书架与统计</span>
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      <aside className={isPlayerCollapsed ? "player collapsed" : "player"}>
        <audio
          ref={audioRef}
          onTimeUpdate={() => handleTimeUpdate()}
          onLoadedMetadata={handleLoadedMetadata}
          onEnded={handleEnded}
          onPlay={() => setIsPlaying(true)}
          onPause={() => {
            setIsPlaying(audioRef.current?.paused === false);
            handleTimeUpdate(true, true);
          }}
          onSeeking={() => {
            seekingRef.current = true;
          }}
          onSeeked={() => {
            const audio = getCurrentAudio();
            if (!audio || audio.seeking) return;
            seekingRef.current = false;
            resetListeningSample(audio);
            handleTimeUpdate(true);
          }}
        />
        <div className="player-tools">
          <button
            className="player-fullscreen"
            type="button"
            aria-label="全屏播放器"
            aria-haspopup="dialog"
            onClick={openMobilePlayer}
            title="全屏播放器"
          >
            <Maximize size={20} />
          </button>
          <button
            className="player-toggle"
            type="button"
            aria-label={isPlayerCollapsed ? "展开播放器" : "收起播放器"}
            onClick={() => setIsPlayerCollapsed((collapsed) => !collapsed)}
            title={isPlayerCollapsed ? "展开播放器" : "收起播放器"}
          >
            {isPlayerCollapsed ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
        </div>
        <div className="player-meta">
          <strong>{selectedTrack?.name || "未选择音频"}</strong>
          <span>
            {selectedBook?.title || "导入后开始听书"} · {formatClock(selectedProgress?.currentTime || 0)}
          </span>
        </div>
        <div className="player-controls">
          <PreviousTrackButton
            label="上一章"
            size={18}
            disabled={!selectedFile && selectedTrackIndex <= 0}
            onPrevious={() => selectAdjacentTrack(-1)}
            onRestart={restartCurrentTrack}
          />
          <button type="button" onClick={() => seekBy(-15)} title="快退 15 秒">
            <Rewind size={18} />
          </button>
          <button className="play-button" type="button" onClick={togglePlayback} title="播放/暂停">
            {isPlaying ? <Pause size={21} /> : <Play size={21} />}
          </button>
          <button type="button" onClick={() => seekBy(15)} title="快进 15 秒">
            <FastForward size={18} />
          </button>
          <button type="button" onClick={() => selectAdjacentTrack(1)} title="下一章">
            <SkipForward size={18} />
          </button>
        </div>
        <div className="rate-row" role="group" aria-label="倍速">
          {[0.8, 1, 1.25, 1.5, 2].map((rate) => (
            <button
              className={state.playbackRate === rate ? "active" : ""}
              key={rate}
              type="button"
              onClick={() => setPlaybackRate(rate)}
            >
              {rate}x
            </button>
          ))}
        </div>
        {selectedTrack && (
          <div className="progress-row">
            <span className="progress-time">{formatClock(selectedTrackTime)}</span>
            <input
              aria-label="播放进度"
              className="progress-slider"
              disabled={!selectedFile || !selectedTrackDuration}
              max={selectedTrackDuration || 0}
              min="0"
              onChange={handleProgressChange}
              step="1"
              style={{ "--progress-percent": `${progressPercent}%` } as CSSProperties}
              type="range"
              value={selectedTrackTime}
            />
            <span className="progress-time">{formatClock(selectedTrackDuration)}</span>
          </div>
        )}
        {selectedBook && bookProgress?.currentTrackId && !selectedFile && (
          <p className="player-warning">进度还在。重新选择同一本书文件夹后，可以继续播放。</p>
        )}
      </aside>

      <dialog className="mobile-player" ref={mobilePlayerRef} aria-label="全屏播放器" onClose={exitMobileFullscreen}>
        <div className="mobile-player-screen" ref={mobilePlayerScreenRef}>
          <VolumeControl audioRef={audioRef} />
          <div className="mobile-player-mark">
            <button
              className="mobile-player-mark-button"
              type="button"
              aria-label="标记当前时间点"
              disabled={!canSeek}
              onClick={markCurrentTime}
            >
              {markFeedback ? <BookmarkCheck aria-hidden="true" /> : <BookmarkPlus aria-hidden="true" />}
            </button>
            <button
              className="mobile-player-exit"
              type="button"
              aria-label="退出全屏"
              autoFocus
              onClick={() => mobilePlayerRef.current?.close()}
            >
              <Minimize size={24} aria-hidden="true" />
            </button>
            <span className="mobile-player-mark-feedback" role="status">{markFeedback}</span>
          </div>

          <div className="mobile-player-seeks" role="group" aria-label="快退和快进">
            <button type="button" aria-label="快退 15 秒" disabled={!canSeek} onClick={() => seekBy(-15)}>
              <Rewind aria-hidden="true" />
            </button>
            <button type="button" aria-label="快进 15 秒" disabled={!canSeek} onClick={() => seekBy(15)}>
              <FastForward aria-hidden="true" />
            </button>
          </div>

          <div className="mobile-player-bottom">
            <div className="mobile-player-now">
              <div className="mobile-player-track">
                <strong>{selectedTrack?.name || "未选择音频"}</strong>
                <span>
                  {selectedFile
                    ? `${formatClock(selectedTrackTime)} / ${formatClock(selectedTrackDuration)}`
                    : selectedTrack ? "请先重新连接音频" : "从书架导入音频后即可播放"}
                </span>
              </div>
              <button
                className="mobile-player-play"
                type="button"
                disabled={!selectedFile}
                aria-label={isPlaying ? "暂停" : "播放"}
                onClick={togglePlayback}
              >
                {isPlaying ? <Pause size={34} /> : <Play size={34} />}
              </button>
            </div>
            <div className="mobile-player-chapters" role="group" aria-label="切换音频">
              <PreviousTrackButton
                label="上一个"
                size={34}
                disabled={!selectedFile && selectedTrackIndex <= 0}
                onPrevious={() => selectAdjacentTrack(-1)}
                onRestart={restartCurrentTrack}
              />
              <button
                type="button"
                aria-label="下一个"
                disabled={!selectedBook || selectedTrackIndex < 0 || selectedTrackIndex >= selectedBook.tracks.length - 1}
                onClick={() => selectAdjacentTrack(1)}
              >
                <SkipForward size={34} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </div>
  );
}

export default App;
