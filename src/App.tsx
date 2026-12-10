import { useState, useMemo, useEffect, useRef } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { MenuBar, Workspace } from './components/MenuBar';
import { TattooWorkspace } from './components/TattooWorkspace';
import { FixContext, ItemsUpdate, StaleSource, bakeSources, findStaleSources, fixAll, setPreviewSource } from './lib/fixes';
import { addDummyDrawables, duplicateDrawable, reorderDrawables } from './lib/drawables';
import { TextureClipboard, pasteTexturesAsReference, syncSharedTextures } from './lib/sharedTextures';
import { DrawableList, FilterMode, SelectMode } from './components/DrawableList';
import { ResizeHandle, usePaneSize } from './components/Resizable';
import { StatusBar } from './components/StatusBar';
import { InspectorPanel } from './components/InspectorPanel';
import { BulkEditPanel } from './components/BulkEditPanel';
import { ConsoleLog, LogEntry } from './components/ConsoleLog';
import { ExportModal } from './components/ExportModal';
import { JoaatModal } from './components/JoaatModal';
import { GameSetupModal, GameStatus } from './components/GameSetupModal';
import { SettingsModal } from './components/SettingsModal';
import { GitModal } from './components/GitModal';
import { AboutModal } from './components/AboutModal';
import { UpdateModal } from './components/UpdateModal';
import { ConfirmModal, DialogRequest } from './components/ConfirmModal';
import { ContextMenu, ContextMenuEntry, ContextMenuState } from './components/ContextMenu';
import { CreateProjectInput, ProjectSetupModal } from './components/ProjectSetupModal';
import { PedViewport } from './components/LazyPedViewport';
import type { LayeredSelection } from './components/PedViewport';
import { StandaloneViewport } from './components/StandaloneViewport';
import { isTauri, tauriInvoke } from './lib/tauri';
import {
  AppSettings,
  ClothItem,
  ComponentSlot,
  ExportFormat,
  ExportRequest,
  ExportResult,
  PedGender,
  Project,
  ProjectSettings,
  ScanResponse,
  Tattoo,
  UpdateCheckResult,
} from './types/cloth';

const DEFAULT_APP_SETTINGS: AppSettings = {
  gta_path: null,
  default_max_dim: 2048,
  default_texture_format: 'bc7',
  default_export_format: 'five_m_resource',
  git_track_cache_binaries: true,
  auto_check_updates: true,
  source_updates: 'ask',
  recent_projects: [],
};

const DEFAULT_SETTINGS: ProjectSettings = {
  pack_name: 'addon_cloth_pack',
  target_folder: '',
  format: 'five_m_resource',
  export_versioning: false,
  export_destination: 'addon_cloth_pack',
};

const SYNC_CHANNEL = 'opencloth_viewport_sync';

const APP_TITLE = 'WardrobeV - GTA V & FiveM Addon Cloth Studio';

// This webview is the dedicated pop-out viewport window.
const isStandaloneViewport =
  typeof window !== 'undefined' &&
  (window.location.search.includes('mode=viewport') || window.location.hash.includes('viewport'));

export function App() {
  return isStandaloneViewport ? <StandaloneViewport /> : <MainWindow />;
}

let logCounter = 0;

/** Narrowest the centre editor may get before the side panels give way. */
const MIN_EDITOR_WIDTH = 360;

/** Fit the list and viewport widths into the window, shrinking the viewport first. */
function fitPanes(windowWidth: number, list: number, view: number): [number, number] {
  let over = list + view + MIN_EDITOR_WIDTH + 8 - windowWidth; // 8: the two dividers
  if (over <= 0) return [list, view];
  if (view > 0) {
    const cut = Math.min(over, Math.max(0, view - 220));
    view -= cut;
    over -= cut;
  }
  if (over > 0) list -= Math.min(over, Math.max(0, list - 180));
  return [list, view];
}

/** `initialItems` is only used by tests / layout checks; the app starts empty. */
export function MainWindow({ initialItems = [] }: { initialItems?: ClothItem[] } = {}) {
  const [items, setItemsState] = useState<ClothItem[]>(initialItems);
  // The latest item list, ahead of React's render. Slow actions (scans, optimise, pickers)
  // read and update this so edits made while they run are never overwritten.
  const itemsRef = useRef<ClothItem[]>(initialItems);
  const refreshSeqRef = useRef(0);
  /** Replace the item list outright (no backend refresh). */
  const setItems = (next: ClothItem[]) => {
    refreshSeqRef.current++; // any in-flight refresh is now stale
    itemsRef.current = next;
    setItemsState(next);
  };
  const [tattoos, setTattoos] = useState<Tattoo[]>([]);
  const [settings, setSettings] = useState<ProjectSettings>(DEFAULT_SETTINGS);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [projectMeta, setProjectMeta] = useState<{ name: string; author: string; description: string }>({
    name: '',
    author: '',
    description: '',
  });
  const [isProjectModalOpen, setIsProjectModalOpen] = useState<boolean>(initialItems.length === 0);
  const hasProject = projectPath !== null;
  const projectDir = useMemo(() => {
    if (!projectPath) return null;
    const idx = Math.max(projectPath.lastIndexOf('\\'), projectPath.lastIndexOf('/'));
    return idx > 0 ? projectPath.slice(0, idx) : null;
  }, [projectPath]);
  const [isDirty, setIsDirty] = useState(false);
  const [workspace, setWorkspace] = useState<Workspace>('clothing');
  // Track the last clean state snapshot so React 19 StrictMode double-effects never falsely mark dirty.
  const cleanSnapshotRef = useRef({ items, tattoos, settings });

  // ---- Undo / redo: snapshots of the drawables and tattoos before each change.
  type HistoryEntry = { items: ClothItem[]; tattoos: Tattoo[] };
  const HISTORY_LIMIT = 100;
  const tattoosRef = useRef(tattoos);
  tattoosRef.current = tattoos;
  const undoRef = useRef<HistoryEntry[]>([]);
  const redoRef = useRef<HistoryEntry[]>([]);
  const lastRecordRef = useRef<{ kind: 'items' | 'tattoos'; at: number } | null>(null);
  const [historySize, setHistorySize] = useState({ undo: 0, redo: 0 });
  const syncHistorySize = () => setHistorySize({ undo: undoRef.current.length, redo: redoRef.current.length });
  /**
   * Remember the state before a change. Tattoo edits arrive on every keystroke or slider move,
   * so tattoo changes less than a second apart are one step.
   */
  const recordHistory = (kind: 'items' | 'tattoos') => {
    const now = performance.now();
    const last = lastRecordRef.current;
    lastRecordRef.current = { kind, at: now };
    if (kind === 'tattoos' && last?.kind === 'tattoos' && now - last.at < 1000) return;
    undoRef.current.push({ items: itemsRef.current, tattoos: tattoosRef.current });
    if (undoRef.current.length > HISTORY_LIMIT) undoRef.current.shift();
    redoRef.current = [];
    syncHistorySize();
  };
  const clearHistory = () => {
    undoRef.current = [];
    redoRef.current = [];
    lastRecordRef.current = null;
    syncHistorySize();
  };
  const changeTattoos = (next: Tattoo[]) => {
    recordHistory('tattoos');
    tattoosRef.current = next;
    setTattoos(next);
  };
  const [selectedGender, setSelectedGender] = useState<PedGender>('male');
  const [selectedId, setSelectedId] = useState<string | null>(initialItems[0]?.id ?? null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeTextureIndex, setActiveTextureIndex] = useState<number>(0);
  const [layeredItems, setLayeredItems] = useState<Record<string, LayeredSelection>>({});

  // Derived, so it always reflects the latest item data (e.g. after a re-index).
  const selectedItem = useMemo(
    () => (selectedId ? items.find((i) => i.id === selectedId) ?? null : null),
    [items, selectedId]
  );

  useEffect(() => {
    setActiveTextureIndex(0);
  }, [selectedId]);

  useEffect(() => {
    if (selectedItem && activeTextureIndex >= selectedItem.textures.length && selectedItem.textures.length > 0) {
      setActiveTextureIndex(0);
    }
  }, [selectedItem, activeTextureIndex]);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');

  // Resizable layout (sizes persist between sessions).
  const listPane = usePaneSize('list', 300, 200, 640);
  const viewPane = usePaneSize('viewport', 380, 260, 1000);
  const logPane = usePaneSize('log', 120, 48, 520);
  const [logOpen, setLogOpen] = useState(true);
  // Saved sizes can add up to more than a smaller window: shrink the side panels (viewport
  // first) so the editor always keeps a usable width, without changing the saved sizes.
  const [windowSize, setWindowSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setWindowSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [busy, setBusy] = useState<string | null>(null);
  const withBusy = async <T,>(label: string, fn: () => Promise<T>): Promise<T> => {
    setBusy(label);
    try {
      return await fn();
    } finally {
      setBusy(null);
    }
  };

  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: 'init',
      timestamp: new Date().toLocaleTimeString(),
      level: 'info',
      message: 'WardrobeV initialized. Ready for project folder.',
    },
  ]);

  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('five_m_resource');
  const [isJoaatModalOpen, setIsJoaatModalOpen] = useState(false);
  const [isGameSetupModalOpen, setIsGameSetupModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isGitModalOpen, setIsGitModalOpen] = useState(false);
  const [isAboutModalOpen, setIsAboutModalOpen] = useState(false);
  const [appVersion, setAppVersion] = useState<string>('0.2.7');
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [dialog, setDialog] = useState<DialogRequest | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const openContextMenu = (x: number, y: number, menuItems: ContextMenuEntry[]) => setContextMenu({ x, y, items: menuItems });
  const handleRevealPath = async (path: string) => {
    try {
      await tauriInvoke('reveal_in_explorer', { path });
    } catch (err) {
      addLog(`Could not open file location: ${String(err)}`, 'error');
    }
  };
  const [gameStatus, setGameStatus] = useState<GameStatus | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const askConfirm = (title: string, message: string, opts?: { confirmLabel?: string; danger?: boolean }) =>
    new Promise<boolean>((resolve) =>
      setDialog({ title, message, ...opts, resolve: (r) => resolve(Boolean(r)) })
    );

  const askPrompt = (title: string, message: string, defaultValue: string, type: 'text' | 'number' = 'text') =>
    new Promise<string | null>((resolve) =>
      setDialog({
        title,
        message,
        prompt: { defaultValue, type },
        resolve: (r) => resolve(typeof r === 'string' ? r : null),
      })
    );

  const [is3DPreviewOpen, setIs3DPreviewOpen] = useState(true);
  const [is3DPreviewPoppedOut, setIs3DPreviewPoppedOut] = useState(false);

  const addLog = (message: string, level: LogEntry['level'] = 'info') => {
    const entry: LogEntry = {
      id: `log-${++logCounter}`,
      timestamp: new Date().toLocaleTimeString(),
      level,
      message,
    };
    setLogs((prev) => [entry, ...prev.slice(0, 199)]);
  };

  useEffect(() => {
    const snap = cleanSnapshotRef.current;
    // Undoing back to the saved state makes the project clean again.
    setIsDirty(!(snap.items === items && snap.tattoos === tattoos && snap.settings === settings));
  }, [items, tattoos, settings]);

  const confirmDiscard = async () =>
    !isDirty || askConfirm('Unsaved Changes', 'You have unsaved changes. Discard them?', { confirmLabel: 'Discard', danger: true });

  // Guard native window close when there are unsaved changes. While this listener exists Tauri
  // leaves closing to it: the wrapper destroys the window unless preventDefault() is called,
  // which needs the core:window:allow-destroy permission (capabilities/default.json).
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (!dirtyRef.current) return;
        event.preventDefault();
        const ok = await askConfirm('Unsaved Changes', 'You have unsaved changes. Close WardrobeV anyway?', {
          confirmLabel: 'Close without saving',
          danger: true,
        });
        if (ok) {
          dirtyRef.current = false;
          getCurrentWindow()
            .destroy()
            .catch((err) => addLog(`Could not close the window: ${String(err)}`, 'error'));
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  // Window title: the project's name, with a * while there are unsaved changes.
  useEffect(() => {
    const fileName = projectPath?.split(/[\\/]/).pop()?.replace(/\.wvproj$/i, '') ?? '';
    const name = projectMeta.name.trim() || fileName;
    const title = name ? `${name}${isDirty ? '*' : ''} - WardrobeV` : `${isDirty ? '*' : ''}${APP_TITLE}`;
    document.title = title;
    if (isTauri) getCurrentWindow().setTitle(title).catch(() => {});
  }, [isDirty, projectMeta.name, projectPath]);

  const handleGenderChange = (gender: PedGender) => {
    setSelectedGender(gender);
    if (selectedItem && selectedItem.gender !== gender) setSelectedId(null);
  };

  const handleSelectItem = (item: ClothItem) => {
    setSelectedId(item.id);
    if (item.gender !== 'unknown' && item.gender !== selectedGender) {
      setSelectedGender(item.gender);
    }
  };

  // ---- Pop-out viewport window

  const handleTogglePopOut = async () => {
    if (is3DPreviewPoppedOut) {
      try {
        await tauriInvoke('close_popout_viewport');
      } catch (err) {
        console.warn('Failed to close native window:', err);
      }
      setIs3DPreviewPoppedOut(false);
      setIs3DPreviewOpen(true);
    } else {
      // Outside Tauri a floating in-page panel is used instead of a native window.
      if (isTauri) {
        try {
          await tauriInvoke('open_popout_viewport');
        } catch (err) {
          addLog(`Could not open the 3D viewport window: ${String(err)}`, 'error');
          return;
        }
      }
      setIs3DPreviewOpen(true);
      setIs3DPreviewPoppedOut(true);
    }
  };

  // Push current selection & layers to the pop-out window whenever they change, and answer its messages.
  const handleSetPreviewSourceRef = useRef<(itemId: string, path: string | null) => void>(() => {});
  const syncRef = useRef({
    gender: selectedGender,
    item: selectedItem,
    textureIndex: activeTextureIndex,
    allItems: items,
    layeredItems,
  });
  syncRef.current = {
    gender: selectedGender,
    item: selectedItem,
    textureIndex: activeTextureIndex,
    allItems: items,
    layeredItems,
  };

  useEffect(() => {
    const channel = new BroadcastChannel(SYNC_CHANNEL);
    channel.postMessage({
      type: 'SYNC_STATE',
      gender: selectedGender,
      item: selectedItem,
      textureIndex: activeTextureIndex,
      allItems: items,
      layeredItems,
    });
    channel.close();
  }, [selectedGender, selectedItem, activeTextureIndex, items, layeredItems]);

  useEffect(() => {
    const channel = new BroadcastChannel(SYNC_CHANNEL);
    channel.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data.type === 'REQUEST_SYNC') {
        channel.postMessage({ type: 'SYNC_STATE', ...syncRef.current });
      } else if (data.type === 'GENDER_CHANGED') {
        setSelectedGender(data.gender);
        if (syncRef.current.item && syncRef.current.item.gender !== data.gender) setSelectedId(null);
      } else if (data.type === 'LAYERS_CHANGED' && data.layeredItems) {
        setLayeredItems(data.layeredItems);
      } else if (data.type === 'SET_PREVIEW_SOURCE' && typeof data.itemId === 'string') {
        handleSetPreviewSourceRef.current(data.itemId, data.path ?? null);
      } else if (data.type === 'DOCK_BACK' || data.type === 'POPOUT_CLOSED') {
        setIs3DPreviewPoppedOut(false);
        setIs3DPreviewOpen(true);
      }
    };
    return () => channel.close();
  }, []);

  // ---- Game detection

  const checkGame = async () => {
    if (!isTauri) return;
    try {
      const res = await tauriInvoke<GameStatus>('check_game_installation');
      setGameStatus(res);
      if (res.found) addLog(`GTA V installation detected: ${res.game_path}`, 'info');
      else addLog('GTA V not found automatically. Configure in Tools -> GTA V Setup.', 'warn');
    } catch (err) {
      addLog(`GTA V detection failed: ${String(err)}`, 'warn');
    }
  };

  const runUpdateCheck = async (silent: boolean) => {
    if (!isTauri) {
      if (!silent) {
        setUpdateError('Auto-updater is only available in the desktop app.');
        setIsUpdateModalOpen(true);
      }
      return;
    }
    if (!silent) {
      setIsUpdateModalOpen(true);
      setUpdateError(null);
    }
    setIsCheckingUpdate(true);
    try {
      const res = await tauriInvoke<UpdateCheckResult>('check_for_updates');
      setUpdateInfo(res);
      setUpdateError(null);
      if (res.update_available) {
        addLog(`Update available: ${res.tag_name} (current v${res.current_version}).`, 'info');
        setIsUpdateModalOpen(true);
      } else if (!silent) {
        addLog(`WardrobeV v${res.current_version} is up to date.`, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!silent) {
        setUpdateError(msg);
        addLog(`Update check failed: ${msg}`, 'warn');
      }
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async (assetUrl: string, assetName: string) => {
    addLog(`Downloading update ${assetName}...`, 'info');
    const path = await tauriInvoke<string>('install_update', { assetUrl, assetName });
    addLog(`Launched installer from ${path}.`, 'success');
  };

  useEffect(() => {
    checkGame();
    if (isTauri) {
      tauriInvoke<string>('get_app_version')
        .then((v) => setAppVersion(v))
        .catch(() => {});
      tauriInvoke<AppSettings>('get_app_settings')
        .then((s) => {
          setAppSettings(s);
          if (s.auto_check_updates !== false) {
            runUpdateCheck(true);
          }
        })
        .catch(() => {});
      tauriInvoke<string | null>('get_launch_file')
        .then((file) => {
          if (file) openProjectAt(file);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Stats

  const conflictCount = useMemo(() => items.filter((i) => i.status === 'conflict').length, [items]);
  const findingCount = useMemo(() => items.filter((i) => i.findings.length > 0).length, [items]);

  const displayedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filterMode === 'conflicts' && item.status !== 'conflict') return false;
      if (filterMode === 'warnings' && item.findings.length === 0) return false;
      if (q) {
        const matches =
          item.drawable_file.filename.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q) ||
          item.drawable_index.toString().includes(q) ||
          item.drawable_file.joaat_hex.toLowerCase().includes(q) ||
          item.slot.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [items, filterMode, searchQuery]);

  // ---- Project actions

  const requireProject = (): boolean => {
    if (hasProject) return true;
    addLog('Create or open a WardrobeV project before importing clothing assets.', 'warn');
    setIsProjectModalOpen(true);
    return false;
  };

  const handleOpenFolder = async () => {
    if (!requireProject()) return;
    let path: string | null;
    if (isTauri) {
      try {
        path = await tauriInvoke<string | null>('select_folder');
      } catch (err) {
        addLog(`Folder picker failed: ${String(err)}`, 'error');
        return;
      }
    } else {
      addLog('Opening folders needs the desktop app (npm run tauri dev).', 'warn');
      return;
    }
    if (!path?.trim()) return;

    addLog(`Scanning directory '${path}'...`, 'info');
    try {
      const res = await withBusy('Scanning folder and checking textures...', () =>
        tauriInvoke<ScanResponse>('scan_cloth_folder', { path: path!.trim() })
      );
      if (res.items.length === 0) {
        addLog(`No valid .ydd clothing drawables found in '${path}'.`, 'warn');
        return;
      }
      const known = new Set(itemsRef.current.map((i) => i.id));
      const fresh = res.items.filter((i) => !known.has(i.id));
      await commitItems((latest) => [...latest, ...fresh.filter((f) => !latest.some((i) => i.id === f.id))]);
      setSelectedIds(new Set());
      setSelectedId((fresh[0] ?? res.items[0]).id);
      addLog(
        `Loaded ${res.items.length} drawables, ${res.summary.total_textures} textures (${res.summary.conflicts_count} conflicts).`,
        res.summary.conflicts_count > 0 ? 'warn' : 'success'
      );
      if (res.orphaned_textures.length > 0) {
        addLog(`${res.orphaned_textures.length} texture file(s) did not match any drawable.`, 'warn');
      }
    } catch (err) {
      addLog(`Failed to scan folder: ${String(err)}`, 'error');
    }
  };

  const handleImportResource = async () => {
    if (!requireProject()) return;
    let path: string | null = null;
    try {
      path = await tauriInvoke<string | null>('pick_fivem_manifest');
    } catch (err) {
      addLog(`Manifest picker failed: ${String(err)}`, 'error');
      return;
    }
    if (!path?.trim()) return;
    addLog(`Importing FiveM resource from '${path}'...`, 'info');
    try {
      const res = await withBusy('Importing FiveM resource into project Cache...', () =>
        tauriInvoke<{
          resource_name: string;
          items: ClothItem[];
          tattoos: Tattoo[];
          orphaned_textures_count: number;
          warnings: string[];
        }>('import_fivem_resource', {
          resourceDir: path.trim(),
          projectDir,
          copyIntoCache: true,
        })
      );
      const known = new Set(itemsRef.current.map((i) => i.id));
      const fresh = res.items.filter((i) => !known.has(i.id));
      await commitItems((latest) => [...latest, ...fresh.filter((f) => !latest.some((i) => i.id === f.id))]);
      if (res.tattoos.length > 0) {
        changeTattoos([...tattoosRef.current, ...res.tattoos]);
      }
      if (fresh[0] ?? res.items[0]) setSelectedId((fresh[0] ?? res.items[0]).id);
      addLog(
        `Imported resource '${res.resource_name}': ${res.items.length} drawable(s), ${res.tattoos.length} tattoo(s).`,
        'success'
      );
      res.warnings.forEach((w) => addLog(w, 'warn'));
    } catch (err) {
      addLog(`Resource import failed: ${String(err)}`, 'error');
    }
  };

  const handleBrowseFolder = async (): Promise<string | null> => {
    try {
      return await tauriInvoke<string | null>('select_folder');
    } catch {
      return null;
    }
  };

  const handleSelectGameFolder = async (): Promise<string | null> => {
    try {
      return await tauriInvoke<string | null>('select_gta_directory');
    } catch {
      return null;
    }
  };

  const handleExtractGameAssets = async (customPath?: string): Promise<string> => {
    addLog('Extracting decryption keys and base ped meshes from GTA5.exe...', 'info');
    try {
      const res = await tauriInvoke<string>('extract_base_game_assets', { customPath });
      addLog(res, 'success');
      // Every open 3D viewport (docked and pop-out) reloads the base ped.
      const channel = new BroadcastChannel(SYNC_CHANNEL);
      channel.postMessage({ type: 'BASE_PED_EXTRACTED' });
      channel.close();
      return res;
    } catch (err) {
      addLog(`Key extraction error: ${String(err)}`, 'error');
      throw err;
    }
  };

  const resetProject = (project: Project | null, path: string | null) => {
    const nextItems = project?.items ?? [];
    const nextTattoos = project?.tattoos ?? [];
    const nextSettings = { ...DEFAULT_SETTINGS, ...(project?.settings ?? {}) };
    cleanSnapshotRef.current = { items: nextItems, tattoos: nextTattoos, settings: nextSettings };
    clearHistory();
    setItems(nextItems);
    setTattoos(nextTattoos);
    setSettings(nextSettings);
    setProjectPath(path);
    setProjectMeta({
      name: project?.name ?? '',
      author: project?.author ?? '',
      description: project?.description ?? '',
    });
    setIsDirty(false);
    setSelectedId(nextItems[0]?.id ?? null);
    setSelectedIds(new Set());
  };

  const refreshAppSettings = () => {
    if (!isTauri) return;
    tauriInvoke<AppSettings>('get_app_settings')
      .then((s) => setAppSettings(s))
      .catch(() => {});
  };

  const handleNewProject = async () => {
    if (!(await confirmDiscard())) return;
    setIsProjectModalOpen(true);
  };

  const handleCloseProject = async () => {
    if (!(await confirmDiscard())) return;
    resetProject(null, null);
    setIsProjectModalOpen(true);
    addLog('Closed current project.', 'info');
  };

  const handleCreateProject = async (input: CreateProjectInput) => {
    const res = await tauriInvoke<{ path: string; project: Project }>('create_project_workspace', {
      rootDir: input.root_dir,
      name: input.name,
      author: input.author,
      description: input.description,
      packName: input.pack_name,
      format: input.format,
      exportVersioning: input.export_versioning,
    });
    resetProject(res.project, res.path);
    setIsProjectModalOpen(false);
    refreshAppSettings();
    addLog(`Created project '${res.project.name}' at ${res.path}`, 'success');
  };

  const openProjectAt = async (path: string) => {
    try {
      const project = await tauriInvoke<Project>('load_project', { path });
      if (project.recovery_mode) {
        const ok = await askConfirm(
          'FiveM Export Recovery Copy',
          `This file (${path.split(/[\\/]/).pop()}) is a FiveM export recovery backup. Choose a new Project Folder to rebuild and save a full WardrobeV project?`,
          { confirmLabel: 'Choose Project Folder...' }
        );
        if (!ok) return;
        const newRoot = await handleBrowseFolder();
        if (!newRoot) return;
        const recovered = await withBusy('Rebuilding project from FiveM export...', () =>
          tauriInvoke<{ path: string; project: Project }>('recover_project', {
            recoveryFile: path,
            newRootDir: newRoot,
          })
        );
        resetProject(recovered.project, recovered.path);
        setIsProjectModalOpen(false);
        refreshAppSettings();
        addLog(`Recovered project '${recovered.project.name}' into ${recovered.path}`, 'success');
        return;
      }
      resetProject(project, path);
      setIsProjectModalOpen(false);
      refreshAppSettings();
      const missing = project.items.filter((i) => i.findings.some((f) => f.code === 'missing_file')).length;
      addLog(`Opened ${path} (${project.items.length} drawables, ${project.tattoos.length} tattoos).`, 'success');
      if (missing > 0) addLog(`${missing} item(s) reference files that no longer exist.`, 'warn');
      if (project.tattoos.length > 0) {
        const missingTats = await tauriInvoke<string[]>('check_missing_tattoos', { tattoos: project.tattoos }).catch(() => []);
        if (missingTats.length > 0) addLog(`${missingTats.length} tattoo image(s) missing: ${missingTats.join(', ')}`, 'warn');
      }
    } catch (err) {
      addLog(`Could not open project: ${String(err)}`, 'error');
    }
  };

  const handleConvertGrzyProject = async () => {
    if (!(await confirmDiscard())) return;
    try {
      const grzyJsonPath = await tauriInvoke<string | null>('pick_grzy_project_file');
      if (!grzyJsonPath) return;
      const ok = await askConfirm(
        'Convert grzyClothTool Project',
        'Choose a destination folder for the new WardrobeV project workspace (Cache/, Exports/, and .wvproj).',
        { confirmLabel: 'Choose Project Folder...' }
      );
      if (!ok) return;
      const newRootDir = await handleBrowseFolder();
      if (!newRootDir) return;
      const res = await withBusy('Converting grzyClothTool project...', () =>
        tauriInvoke<{
          path: string;
          project: Project;
          reserved_drawables: number;
          missing_files: number;
          warnings: string[];
        }>('convert_grzy_project', { grzyJsonPath, newRootDir })
      );
      resetProject(res.project, res.path);
      setIsProjectModalOpen(false);
      refreshAppSettings();
      addLog(
        `Converted grzyClothTool project '${res.project.name}' (${res.project.items.length} drawables) into ${res.path}`,
        'success'
      );
      res.warnings.forEach((w) => addLog(w, 'warn'));
    } catch (err) {
      addLog(`grzyClothTool conversion failed: ${String(err)}`, 'error');
    }
  };

  const handleCloneProject = async () => {
    if (!(await confirmDiscard())) return;
    const url = await askPrompt(
      'Clone Git Project',
      'Enter the remote Git repository URL (e.g. https://github.com/org/cloth-pack.git):',
      ''
    );
    if (!url || !url.trim()) return;
    const targetDir = await handleBrowseFolder();
    if (!targetDir) return;
    const repoName =
      url
        .trim()
        .replace(/\/+$/, '')
        .split('/')
        .pop()
        ?.replace(/\.git$/i, '') || 'wardrobev-project';
    const sep = targetDir.includes('\\') ? '\\' : '/';
    const cloneDest = `${targetDir.replace(/[\\/]+$/, '')}${sep}${repoName}`;
    try {
      const res = await withBusy('Cloning Git repository...', () =>
        tauriInvoke<{ cloned_dir: string; project_file: string | null }>('git_clone_project', {
          url: url.trim(),
          targetDir: cloneDest,
        })
      );
      addLog(`Cloned Git repository into ${res.cloned_dir}`, 'success');
      if (res.project_file) {
        await openProjectAt(res.project_file);
      } else {
        addLog(`Cloned into ${res.cloned_dir}, but no .wvproj file was found in the root.`, 'warn');
      }
    } catch (err) {
      addLog(`Git clone failed: ${String(err)}`, 'error');
    }
  };

  const handleOpenProject = async () => {
    if (!(await confirmDiscard())) return;
    try {
      const path = await tauriInvoke<string | null>('pick_project_file', { save: false });
      if (!path) return;
      await openProjectAt(path);
    } catch (err) {
      addLog(`Could not open project: ${String(err)}`, 'error');
    }
  };

  const saveTo = async (path: string) => {
    const items = itemsRef.current;
    const project: Project = {
      version: 1,
      name: projectMeta.name,
      author: projectMeta.author,
      description: projectMeta.description,
      recovery_mode: false,
      items,
      tattoos,
      settings,
    };
    // Files from outside the project folder were copied into its Cache/: use the copies.
    const moved = new Map(await tauriInvoke<[string, string][]>('save_project', { path, project }));
    const editedMeanwhile = itemsRef.current !== items;
    let savedItems = items;
    let savedTattoos = tattoos;
    if (moved.size > 0) {
      const mv = (p: string) => moved.get(p) ?? p;
      const relocate = (list: ClothItem[]) =>
        list.map((i) => ({
          ...i,
          drawable_file: { ...i.drawable_file, path: mv(i.drawable_file.path) },
          first_person_path: i.first_person_path ? mv(i.first_person_path) : i.first_person_path,
          textures: i.textures.map((t) => ({
            ...t,
            file: { ...t.file, path: mv(t.file.path) },
            source_path: t.source_path ? mv(t.source_path) : t.source_path,
          })),
        }));
      savedTattoos = tattoos.map((t) => ({ ...t, image_path: mv(t.image_path) }));
      setTattoos((prev) => (prev === tattoos ? savedTattoos : prev.map((t) => ({ ...t, image_path: mv(t.image_path) }))));
      // Not an edit: the same files, now inside the project. Older undo steps are relocated too.
      await commitItems(relocate, { record: false });
      const relocateEntry = (e: HistoryEntry): HistoryEntry => ({
        items: relocate(e.items),
        tattoos: e.tattoos.map((t) => ({ ...t, image_path: mv(t.image_path) })),
      });
      undoRef.current = undoRef.current.map(relocateEntry);
      redoRef.current = redoRef.current.map(relocateEntry);
      savedItems = itemsRef.current;
      addLog(`Copied ${moved.size} file(s) into the project's Cache folder.`, 'info');
    }
    cleanSnapshotRef.current = { items: savedItems, tattoos: savedTattoos, settings };
    setProjectPath(path);
    // Edits made while the file was being written are still unsaved.
    if (!editedMeanwhile) setIsDirty(false);
    refreshAppSettings();
    addLog(`Saved ${path}`, 'success');
  };

  const handleSaveProjectAs = async () => {
    try {
      const path = await tauriInvoke<string | null>('pick_project_file', {
        save: true,
        defaultName: `${settings.pack_name || 'wardrobev_project'}.wvproj`,
      });
      if (path) await saveTo(path.toLowerCase().endsWith('.wvproj') ? path : `${path}.wvproj`);
    } catch (err) {
      addLog(`Save failed: ${String(err)}`, 'error');
    }
  };

  const handleSaveProject = async () => {
    if (!projectPath) return handleSaveProjectAs();
    try {
      await saveTo(projectPath);
    } catch (err) {
      addLog(`Save failed: ${String(err)}`, 'error');
    }
  };

  const handleAddDrawables = async (gender: 'male' | 'female') => {
    if (!requireProject()) return;
    try {
      const paths = await tauriInvoke<string[]>('pick_files', { kind: 'ydd' });
      if (paths.length === 0) return;
      const before = new Set(itemsRef.current.map((i) => i.id));
      const next = await withBusy(`Adding ${paths.length} drawable(s)...`, () =>
        tauriInvoke<ClothItem[]>('add_drawables', { paths, gender, items: itemsRef.current })
      );
      const added = next.filter((i) => !before.has(i.id));
      await commitItems((latest) => [...latest, ...added.filter((a) => !latest.some((i) => i.id === a.id))]);
      if (added[0]) setSelectedId(added[0].id);
      addLog(
        `Added ${added.length} ${gender} drawable(s)${paths.length > added.length ? ` (${paths.length - added.length} already in the project)` : ''}.`,
        'success'
      );
    } catch (err) {
      addLog(`Could not add drawables: ${String(err)}`, 'error');
    }
  };

  /**
   * Apply a change to the latest item list, then ask the backend to re-derive file names
   * and conflict status. A refresh that returns after a newer change is dropped (the newer
   * change runs its own refresh), so quick successive edits never undo each other.
   */
  const commitItems = async (update: ItemsUpdate, opts: { record?: boolean } = {}) => {
    const raw = typeof update === 'function' ? update(itemsRef.current) : update;
    // A change to a linked texture applies to all its copies.
    const next = syncSharedTextures(itemsRef.current, raw);
    if (next === itemsRef.current) return;
    if (opts.record !== false) recordHistory('items');
    setItems(next); // optimistic, so the UI responds immediately
    const seq = refreshSeqRef.current;
    try {
      const refreshed = await tauriInvoke<ClothItem[]>('refresh_items', { items: next });
      if (seq === refreshSeqRef.current) {
        itemsRef.current = refreshed;
        setItemsState(refreshed);
      }
    } catch (err) {
      addLog(`Could not update item names/status: ${String(err)}`, 'error');
    }
  };

  const fixContext: FixContext = {
    items,
    getItems: () => itemsRef.current,
    commit: commitItems,
    log: addLog,
    maxDim: appSettings.default_max_dim,
    textureFormat: appSettings.default_texture_format || 'bc7',
    projectDir,
  };
  const fixContextRef = useRef(fixContext);
  fixContextRef.current = fixContext;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const dialogRef = useRef(dialog);
  dialogRef.current = dialog;

  // Linked source files saved since their last bake: update the textures, ask first, or
  // leave them, per the setting. A never-baked link only reacts to saves after it is first
  // seen, and a declined update is not offered again until the file is saved again.
  const handledSourcesRef = useRef<Map<string, number>>(new Map());
  const sourceUpdates = appSettings.source_updates ?? 'ask';
  useEffect(() => {
    if (!isTauri || sourceUpdates === 'off') return;
    let checking = false;
    let alive = true;
    const check = async () => {
      if (checking || busyRef.current !== null || dialogRef.current !== null || document.hidden) return;
      checking = true;
      try {
        const items = itemsRef.current;
        const handled = handledSourcesRef.current;
        const key = (s: StaleSource) => `${s.itemId}|${s.source}`;
        const stale = (await findStaleSources(items)).filter((s) => {
          const tex = items.find((i) => i.id === s.itemId)?.textures.find((t) => t.file.path === s.texturePath);
          const seen = handled.get(key(s));
          if (tex?.live_baked_stamp == null && seen === undefined) {
            handled.set(key(s), s.stamp);
            return false;
          }
          return seen !== s.stamp;
        });
        if (!alive || stale.length === 0) return;
        stale.forEach((s) => handled.set(key(s), s.stamp));
        if (sourceUpdates === 'ask') {
          const names = [...new Set(stale.map((s) => s.source.split(/[\\/]/).pop()))];
          const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
          const ok = await askConfirm(
            'Source File Updated',
            `${list} ${names.length === 1 ? 'was' : 'were'} saved. Update ${stale.length === 1 ? 'the texture' : `${stale.length} textures`} now?`,
            { confirmLabel: 'Update' }
          );
          if (!ok || !alive) return;
        }
        const n = await withBusy('Updating textures from source files...', () => bakeSources(fixContextRef.current, stale));
        if (n > 0) addLog(`Updated ${n} texture(s) from their source files.`, 'success');
      } catch (err) {
        addLog(`Could not check linked source files: ${String(err)}`, 'warn');
      } finally {
        checking = false;
      }
    };
    const timer = setInterval(check, 2000);
    window.addEventListener('focus', check);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceUpdates]);

  /** Step back (or forward) through the history. */
  const stepHistory = (dir: 'undo' | 'redo') => {
    const from = dir === 'undo' ? undoRef.current : redoRef.current;
    const to = dir === 'undo' ? redoRef.current : undoRef.current;
    const entry = from.pop();
    if (!entry) return;
    to.push({ items: itemsRef.current, tattoos: tattoosRef.current });
    lastRecordRef.current = null;
    syncHistorySize();
    tattoosRef.current = entry.tattoos;
    setTattoos(entry.tattoos);
    // Re-derive names and statuses, as for any change.
    commitItems(entry.items, { record: false });
  };
  const handleUndo = () => stepHistory('undo');
  const handleRedo = () => stepHistory('redo');

  const handleFixAll = async () => {
    if (items.length === 0) return addLog('Nothing to fix. Load some drawables first.', 'warn');
    addLog('Applying automatic fixes...', 'info');
    try {
      const { count: n, items: updated } = await withBusy('Applying fixes...', () => fixAll(fixContext));
      addLog(n === 0 ? 'No automatic fixes were needed.' : `Applied ${n} fix(es).`, n === 0 ? 'info' : 'success');
      const manual = updated.filter((i) => i.findings.some((f) => ['gender_guessed', 'unrecognised_name', 'missing_file', 'oversized_drawable'].includes(f.code))).length;
      if (manual > 0) addLog(`${manual} item(s) still need a decision from you (see the Findings box).`, 'warn');
    } catch (err) {
      addLog(`Fix all failed: ${String(err)}`, 'error');
    }
  };

  const handleItemChange = (updated: ClothItem) =>
    commitItems((latest) => latest.map((i) => (i.id === updated.id ? updated : i)));

  const handleAutoReindex = async () => {
    if (items.length === 0) {
      addLog('No items to re-index. Load a clothing folder first.', 'warn');
      return;
    }
    const baseStr = await askPrompt('Sequential Re-Index', 'First slot number for each component (normally 0):', '0', 'number');
    if (baseStr === null) return;
    const baseIndex = parseInt(baseStr, 10);
    if (isNaN(baseIndex) || baseIndex < 0 || baseIndex > 999) {
      addLog(`'${baseStr}' is not a valid slot number (0-999).`, 'error');
      return;
    }

    addLog(`Re-indexing every component sequentially from #${baseIndex}...`, 'info');
    try {
      const resolved = await tauriInvoke<ClothItem[]>('auto_resolve_conflicts', { items: itemsRef.current, baseIndex });
      // Apply only the new slot numbers, onto the latest list, so edits made meanwhile survive.
      const slots = new Map(resolved.map((i) => [i.id, i.drawable_index]));
      await commitItems((latest) =>
        latest.map((i) => (slots.has(i.id) ? { ...i, drawable_index: slots.get(i.id)! } : i))
      );
      const remaining = itemsRef.current.filter((i) => i.status === 'conflict').length;
      addLog(
        remaining === 0 ? 'Re-indexing complete. No slot collisions remain.' : `Re-indexing complete. ${remaining} conflicts remain.`,
        remaining === 0 ? 'success' : 'warn'
      );
    } catch (err) {
      addLog(`Re-indexing failed: ${String(err)}`, 'error');
    }
  };

  const handleValidate = () => {
    if (items.length === 0 && tattoos.length === 0) {
      addLog('Nothing to validate. Load a clothing folder first.', 'warn');
      return;
    }
    let errors = 0;
    let warnings = 0;
    items.forEach((item) =>
      item.findings.forEach((f) => {
        const isError = ['slot_collision', 'missing_file', 'texture_unreadable'].includes(f.code);
        addLog(`${item.drawable_file.filename}: ${f.message}`, isError ? 'error' : 'warn');
        if (isError) errors++;
        else warnings++;
      })
    );
    if (errors === 0 && warnings === 0) addLog(`Validation passed: ${items.length} drawables, no findings.`, 'success');
    else addLog(`Validation complete: ${errors} errors, ${warnings} warnings. Use Fix All or the Fix buttons.`, errors > 0 ? 'error' : 'warn');
  };

  const openExport = (format: ExportFormat) => {
    setExportFormat(format);
    setIsExportModalOpen(true);
  };

  const handleExport = async (req: Omit<ExportRequest, 'items' | 'tattoos'>) => {
    const used: ProjectSettings = {
      pack_name: req.pack_name,
      target_folder: req.target_folder,
      format: req.format,
      export_versioning: req.versioning,
      export_destination: req.export_destination,
    };
    // Only a real change marks the project as unsaved.
    setSettings((prev) => ((Object.keys(used) as (keyof ProjectSettings)[]).every((k) => prev[k] === used[k]) ? prev : { ...prev, ...used }));
    setIsExporting(true);
    addLog(`Exporting '${req.pack_name}'...`, 'info');
    try {
      // Linked source files saved since their last bake go into the pack as they are now.
      const baked = await withBusy('Baking linked source files...', async () => bakeSources(fixContext, await findStaleSources(itemsRef.current)));
      if (baked > 0) addLog(`Baked ${baked} linked source file(s) before export.`, 'info');
      const res = await withBusy(`Building '${req.pack_name}'...`, () =>
        tauriInvoke<ExportResult>('export_pack', {
          request: {
            ...req,
            items: itemsRef.current,
            tattoos,
            project_name: projectMeta.name || undefined,
            project_author: projectMeta.author || undefined,
            project_description: projectMeta.description || undefined,
          },
        })
      );
      setIsExportModalOpen(false);
      addLog(res.message, 'success');
      res.warnings.forEach((w) => addLog(w, 'warn'));
    } catch (err) {
      addLog(`Export failed: ${String(err)}`, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleUpdateSlotIndex = (id: string, newIndex: number) => {
    commitItems((latest) => latest.map((item) => (item.id === id ? { ...item, drawable_index: newIndex } : item)));
  };

  // Shift-click / Shift+arrow ranges extend from the last plain or Ctrl click.
  const rangeAnchorRef = useRef<string | null>(null);
  const handleListSelect = (id: string, mode: SelectMode, orderedIds: string[]) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    if (mode !== 'range') rangeAnchorRef.current = id;
    if (mode === 'single') {
      setSelectedIds(new Set());
    } else if (mode === 'toggle') {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.size === 0 && selectedId) next.add(selectedId);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    } else {
      const anchorId = rangeAnchorRef.current ?? selectedId;
      const anchor = anchorId ? orderedIds.indexOf(anchorId) : -1;
      const end = orderedIds.indexOf(id);
      const [from, to] = anchor < 0 ? [end, end] : [Math.min(anchor, end), Math.max(anchor, end)];
      setSelectedIds(new Set(orderedIds.slice(from, to + 1)));
      if (anchor < 0) rangeAnchorRef.current = id;
      handleSelectItem(item); // focus moves; the anchor stays
      return;
    }
    handleSelectItem(item);
  };

  /** Select one drawable by id (after creating it), clearing a multi-selection. */
  const selectById = (id: string | null | undefined) => {
    const item = id ? itemsRef.current.find((i) => i.id === id) : null;
    if (!item) return;
    setSelectedIds(new Set());
    rangeAnchorRef.current = item.id;
    handleSelectItem(item);
  };
  const handleDuplicate = async (item: ClothItem) => {
    try {
      selectById(await duplicateDrawable(fixContext, item.id));
    } catch (err) {
      addLog(`Could not duplicate the drawable: ${String(err)}`, 'error');
    }
  };
  const handleAddDummy = async (gender: PedGender, slot: ComponentSlot) => {
    try {
      const [id] = await addDummyDrawables(fixContext, gender, slot);
      selectById(id);
    } catch (err) {
      addLog(`Could not add a dummy slot: ${String(err)}`, 'error');
    }
  };
  const handleSetPreviewSource = (itemId: string, path: string | null) =>
    setPreviewSource(fixContextRef.current, itemId, path).catch((err) => addLog(String(err), 'error'));
  handleSetPreviewSourceRef.current = handleSetPreviewSource;
  // Textures copied for pasting as linked copies (inspector and drawable list).
  const [textureClipboard, setTextureClipboard] = useState<TextureClipboard | null>(null);
  const handleCopyAllTextures = (item: ClothItem) => {
    setTextureClipboard({ itemId: item.id, paths: item.textures.map((t) => t.file.path) });
    addLog(`Copied ${item.textures.length} texture(s). Right-click another drawable to paste them as linked copies.`, 'info');
  };
  const handlePasteTextures = (item: ClothItem) => {
    if (!textureClipboard) return;
    pasteTexturesAsReference(fixContext, textureClipboard, item.id).catch((err) => addLog(String(err).replace(/^Error: /, ''), 'warn'));
  };
  const handleReorder = (orderedIds: string[]) =>
    reorderDrawables(fixContext, orderedIds).catch((err) => addLog(`Could not reorder: ${String(err)}`, 'error'));

  const handleRemoveSelected = async () => {
    const ids = selectedIds.size > 0 ? new Set(selectedIds) : selectedId ? new Set([selectedId]) : new Set<string>();
    if (ids.size === 0) return;
    if (
      ids.size > 1 &&
      !(await askConfirm('Remove Drawables', `Remove ${ids.size} drawables from the project? (Files on disk are not deleted.)`, {
        confirmLabel: 'Remove',
        danger: true,
      }))
    ) {
      return;
    }
    commitItems((latest) => latest.filter((i) => !ids.has(i.id)));
    if (selectedId && ids.has(selectedId)) setSelectedId(null);
    setSelectedIds(new Set());
    addLog(`Removed ${ids.size} drawable(s) from the project.`, 'info');
  };

  const bulkItems = selectedIds.size > 1 ? items.filter((i) => selectedIds.has(i.id)) : [];
  const viewportDocked = is3DPreviewOpen && !is3DPreviewPoppedOut;
  const [listWidth, viewWidth] = fitPanes(windowSize.w, listPane.size, viewportDocked ? viewPane.size : 0);
  const logHeight = Math.max(48, Math.min(logPane.size, windowSize.h - 320));

  // ---- Keyboard shortcuts: Ctrl+O (open), Ctrl+3 (3D view), F11 (pop-out 3D)
  const shortcutsRef = useRef({
    open: handleOpenFolder,
    popOut: handleTogglePopOut,
    undo: handleUndo,
    redo: handleRedo,
    save: handleSaveProject,
    saveAs: handleSaveProjectAs,
    openProject: handleOpenProject,
  });
  shortcutsRef.current = {
    open: handleOpenFolder,
    popOut: handleTogglePopOut,
    undo: handleUndo,
    redo: handleRedo,
    save: handleSaveProject,
    saveAs: handleSaveProjectAs,
    openProject: handleOpenProject,
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      // Text fields keep their own undo.
      const target = e.target as HTMLElement | null;
      const typing = !!target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (mod && !typing && (key === 'z' || key === 'y')) {
        e.preventDefault();
        if (key === 'y' || e.shiftKey) shortcutsRef.current.redo();
        else shortcutsRef.current.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.shiftKey) shortcutsRef.current.saveAs();
        else shortcutsRef.current.save();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        shortcutsRef.current.openProject();
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        shortcutsRef.current.open();
      } else if ((e.ctrlKey || e.metaKey) && e.key === '3') {
        e.preventDefault();
        setIs3DPreviewOpen((prev) => !prev);
      } else if (e.key === 'F11') {
        e.preventDefault();
        shortcutsRef.current.popOut();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="flex flex-col h-screen w-screen bg-[#18181b] text-[#f4f4f5] select-none overflow-hidden font-sans">
      <MenuBar
        projectTitle={projectMeta.name || (projectPath ? projectPath.split(/[\\/]/).pop()! : 'No project open')}
        hasProject={hasProject}
        isDirty={isDirty}
        canUndo={historySize.undo > 0}
        canRedo={historySize.redo > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        workspace={workspace}
        onWorkspaceChange={setWorkspace}
        tattooCount={tattoos.length}
        onNewProject={handleNewProject}
        onOpenProject={handleOpenProject}
        onCloneProject={handleCloneProject}
        onConvertGrzyProject={handleConvertGrzyProject}
        onSaveProject={handleSaveProject}
        onSaveProjectAs={handleSaveProjectAs}
        onOpenFolder={handleOpenFolder}
        onImportResource={handleImportResource}
        onAddDrawables={handleAddDrawables}
        onAutoReindex={handleAutoReindex}
        onValidate={handleValidate}
        onFixAll={handleFixAll}
        onExport={() => openExport(settings.format)}
        onExportFiveM={() => openExport('five_m_resource')}
        onExportDLC={() => openExport('singleplayer_dlc')}
        onOpenJoaat={() => setIsJoaatModalOpen(true)}
        onOpenGameSetup={() => setIsGameSetupModalOpen(true)}
        onOpenGit={() => setIsGitModalOpen(true)}
        onOpenSettings={() => setIsSettingsModalOpen(true)}
        onOpenAbout={() => setIsAboutModalOpen(true)}
        onCheckUpdates={() => runUpdateCheck(false)}
        availableUpdateTag={updateInfo?.update_available ? updateInfo.tag_name : null}
        onCloseProject={handleCloseProject}
        conflictCount={conflictCount}
        totalCount={items.length}
        is3DPreviewOpen={is3DPreviewOpen}
        is3DPreviewPoppedOut={is3DPreviewPoppedOut}
        onToggle3DPreview={() => setIs3DPreviewOpen(!is3DPreviewOpen)}
        onTogglePopOut={handleTogglePopOut}
      />

      {workspace === 'tattoos' ? (
        <TattooWorkspace
          tattoos={tattoos}
          hasProject={hasProject}
          onRequireProject={() => setIsProjectModalOpen(true)}
          onChange={changeTattoos}
          onLog={addLog}
          onRevealPath={handleRevealPath}
          onContextMenu={openContextMenu}
        />
      ) : (
      <div className="flex-1 flex overflow-hidden relative min-h-0">
        <div style={{ width: listWidth }} className="shrink-0 h-full">
          <DrawableList
            items={displayedItems}
            hasProject={hasProject}
            onCreateProject={() => setIsProjectModalOpen(true)}
            totalCount={items.length}
            conflictCount={conflictCount}
            findingCount={findingCount}
            selectedId={selectedId}
            selectedIds={selectedIds}
            onSelect={handleListSelect}
            onAdd={handleAddDrawables}
            onRemove={handleRemoveSelected}
            onImportFolder={handleOpenFolder}
            projectDir={projectDir}
            onRevealPath={handleRevealPath}
            onChangeGender={(item, gender) =>
              handleItemChange({
                ...item,
                gender,
                findings: item.findings.filter((f) => f.code !== 'gender_guessed'),
              })
            }
            onContextMenu={openContextMenu}
            onDuplicate={handleDuplicate}
            onCopyAllTextures={handleCopyAllTextures}
            onPasteTextures={handlePasteTextures}
            clipboardCount={textureClipboard?.paths.length ?? 0}
            onAddDummy={handleAddDummy}
            onReorder={handleReorder}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            filterMode={filterMode}
            onFilterModeChange={setFilterMode}
          />
        </div>
        <ResizeHandle axis="x" size={listWidth} onResize={listPane.setSize} onReset={listPane.reset} />

        <div className="flex-1 min-w-0 h-full">
          {bulkItems.length > 1 ? (
            <BulkEditPanel
              items={bulkItems}
              fixContext={fixContext}
              onRemove={handleRemoveSelected}
              onFocusItem={(item) => {
                setSelectedIds(new Set());
                rangeAnchorRef.current = item.id;
                handleSelectItem(item);
              }}
              onContextMenu={openContextMenu}
            />
          ) : (
          <InspectorPanel
            item={selectedItem}
            activeTextureIndex={activeTextureIndex}
            onSelectTexture={setActiveTextureIndex}
            fixContext={fixContext}
            onChange={handleItemChange}
            onUpdateSlotIndex={handleUpdateSlotIndex}
            onRevealPath={handleRevealPath}
            onContextMenu={openContextMenu}
            is3DPreviewOpen={is3DPreviewOpen}
            onToggle3DPreview={() => setIs3DPreviewOpen(!is3DPreviewOpen)}
            textureClipboard={textureClipboard}
            onCopyTextures={setTextureClipboard}
          />
          )}
        </div>

        {viewportDocked && (
          <>
            <ResizeHandle axis="x" size={viewWidth} onResize={viewPane.setSize} onReset={viewPane.reset} direction={-1} />
            <div style={{ width: viewWidth }} className="shrink-0 h-full">
              <PedViewport
                selectedItem={selectedItem}
                selectedTextureIndex={activeTextureIndex}
                selectedGender={selectedGender}
                onGenderChange={handleGenderChange}
                isPoppedOut={false}
                onTogglePopOut={handleTogglePopOut}
                onClose={() => setIs3DPreviewOpen(false)}
                allItems={items}
                layeredItems={layeredItems}
                onLayeredItemsChange={setLayeredItems}
                onSetPreviewSource={handleSetPreviewSource}
              />
            </div>
          </>
        )}
      </div>
      )}

      {/* In-page floating panel, only when there is no native window (browser preview). */}
      {is3DPreviewOpen && is3DPreviewPoppedOut && !isTauri && (
        <PedViewport
          selectedItem={selectedItem}
          selectedTextureIndex={activeTextureIndex}
          selectedGender={selectedGender}
          onGenderChange={handleGenderChange}
          isPoppedOut={true}
          onTogglePopOut={handleTogglePopOut}
          onClose={() => setIs3DPreviewOpen(false)}
          allItems={items}
          layeredItems={layeredItems}
          onLayeredItemsChange={setLayeredItems}
          onSetPreviewSource={handleSetPreviewSource}
        />
      )}

      {logOpen && <ResizeHandle axis="y" size={logHeight} onResize={logPane.setSize} onReset={logPane.reset} direction={-1} />}
      <div className={logOpen ? '' : 'border-t border-[#333338]'}>
        <ConsoleLog
          logs={logs}
          onClearLogs={() => setLogs([])}
          isOpen={logOpen}
          onToggle={() => setLogOpen(!logOpen)}
          height={logHeight}
        />
      </div>
      <StatusBar
        lastLog={logs[0]}
        busy={busy}
        drawableCount={items.length}
        textureCount={items.reduce((n, i) => n + i.textures.length, 0)}
        tattooCount={tattoos.length}
        conflictCount={conflictCount}
        onBuild={() => openExport(settings.format)}
      />

      <ExportModal
        isOpen={isExportModalOpen}
        initialFormat={exportFormat}
        onClose={() => setIsExportModalOpen(false)}
        onExport={handleExport}
        onBrowseFolder={handleBrowseFolder}
        isExporting={isExporting}
        totalItemsCount={items.length}
        conflictCount={conflictCount}
        settings={settings}
        tattooCount={tattoos.length}
      />

      <JoaatModal isOpen={isJoaatModalOpen} onClose={() => setIsJoaatModalOpen(false)} />

      <GameSetupModal
        isOpen={isGameSetupModalOpen}
        onClose={() => setIsGameSetupModalOpen(false)}
        status={gameStatus}
        onSelectGameFolder={handleSelectGameFolder}
        onExtractAssets={handleExtractGameAssets}
        onRefreshStatus={checkGame}
      />

      <SettingsModal
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        settings={appSettings}
        onSave={async (next) => {
          await tauriInvoke('save_app_settings', { appSettings: next });
          setAppSettings(next);
          addLog('Saved application settings.', 'success');
          checkGame();
        }}
        onBrowseGta={handleSelectGameFolder}
        inUsePaths={() =>
          itemsRef.current.flatMap((i) => [
            i.drawable_file.path,
            ...(i.first_person_path ? [i.first_person_path] : []),
            ...i.textures.map((t) => t.file.path),
          ])
        }
        onLog={addLog}
      />

      <ProjectSetupModal
        isOpen={isProjectModalOpen}
        canDismiss={hasProject}
        defaultFormat={appSettings.default_export_format}
        recentProjects={appSettings.recent_projects}
        onClose={() => setIsProjectModalOpen(false)}
        onCreate={handleCreateProject}
        onOpenProject={handleOpenProject}
        onCloneProject={handleCloneProject}
        onConvertGrzyProject={handleConvertGrzyProject}
        onOpenRecent={openProjectAt}
        onBrowseFolder={handleBrowseFolder}
        onOpenSettings={() => setIsSettingsModalOpen(true)}
      />

      <AboutModal
        isOpen={isAboutModalOpen}
        version={appVersion}
        onClose={() => setIsAboutModalOpen(false)}
        onCheckUpdates={() => runUpdateCheck(false)}
      />

      <UpdateModal
        isOpen={isUpdateModalOpen}
        update={updateInfo}
        isChecking={isCheckingUpdate}
        error={updateError}
        onClose={() => setIsUpdateModalOpen(false)}
        onCheckAgain={() => runUpdateCheck(false)}
        onInstall={handleInstallUpdate}
      />

      <GitModal
        isOpen={isGitModalOpen}
        projectDir={projectDir}
        projectFileName={projectPath ? projectPath.split(/[\\/]/).pop() ?? null : null}
        trackCacheBinaries={appSettings.git_track_cache_binaries}
        isDirty={isDirty}
        onClose={() => setIsGitModalOpen(false)}
        onSaveProjectFirst={handleSaveProject}
        onReloadProject={async () => {
          if (projectPath) await openProjectAt(projectPath);
        }}
        onConfirm={askConfirm}
        onLog={addLog}
      />

      <ConfirmModal dialog={dialog} onDone={() => setDialog(null)} />
      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
}

export default App;
