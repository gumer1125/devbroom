import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Container,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Folder,
  FolderOpen,
  HardDrive,
  Layers,
  List,
  Loader2,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import logoImg from "../logo.png";
import "./App.css";
import { Lang, TEXT } from "./i18n";
import {
  ArtifactItem,
  CATEGORY_META,
  DiskInfo,
  formatAge,
  formatBytes,
  GlobalCacheItem,
  GlobalCacheScanResult,
  PeekFileEntry,
  ProjectGroup,
  ScanProgress,
  ScanResult,
  SweepProgress,
  SweepResult,
  TechCategory,
} from "./types";

type ActiveTab = "projects" | "caches";
type ViewMode = "grouped" | "flat";
type SortKey = "size" | "age" | "name";

const STORAGE_KEY = "devbroom_prefs_v2";

interface StoredPrefs {
  minSizeMb: number;
  staleDays: number;
  includeJunkFiles: boolean;
  excludedPaths: string[];
  lang: Lang;
  viewMode: ViewMode;
  compactMode: boolean;
  lifetimeBytes: number;
  lastRootPath: string;
}

function defaultPrefs(): StoredPrefs {
  return {
    minSizeMb: 0,
    staleDays: 30,
    includeJunkFiles: true,
    excludedPaths: [],
    lang: "en",
    viewMode: "grouped",
    compactMode: false,
    lifetimeBytes: 0,
    lastRootPath: "",
  };
}

function loadPrefs(): StoredPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...defaultPrefs(), ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return defaultPrefs();
}

export default function App() {
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const initialPrefs = useMemo(() => loadPrefs(), []);
  const [lang, setLang] = useState<Lang>(initialPrefs.lang);
  const t = TEXT[lang];

  const [activeTab, setActiveTab] = useState<ActiveTab>("projects");
  const [rootPath, setRootPath] = useState(initialPrefs.lastRootPath);
  const [suggestedPaths, setSuggestedPaths] = useState<string[]>([]);
  const [minSizeMb, setMinSizeMb] = useState(initialPrefs.minSizeMb);
  const [staleDays, setStaleDays] = useState(initialPrefs.staleDays);
  const [includeJunkFiles, setIncludeJunkFiles] = useState(
    initialPrefs.includeJunkFiles
  );
  const [excludedPaths, setExcludedPaths] = useState<string[]>(
    initialPrefs.excludedPaths
  );
  const [viewMode, setViewMode] = useState<ViewMode>(initialPrefs.viewMode);
  const [compactMode, setCompactMode] = useState(initialPrefs.compactMode);
  const [lifetimeBytes, setLifetimeBytes] = useState(
    initialPrefs.lifetimeBytes
  );
  const [showSettings, setShowSettings] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [scanElapsedMs, setScanElapsedMs] = useState<number | null>(null);
  const [diskInfo, setDiskInfo] = useState<DiskInfo | null>(null);
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(
    new Set()
  );

  const [cacheItems, setCacheItems] = useState<GlobalCacheItem[]>([]);
  const [selectedCacheIds, setSelectedCacheIds] = useState<Set<string>>(
    new Set()
  );
  const [isScanningCaches, setIsScanningCaches] = useState(false);
  const [cacheElapsedMs, setCacheElapsedMs] = useState<number | null>(null);
  const [dockerAvailable, setDockerAvailable] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<TechCategory | "ALL">(
    "ALL"
  );
  const [onlySafeFilter, setOnlySafeFilter] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("size");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [permanentDelete, setPermanentDelete] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSweeping, setIsSweeping] = useState(false);
  const [sweepProgress, setSweepProgress] = useState<SweepProgress | null>(
    null
  );
  const [lastSweepResult, setLastSweepResult] = useState<SweepResult | null>(
    null
  );

  const [peekTarget, setPeekTarget] = useState<{
    name: string;
    files: PeekFileEntry[];
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const prefs: StoredPrefs = {
      minSizeMb,
      staleDays,
      includeJunkFiles,
      excludedPaths,
      lang,
      viewMode,
      compactMode,
      lifetimeBytes,
      lastRootPath: rootPath,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
  }, [
    minSizeMb,
    staleDays,
    includeJunkFiles,
    excludedPaths,
    lang,
    viewMode,
    compactMode,
    lifetimeBytes,
    rootPath,
  ]);

  const runProjectScan = useCallback(
    async (overridePath?: string) => {
      const target = (overridePath ?? rootPath).trim();
      setErrorMsg(null);
      setLastSweepResult(null);

      if (!isTauri) {
        setErrorMsg("Desktop Tauri runtime required to scan disk.");
        return;
      }
      if (!target) {
        setErrorMsg("Select or paste a folder path before scanning.");
        return;
      }

      setIsScanning(true);
      setScanProgress(null);

      try {
        const res = await invoke<ScanResult>("scan_workspace", {
          options: {
            rootPath: target,
            minSizeMb,
            staleDaysThreshold: staleDays,
            includeJunkFiles,
            excludedPaths,
          },
        });
        setItems(res.items);
        setScanElapsedMs(res.elapsedMs);
        setDiskInfo(res.diskInfo);
        setSelectedIds(
          new Set(
            res.items.filter((i) => i.safety === "Safe").map((i) => i.id)
          )
        );
        const multi = new Set<string>();
        const counts = new Map<string, number>();
        for (const it of res.items) {
          counts.set(it.projectRoot, (counts.get(it.projectRoot) ?? 0) + 1);
        }
        for (const [pr, c] of counts) {
          if (c > 1 && multi.size < 8) multi.add(pr);
        }
        setExpandedProjects(multi);
      } catch (err) {
        setErrorMsg(String(err));
      } finally {
        setIsScanning(false);
        setScanProgress(null);
      }
    },
    [
      isTauri,
      rootPath,
      minSizeMb,
      staleDays,
      includeJunkFiles,
      excludedPaths,
    ]
  );

  const runCachesScan = useCallback(async () => {
    setErrorMsg(null);
    setLastSweepResult(null);
    if (!isTauri) return;

    setIsScanningCaches(true);
    try {
      const res = await invoke<GlobalCacheScanResult>("scan_global_caches");
      setCacheItems(res.items);
      setDockerAvailable(res.dockerAvailable);
      setCacheElapsedMs(res.elapsedMs);
      setSelectedCacheIds(new Set());
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsScanningCaches(false);
    }
  }, [isTauri]);

  useEffect(() => {
    if (isTauri) {
      invoke<string[]>("get_suggested_paths")
        .then((paths) => {
          setSuggestedPaths(paths);
          setRootPath((prev) => prev || paths[0] || "");
        })
        .catch(() => {});
    }

    let unlistenScan: (() => void) | undefined;
    let unlistenSweep: (() => void) | undefined;
    let unlistenDrop: (() => void) | undefined;
    let mounted = true;

    const setup = async () => {
      try {
        const u1 = await listen<ScanProgress>("scan-progress", (e) => {
          if (mounted) setScanProgress(e.payload);
        });
        const u2 = await listen<SweepProgress>("sweep-progress", (e) => {
          if (mounted) setSweepProgress(e.payload);
        });
        const u3 = await getCurrentWebview().onDragDropEvent((event) => {
          if (!mounted) return;
          if (event.payload.type === "over") {
            setIsDragging(true);
          } else if (event.payload.type === "drop") {
            setIsDragging(false);
            if (event.payload.paths.length > 0) {
              const dropped = event.payload.paths[0];
              setActiveTab("projects");
              setRootPath(dropped);
              runProjectScan(dropped);
            }
          } else {
            setIsDragging(false);
          }
        });

        if (!mounted) {
          u1();
          u2();
          u3();
        } else {
          unlistenScan = u1;
          unlistenSweep = u2;
          unlistenDrop = u3;
        }
      } catch {
        // outside Tauri
      }
    };
    setup();

    return () => {
      mounted = false;
      unlistenScan?.();
      unlistenSweep?.();
      unlistenDrop?.();
    };
  }, [isTauri, runProjectScan]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmOpen(false);
        setPeekTarget(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (
        e.key === "F5" ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r")
      ) {
        e.preventDefault();
        if (activeTab === "projects" && !isScanning) runProjectScan();
        if (activeTab === "caches" && !isScanningCaches) runCachesScan();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTab, isScanning, isScanningCaches, runProjectScan, runCachesScan]);

  const handleBrowseFolder = async () => {
    if (!isTauri) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "Select Workspace Folder to Scan",
      });
      if (typeof selected === "string") {
        setRootPath(selected);
      }
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handlePeek = async (item: ArtifactItem) => {
    if (!isTauri) return;
    try {
      const files = await invoke<PeekFileEntry[]>("peek_artifact", {
        path: item.path,
      });
      setPeekTarget({ name: `${item.projectName} / ${item.name}`, files });
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleExcludeProject = (projectRoot: string) => {
    setExcludedPaths((prev) =>
      prev.includes(projectRoot) ? prev : [...prev, projectRoot]
    );
    setItems((prev) => prev.filter((i) => i.projectRoot !== projectRoot));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      items
        .filter((i) => i.projectRoot === projectRoot)
        .forEach((i) => next.delete(i.id));
      return next;
    });
  };

  const handleOpenVscode = async (path: string) => {
    if (!isTauri) return;
    try {
      await invoke("open_in_vscode", { path });
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleReveal = async (path: string) => {
    if (!isTauri) return;
    try {
      await revealItemInDir(path);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleConfirmSweep = async () => {
    if (!isTauri) return;

    if (activeTab === "caches") {
      const targets = cacheItems.filter((c) => selectedCacheIds.has(c.id));
      if (targets.length === 0) return;

      setIsSweeping(true);
      try {
        const res = await invoke<SweepResult>("sweep_global_caches", {
          targets: targets.map((t) => ({
            id: t.id,
            path: t.path,
            sizeBytes: t.sizeBytes,
            isDocker: t.isDocker,
            dockerAction: t.dockerAction,
          })),
          permanent: permanentDelete,
        });
        const deletedSet = new Set(res.deletedPaths);
        setCacheItems((prev) => prev.filter((i) => !deletedSet.has(i.id)));
        setSelectedCacheIds(new Set());
        setLifetimeBytes((b) => b + res.reclaimedBytes);
        setLastSweepResult(res);
      } catch (err) {
        setErrorMsg(String(err));
      } finally {
        setIsSweeping(false);
        setConfirmOpen(false);
      }
      return;
    }

    const targets = items.filter((i) => selectedIds.has(i.id));
    if (targets.length === 0) return;

    setIsSweeping(true);
    setSweepProgress({ current: 0, total: targets.length, currentPath: "" });

    try {
      const res = await invoke<SweepResult>("sweep_artifacts", {
        targets: targets.map((t) => ({
          path: t.path,
          sizeBytes: t.sizeBytes,
        })),
        permanent: permanentDelete,
      });

      const deletedSet = new Set(res.deletedPaths);
      setItems((prev) => prev.filter((i) => !deletedSet.has(i.id)));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        res.deletedPaths.forEach((p) => next.delete(p));
        return next;
      });
      setLifetimeBytes((b) => b + res.reclaimedBytes);
      setLastSweepResult(res);
      setConfirmOpen(false);
    } catch (err) {
      setErrorMsg(String(err));
      setConfirmOpen(false);
    } finally {
      setIsSweeping(false);
      setSweepProgress(null);
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((item) => {
        if (categoryFilter !== "ALL" && item.category !== categoryFilter)
          return false;
        if (onlySafeFilter && item.safety !== "Safe") return false;
        if (
          q &&
          !item.projectName.toLowerCase().includes(q) &&
          !item.name.toLowerCase().includes(q) &&
          !item.path.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "size") return b.sizeBytes - a.sizeBytes;
        if (sortBy === "age")
          return b.daysSinceActivity - a.daysSinceActivity;
        return a.projectName.localeCompare(b.projectName);
      });
  }, [items, searchQuery, categoryFilter, onlySafeFilter, sortBy]);

  const projectGroups: ProjectGroup[] = useMemo(() => {
    const map = new Map<string, ProjectGroup>();
    for (const item of filteredItems) {
      let grp = map.get(item.projectRoot);
      if (!grp) {
        grp = {
          projectRoot: item.projectRoot,
          projectName: item.projectName,
          items: [],
          totalBytes: 0,
          maxDaysSinceActivity: item.daysSinceActivity,
          minDaysSinceActivity: item.daysSinceActivity,
          hasSafe: false,
          hasActive: false,
          isDuplicateCopy: item.isDuplicateCopy,
          categories: [],
        };
        map.set(item.projectRoot, grp);
      }
      grp.items.push(item);
      grp.totalBytes += item.sizeBytes;
      grp.maxDaysSinceActivity = Math.max(
        grp.maxDaysSinceActivity,
        item.daysSinceActivity
      );
      grp.minDaysSinceActivity = Math.min(
        grp.minDaysSinceActivity,
        item.daysSinceActivity
      );
      if (item.safety === "Safe") grp.hasSafe = true;
      if (item.safety === "Active") grp.hasActive = true;
      if (!grp.categories.includes(item.category)) {
        grp.categories.push(item.category);
      }
    }
    const groups = Array.from(map.values());
    groups.sort((a, b) => {
      if (sortBy === "size") return b.totalBytes - a.totalBytes;
      if (sortBy === "age")
        return b.maxDaysSinceActivity - a.maxDaysSinceActivity;
      return a.projectName.localeCompare(b.projectName);
    });
    return groups;
  }, [filteredItems, sortBy]);

  const totalBytes = useMemo(
    () => items.reduce((sum, i) => sum + i.sizeBytes, 0),
    [items]
  );

  const categoryBreakdown = useMemo(() => {
    const map = new Map<TechCategory, number>();
    for (const item of items) {
      map.set(item.category, (map.get(item.category) ?? 0) + item.sizeBytes);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [items]);

  const selectedItems = useMemo(
    () => items.filter((i) => selectedIds.has(i.id)),
    [items, selectedIds]
  );

  const selectedBytes = useMemo(
    () => selectedItems.reduce((sum, i) => sum + i.sizeBytes, 0),
    [selectedItems]
  );

  const selectedCacheItems = useMemo(
    () => cacheItems.filter((c) => selectedCacheIds.has(c.id)),
    [cacheItems, selectedCacheIds]
  );

  const selectedCacheBytes = useMemo(
    () => selectedCacheItems.reduce((sum, c) => sum + c.sizeBytes, 0),
    [selectedCacheItems]
  );

  const hasActiveSelected = useMemo(
    () =>
      activeTab === "projects" &&
      selectedItems.some((i) => i.safety === "Active"),
    [activeTab, selectedItems]
  );

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleProjectGroup = (group: ProjectGroup) => {
    const allSelected = group.items.every((i) => selectedIds.has(i.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        group.items.forEach((i) => next.delete(i.id));
      } else {
        group.items.forEach((i) => next.add(i.id));
      }
      return next;
    });
  };

  const toggleExpandProject = (projectRoot: string) => {
    setExpandedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(projectRoot)) next.delete(projectRoot);
      else next.add(projectRoot);
      return next;
    });
  };

  const exportReport = (format: "json" | "csv") => {
    const rows = filteredItems;
    if (rows.length === 0) return;

    let content = "";
    let mime = "application/json";
    if (format === "json") {
      content = JSON.stringify(rows, null, 2);
    } else {
      mime = "text/csv;charset=utf-8";
      const header =
        "Project,Artifact,Kind,Category,SizeBytes,DaysOld,Safety,Path\n";
      const body = rows
        .map(
          (r) =>
            `"${r.projectName}","${r.name}","${r.kind}","${r.category}",${r.sizeBytes},${r.daysSinceActivity},"${r.safety}","${r.path.replace(/"/g, '""')}"`
        )
        .join("\n");
      content = header + body;
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `devbroom-report.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeSelectionCount =
    activeTab === "projects" ? selectedItems.length : selectedCacheItems.length;
  const activeSelectionBytes =
    activeTab === "projects" ? selectedBytes : selectedCacheBytes;

  return (
    <div className="min-h-screen flex flex-col bg-[#09090D] text-zinc-100">
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-[#09090D]/85 backdrop-blur-sm border-4 border-dashed border-[#FF1E42] flex flex-col items-center justify-center gap-3 pointer-events-none">
          <FolderOpen className="w-14 h-14 text-[#FF1E42] animate-bounce" />
          <p className="text-xl font-bold text-white">{t.dropHere}</p>
        </div>
      )}

      <header className="border-b border-[#232330] bg-[#0B0B11]/90 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-5 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src={logoImg}
              alt="DevBroom"
              className="w-10 h-10 rounded-xl object-cover border border-[#FF1E42]/40 neon-glow"
            />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">
                  Dev<span className="text-[#FF1E42]">Broom</span>
                </h1>
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#191924] text-zinc-400 border border-[#2A2A38]">
                  v0.2
                </span>
              </div>
              <p className="text-xs text-zinc-500">{t.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-1 bg-[#09090D] p-1 rounded-xl border border-[#232330]">
            <button
              onClick={() => setActiveTab("projects")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                activeTab === "projects"
                  ? "bg-[#FF1E42] text-white neon-glow"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Folder className="w-3.5 h-3.5" />
              {t.tabProjects}
            </button>
            <button
              onClick={() => {
                setActiveTab("caches");
                if (cacheItems.length === 0 && !isScanningCaches) {
                  runCachesScan();
                }
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                activeTab === "caches"
                  ? "bg-[#FF1E42] text-white neon-glow"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              {t.tabCaches}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {lifetimeBytes > 0 && (
              <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-400">
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {t.lifetime}: <strong>{formatBytes(lifetimeBytes)}</strong>
                </span>
              </div>
            )}

            <button
              onClick={() => setLang((l) => (l === "en" ? "pl" : "en"))}
              className="px-2.5 py-2 rounded-xl bg-[#12121A] border border-[#232330] text-xs font-bold text-zinc-300 hover:border-zinc-500 cursor-pointer uppercase"
            >
              {lang}
            </button>

            <button
              onClick={() => setShowSettings((s) => !s)}
              className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-2 transition cursor-pointer ${
                showSettings
                  ? "bg-[#FF1E42]/15 border-[#FF1E42]/50 text-[#FF1E42]"
                  : "bg-[#12121A] border-[#232330] text-zinc-300 hover:border-zinc-600"
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              {t.settings}
            </button>
          </div>
        </div>

        {showSettings && (
          <div className="border-t border-[#232330] bg-[#0F0F16]">
            <div className="max-w-6xl mx-auto px-5 py-4 space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-6">
                <label className="flex items-center gap-2.5 text-zinc-300">
                  <span className="text-xs text-zinc-400">{t.minSize}:</span>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    value={minSizeMb}
                    onChange={(e) =>
                      setMinSizeMb(Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-20 px-2.5 py-1 rounded-lg bg-[#09090D] border border-[#2A2A38] text-white text-xs focus:outline-none focus:border-[#FF1E42]"
                  />
                </label>

                <label className="flex items-center gap-2.5 text-zinc-300">
                  <span className="text-xs text-zinc-400">{t.staleDays}:</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={staleDays}
                    onChange={(e) =>
                      setStaleDays(Math.max(1, Number(e.target.value) || 30))
                    }
                    className="w-20 px-2.5 py-1 rounded-lg bg-[#09090D] border border-[#2A2A38] text-white text-xs focus:outline-none focus:border-[#FF1E42]"
                  />
                </label>

                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeJunkFiles}
                    onChange={(e) => setIncludeJunkFiles(e.target.checked)}
                    className="accent-[#FF1E42]"
                  />
                  {t.includeJunk}
                </label>
              </div>

              <div className="pt-2 border-t border-[#1D1D28]">
                <p className="text-xs font-semibold text-zinc-400 mb-1.5">
                  {t.excludedTitle}:
                </p>
                {excludedPaths.length === 0 ? (
                  <p className="text-xs text-zinc-600">{t.noExcluded}</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {excludedPaths.map((p) => (
                      <span
                        key={p}
                        className="text-xs px-2.5 py-1 rounded-lg bg-[#09090D] border border-[#262636] text-zinc-300 flex items-center gap-2 font-mono"
                      >
                        {p}
                        <button
                          onClick={() =>
                            setExcludedPaths((prev) =>
                              prev.filter((x) => x !== p)
                            )
                          }
                          className="text-zinc-500 hover:text-[#FF1E42] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 py-6 pb-28 space-y-5">
        {errorMsg && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/40 px-4 py-3 flex items-center justify-between gap-3 text-sm text-red-300">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              onClick={() => setErrorMsg(null)}
              className="text-red-400 hover:text-red-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {lastSweepResult && (
          <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 text-emerald-300 font-medium text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                <span>
                  {lastSweepResult.deletedPaths.length} items — {t.reclaimed}{" "}
                  <strong className="text-white">
                    {formatBytes(lastSweepResult.reclaimedBytes)}
                  </strong>
                  !
                </span>
              </div>
              <button
                onClick={() => setLastSweepResult(null)}
                className="text-emerald-400/70 hover:text-emerald-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {lastSweepResult.failed.length > 0 && (
              <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 space-y-1">
                {lastSweepResult.failed.map((f) => (
                  <p key={f.path} className="text-amber-200/80">
                    • <span className="font-mono">{f.path}</span>: {f.reason}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === "projects" && (
          <>
            <section className="rounded-2xl bg-[#111118] border border-[#232330] p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="flex-1 flex items-center gap-2 bg-[#09090D] border border-[#232330] focus-within:border-[#FF1E42]/70 rounded-xl px-3.5 py-2.5 transition">
                  <HardDrive className="w-4 h-4 text-zinc-500 shrink-0" />
                  <input
                    type="text"
                    value={rootPath}
                    onChange={(e) => setRootPath(e.target.value)}
                    placeholder="C:\Projects, H:\moje programy, ~/dev..."
                    className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
                  />
                </div>

                <div className="flex gap-2.5">
                  <button
                    onClick={handleBrowseFolder}
                    disabled={isScanning}
                    className="px-4 py-2.5 rounded-xl bg-[#181822] hover:bg-[#20202D] border border-[#2A2A3A] text-sm font-medium text-zinc-200 flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                  >
                    <FolderOpen className="w-4 h-4 text-[#FF1E42]" />
                    {t.browse}
                  </button>

                  <button
                    onClick={() => runProjectScan()}
                    disabled={isScanning}
                    className="px-6 py-2.5 rounded-xl bg-[#FF1E42] hover:bg-[#FF3355] text-white text-sm font-semibold tracking-wide flex items-center gap-2 neon-glow transition cursor-pointer disabled:opacity-60"
                  >
                    {isScanning ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t.scanning}
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        {t.scan}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {suggestedPaths.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-zinc-500 mr-1">
                    {t.quickPaths}
                  </span>
                  {suggestedPaths.slice(0, 8).map((p) => (
                    <button
                      key={p}
                      onClick={() => setRootPath(p)}
                      className={`text-[11px] px-2.5 py-1 rounded-lg border transition cursor-pointer truncate max-w-[200px] ${
                        rootPath === p
                          ? "bg-[#FF1E42]/15 border-[#FF1E42]/50 text-[#FF1E42]"
                          : "bg-[#09090D] border-[#232330] text-zinc-400 hover:text-zinc-200 hover:border-zinc-600"
                      }`}
                      title={p}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              )}

              {diskInfo && diskInfo.totalBytes > 0 && (
                <div className="pt-2 border-t border-[#1D1D28] space-y-1.5">
                  <div className="flex justify-between text-xs text-zinc-400">
                    <span>
                      {diskInfo.name} ({diskInfo.mountPoint}) •{" "}
                      <strong className="text-zinc-200">
                        {formatBytes(diskInfo.availableBytes)}
                      </strong>{" "}
                      {t.diskFree} {formatBytes(diskInfo.totalBytes)}
                    </span>
                    {selectedBytes > 0 && (
                      <span className="text-emerald-400 font-medium">
                        → {formatBytes(diskInfo.availableBytes + selectedBytes)}{" "}
                        {t.afterSweep}
                      </span>
                    )}
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#09090D] overflow-hidden flex">
                    <div
                      className="bg-zinc-600 h-full"
                      style={{
                        width: `${Math.max(
                          2,
                          ((diskInfo.totalBytes -
                            diskInfo.availableBytes -
                            selectedBytes) /
                            diskInfo.totalBytes) *
                            100
                        )}%`,
                      }}
                    />
                    {selectedBytes > 0 && (
                      <div
                        className="bg-emerald-400 h-full transition-all"
                        style={{
                          width: `${
                            (selectedBytes / diskInfo.totalBytes) * 100
                          }%`,
                        }}
                      />
                    )}
                  </div>
                </div>
              )}

              {isScanning && scanProgress && (
                <div className="pt-2 border-t border-[#1D1D28] flex items-center justify-between text-xs text-zinc-400 gap-4">
                  <span className="truncate font-mono">
                    {scanProgress.currentPath}
                  </span>
                  <span className="shrink-0 font-mono text-[#FF1E42]">
                    {scanProgress.scannedDirs.toLocaleString()} dirs •{" "}
                    {scanProgress.foundCount} found
                  </span>
                </div>
              )}
            </section>

            {items.length > 0 && (
              <section className="rounded-2xl bg-[#111118] border border-[#232330] p-5 space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-zinc-500 font-semibold">
                      {t.reclaimable}
                    </p>
                    <div className="flex items-baseline gap-3 mt-1">
                      <span className="text-4xl font-extrabold text-[#FF1E42] neon-text-glow tracking-tight">
                        {formatBytes(totalBytes)}
                      </span>
                      <span className="text-sm text-zinc-400">
                        {projectGroups.length} projects • {items.length} items
                        {scanElapsedMs !== null &&
                          ` • ${(scanElapsedMs / 1000).toFixed(2)}s`}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() =>
                        setSelectedIds(
                          new Set(
                            filteredItems
                              .filter((i) => i.safety === "Safe")
                              .map((i) => i.id)
                          )
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-xs font-medium cursor-pointer"
                    >
                      {t.selectSafe} ({staleDays}d+)
                    </button>
                    <button
                      onClick={() =>
                        setSelectedIds(new Set(filteredItems.map((i) => i.id)))
                      }
                      className="px-3 py-1.5 rounded-lg bg-[#181822] hover:bg-[#222230] border border-[#2A2A3A] text-zinc-300 text-xs font-medium cursor-pointer"
                    >
                      {t.selectAll}
                    </button>
                    <button
                      onClick={() => setSelectedIds(new Set())}
                      className="px-3 py-1.5 rounded-lg bg-[#181822] hover:bg-[#222230] border border-[#2A2A3A] text-zinc-400 text-xs font-medium cursor-pointer"
                    >
                      {t.clear}
                    </button>
                    <button
                      onClick={() => exportReport("csv")}
                      className="px-2.5 py-1.5 rounded-lg bg-[#09090D] hover:border-zinc-500 border border-[#232330] text-zinc-400 text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> CSV
                    </button>
                    <button
                      onClick={() => exportReport("json")}
                      className="px-2.5 py-1.5 rounded-lg bg-[#09090D] hover:border-zinc-500 border border-[#232330] text-zinc-400 text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> JSON
                    </button>
                  </div>
                </div>

                <div className="h-2.5 w-full rounded-full bg-[#09090D] overflow-hidden flex">
                  {categoryBreakdown.map(([cat, bytes]) => (
                    <div
                      key={cat}
                      style={{
                        width: `${
                          totalBytes > 0 ? (bytes / totalBytes) * 100 : 0
                        }%`,
                        backgroundColor: CATEGORY_META[cat].color,
                      }}
                      title={`${CATEGORY_META[cat].label}: ${formatBytes(bytes)}`}
                    />
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      onClick={() => setCategoryFilter("ALL")}
                      className={`text-xs px-2.5 py-1 rounded-lg border cursor-pointer transition ${
                        categoryFilter === "ALL"
                          ? "bg-[#FF1E42]/15 border-[#FF1E42]/50 text-[#FF1E42]"
                          : "bg-[#09090D] border-[#232330] text-zinc-400"
                      }`}
                    >
                      All ({items.length})
                    </button>
                    {categoryBreakdown.map(([cat, bytes]) => (
                      <button
                        key={cat}
                        onClick={() =>
                          setCategoryFilter((prev) =>
                            prev === cat ? "ALL" : cat
                          )
                        }
                        className={`text-xs px-2.5 py-1 rounded-lg border flex items-center gap-1.5 cursor-pointer transition ${
                          categoryFilter === cat
                            ? "bg-[#FF1E42]/15 border-[#FF1E42]/50 text-white"
                            : "bg-[#09090D] border-[#232330] text-zinc-400"
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: CATEGORY_META[cat].color }}
                        />
                        {CATEGORY_META[cat].label} • {formatBytes(bytes)}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() =>
                        setViewMode((v) =>
                          v === "grouped" ? "flat" : "grouped"
                        )
                      }
                      className="text-xs px-2.5 py-1.5 rounded-lg border bg-[#09090D] border-[#232330] text-zinc-300 flex items-center gap-1.5 cursor-pointer hover:border-zinc-500"
                    >
                      {viewMode === "grouped" ? (
                        <>
                          <Layers className="w-3.5 h-3.5 text-[#FF1E42]" />
                          {t.grouped}
                        </>
                      ) : (
                        <>
                          <List className="w-3.5 h-3.5 text-[#FF1E42]" />
                          {t.flat}
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => setCompactMode((c) => !c)}
                      className={`text-xs px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                        compactMode
                          ? "bg-[#FF1E42]/15 border-[#FF1E42]/40 text-white"
                          : "bg-[#09090D] border-[#232330] text-zinc-400"
                      }`}
                    >
                      {t.compact}
                    </button>

                    <button
                      onClick={() => setOnlySafeFilter((s) => !s)}
                      className={`text-xs px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer ${
                        onlySafeFilter
                          ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-400"
                          : "bg-[#09090D] border-[#232330] text-zinc-400"
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {t.safeOnly}
                    </button>

                    <div className="flex items-center gap-1.5 bg-[#09090D] border border-[#232330] rounded-lg px-2.5 py-1.5">
                      <Search className="w-3.5 h-3.5 text-zinc-500" />
                      <input
                        ref={searchInputRef}
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Ctrl+F..."
                        className="w-24 sm:w-32 bg-transparent text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>

                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortKey)}
                      className="bg-[#09090D] border border-[#232330] rounded-lg px-2.5 py-1.5 text-xs text-zinc-300 focus:outline-none cursor-pointer"
                    >
                      <option value="size">Size ↓</option>
                      <option value="age">Oldest ↓</option>
                      <option value="name">Name A-Z</option>
                    </select>
                  </div>
                </div>
              </section>
            )}

            {items.length > 0 ? (
              viewMode === "grouped" ? (
                <section className="space-y-3">
                  {projectGroups.map((grp) => {
                    const allChecked = grp.items.every((i) =>
                      selectedIds.has(i.id)
                    );
                    const someChecked =
                      !allChecked &&
                      grp.items.some((i) => selectedIds.has(i.id));
                    const expanded = expandedProjects.has(grp.projectRoot);

                    return (
                      <div
                        key={grp.projectRoot}
                        className="rounded-2xl bg-[#111118] border border-[#232330] overflow-hidden"
                      >
                        <div
                          className={`px-4 ${
                            compactMode ? "py-2.5" : "py-3.5"
                          } flex items-center justify-between gap-4 hover:bg-[#161620] transition`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <button
                              onClick={() => toggleProjectGroup(grp)}
                              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition ${
                                allChecked
                                  ? "bg-[#FF1E42] border-[#FF1E42] text-white"
                                  : someChecked
                                  ? "bg-[#FF1E42]/40 border-[#FF1E42] text-white"
                                  : "bg-[#09090D] border-zinc-700"
                              }`}
                            >
                              {(allChecked || someChecked) && (
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              )}
                            </button>

                            <button
                              onClick={() =>
                                toggleExpandProject(grp.projectRoot)
                              }
                              className="p-1 rounded-md hover:bg-[#232332] text-zinc-400 cursor-pointer"
                            >
                              {expanded ? (
                                <ChevronDown className="w-4 h-4" />
                              ) : (
                                <ChevronRight className="w-4 h-4" />
                              )}
                            </button>

                            <div
                              onClick={() =>
                                toggleExpandProject(grp.projectRoot)
                              }
                              className="min-w-0 cursor-pointer"
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm text-white">
                                  {grp.projectName}
                                </span>
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#09090D] border border-[#252534] text-zinc-400">
                                  {grp.items.length}{" "}
                                  {grp.items.length === 1 ? "item" : "items"}
                                </span>
                                {grp.categories.map((c) => (
                                  <span
                                    key={c}
                                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${CATEGORY_META[c].badgeClass}`}
                                  >
                                    {CATEGORY_META[c].label}
                                  </span>
                                ))}
                                {grp.isDuplicateCopy && (
                                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30">
                                    {t.duplicateCopy}
                                  </span>
                                )}
                                {grp.hasSafe && !grp.hasActive && (
                                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 flex items-center gap-1">
                                    <ShieldCheck className="w-3 h-3" /> Safe
                                  </span>
                                )}
                                {grp.hasActive && (
                                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/25 flex items-center gap-1">
                                    <AlertTriangle className="w-3 h-3" /> Active
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-zinc-500 font-mono truncate mt-0.5">
                                {grp.projectRoot}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="text-right mr-1">
                              <div className="font-bold text-sm text-white">
                                {formatBytes(grp.totalBytes)}
                              </div>
                              <div className="text-[11px] text-zinc-500 flex items-center justify-end gap-1">
                                <Clock className="w-3 h-3" />
                                {formatAge(grp.minDaysSinceActivity)}
                              </div>
                            </div>

                            <button
                              onClick={() => handleOpenVscode(grp.projectRoot)}
                              title={t.openVscode}
                              className="p-2 rounded-lg bg-[#09090D] border border-[#232330] text-zinc-400 hover:text-blue-400 hover:border-blue-500/40 transition cursor-pointer"
                            >
                              <Code2 className="w-3.5 h-3.5" />
                            </button>

                            <button
                              onClick={() =>
                                handleExcludeProject(grp.projectRoot)
                              }
                              title={t.excludeProject}
                              className="p-2 rounded-lg bg-[#09090D] border border-[#232330] text-zinc-400 hover:text-[#FF1E42] hover:border-[#FF1E42]/40 transition cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {expanded && (
                          <div className="border-t border-[#1D1D28] bg-[#0C0C12] divide-y divide-[#181822]">
                            {grp.items.map((item) => {
                              const checked = selectedIds.has(item.id);
                              return (
                                <div
                                  key={item.id}
                                  onClick={() => toggleItem(item.id)}
                                  className={`pl-12 pr-4 ${
                                    compactMode ? "py-2" : "py-2.5"
                                  } flex items-center justify-between gap-4 cursor-pointer transition ${
                                    checked
                                      ? "bg-[#FF1E42]/[0.06]"
                                      : "hover:bg-[#13131C]"
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div
                                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                        checked
                                          ? "bg-[#FF1E42] border-[#FF1E42] text-white"
                                          : "bg-[#09090D] border-zinc-700"
                                      }`}
                                    >
                                      {checked && (
                                        <Check className="w-3 h-3 stroke-[3]" />
                                      )}
                                    </div>
                                    {item.kind === "File" ? (
                                      <FileCode2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                    ) : (
                                      <Folder className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                    )}
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-mono text-xs text-zinc-200 font-semibold">
                                          {item.name}
                                        </span>
                                        <span className="text-[10px] text-zinc-500">
                                          {item.fileCount.toLocaleString()}{" "}
                                          files •{" "}
                                          <code className="text-zinc-400">
                                            {item.rebuildHint}
                                          </code>
                                        </span>
                                      </div>
                                      <p className="text-[11px] font-mono text-zinc-600 truncate">
                                        {item.path}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-xs font-bold text-zinc-200 mr-1">
                                      {formatBytes(item.sizeBytes)}
                                    </span>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handlePeek(item);
                                      }}
                                      title={t.peekTitle}
                                      className="p-1.5 rounded-lg bg-[#09090D] border border-[#232330] text-zinc-400 hover:text-white cursor-pointer"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleReveal(item.path);
                                      }}
                                      className="p-1.5 rounded-lg bg-[#09090D] border border-[#232330] text-zinc-400 hover:text-white cursor-pointer"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </section>
              ) : (
                <section className="rounded-2xl bg-[#111118] border border-[#232330] overflow-hidden divide-y divide-[#1D1D28]">
                  {filteredItems.map((item) => {
                    const checked = selectedIds.has(item.id);
                    const meta = CATEGORY_META[item.category];
                    return (
                      <div
                        key={item.id}
                        onClick={() => toggleItem(item.id)}
                        className={`px-4 ${
                          compactMode ? "py-2" : "py-3.5"
                        } flex items-center justify-between gap-4 cursor-pointer transition ${
                          checked
                            ? "bg-[#FF1E42]/[0.06]"
                            : "hover:bg-[#161620]"
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              checked
                                ? "bg-[#FF1E42] border-[#FF1E42] text-white"
                                : "bg-[#09090D] border-zinc-700"
                            }`}
                          >
                            {checked && (
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-sm text-white">
                                {item.projectName}
                              </span>
                              <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-[#09090D] text-zinc-300 border border-[#252533]">
                                {item.name}
                              </span>
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${meta.badgeClass}`}
                              >
                                {meta.label}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-500 font-mono truncate mt-0.5">
                              {item.path}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <div className="font-bold text-sm text-white">
                              {formatBytes(item.sizeBytes)}
                            </div>
                            <div className="text-[11px] text-zinc-500">
                              {formatAge(item.daysSinceActivity)}
                            </div>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePeek(item);
                            }}
                            className="p-2 rounded-lg bg-[#09090D] border border-[#232330] text-zinc-400 hover:text-white cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleReveal(item.path);
                            }}
                            className="p-2 rounded-lg bg-[#09090D] border border-[#232330] text-zinc-400 hover:text-white cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </section>
              )
            ) : (
              !isScanning && (
                <section className="rounded-2xl border border-dashed border-[#262636] bg-[#0D0D14]/60 p-12 text-center space-y-3">
                  <img
                    src={logoImg}
                    alt="DevBroom"
                    className="w-14 h-14 mx-auto rounded-2xl border border-[#FF1E42]/30"
                  />
                  <h2 className="text-base font-semibold text-zinc-200">
                    {t.emptyTitle}
                  </h2>
                  <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
                    {t.emptyDesc}
                  </p>
                </section>
              )
            )}
          </>
        )}

        {activeTab === "caches" && (
          <section className="space-y-4">
            <div className="rounded-2xl bg-[#111118] border border-[#232330] p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-wider text-zinc-500 font-semibold">
                  {t.reclaimableCaches}
                </p>
                <div className="flex items-baseline gap-3 mt-1">
                  <span className="text-4xl font-extrabold text-[#FF1E42] neon-text-glow">
                    {formatBytes(
                      cacheItems.reduce((acc, c) => acc + c.sizeBytes, 0)
                    )}
                  </span>
                  <span className="text-xs px-2.5 py-1 rounded-full bg-[#09090D] border border-[#252534] text-zinc-400 flex items-center gap-1.5">
                    <Container className="w-3.5 h-3.5 text-sky-400" />
                    {dockerAvailable ? t.dockerReady : t.dockerMissing}
                  </span>
                  {cacheElapsedMs !== null && (
                    <span className="text-xs text-zinc-500">
                      • {(cacheElapsedMs / 1000).toFixed(2)}s
                    </span>
                  )}
                </div>
              </div>

              <button
                onClick={runCachesScan}
                disabled={isScanningCaches}
                className="px-5 py-2.5 rounded-xl bg-[#FF1E42] hover:bg-[#FF3355] text-white text-xs font-bold flex items-center gap-2 neon-glow cursor-pointer disabled:opacity-60"
              >
                {isScanningCaches ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {t.scanning}
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    {t.scanCaches}
                  </>
                )}
              </button>
            </div>

            {cacheItems.length > 0 && (
              <div className="rounded-2xl bg-[#111118] border border-[#232330] overflow-hidden divide-y divide-[#1D1D28]">
                {cacheItems.map((cache) => {
                  const checked = selectedCacheIds.has(cache.id);
                  return (
                    <div
                      key={cache.id}
                      onClick={() =>
                        setSelectedCacheIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(cache.id)) next.delete(cache.id);
                          else next.add(cache.id);
                          return next;
                        })
                      }
                      className={`px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer transition ${
                        checked
                          ? "bg-[#FF1E42]/[0.06]"
                          : "hover:bg-[#161620]"
                      }`}
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            checked
                              ? "bg-[#FF1E42] border-[#FF1E42] text-white"
                              : "bg-[#09090D] border-zinc-700"
                          }`}
                        >
                          {checked && (
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm text-white">
                              {cache.name}
                            </span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                              {cache.ecosystem}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-400 mt-0.5">
                            {cache.description}
                          </p>
                          <p className="text-[11px] font-mono text-zinc-600 truncate">
                            {cache.path}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-bold text-sm text-white">
                          {formatBytes(cache.sizeBytes)}
                        </span>
                        {!cache.isDocker && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleReveal(cache.path);
                            }}
                            className="p-2 rounded-lg bg-[#09090D] border border-[#232330] text-zinc-400 hover:text-white cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {activeSelectionCount > 0 && (
        <div className="fixed bottom-0 inset-x-0 border-t border-[#282838] bg-[#0D0D14]/95 backdrop-blur-md z-30">
          <div className="max-w-6xl mx-auto px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div>
                <p className="text-xs text-zinc-400">
                  Selected{" "}
                  <strong className="text-white">{activeSelectionCount}</strong>{" "}
                  items
                </p>
                <p className="text-lg font-extrabold text-[#FF1E42]">
                  {formatBytes(activeSelectionBytes)} to sweep
                </p>
              </div>

              <label className="flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg bg-[#151520] border border-[#262636] cursor-pointer">
                <input
                  type="checkbox"
                  checked={permanentDelete}
                  onChange={(e) => setPermanentDelete(e.target.checked)}
                  className="accent-[#FF1E42]"
                />
                <span
                  className={
                    permanentDelete
                      ? "text-red-400 font-semibold"
                      : "text-zinc-300"
                  }
                >
                  {t.permDelete}
                </span>
              </label>
            </div>

            <button
              onClick={() => setConfirmOpen(true)}
              className="px-6 py-2.5 rounded-xl bg-[#FF1E42] hover:bg-[#FF3355] text-white text-sm font-bold flex items-center gap-2 neon-glow transition cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              {t.sweepSelected}
            </button>
          </div>
        </div>
      )}

      {peekTarget && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#12121A] border border-[#2C2C3C] p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">{t.peekTitle}</h3>
                <p className="text-xs text-zinc-400 font-mono">
                  {peekTarget.name}
                </p>
              </div>
              <button
                onClick={() => setPeekTarget(null)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-[#09090D] border border-[#232330] divide-y divide-[#181822] max-h-72 overflow-y-auto">
              {peekTarget.files.map((f) => (
                <div
                  key={f.path}
                  className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <span className="font-mono text-zinc-300 truncate">
                    {f.name}
                  </span>
                  <span className="font-semibold text-[#FF1E42] shrink-0">
                    {formatBytes(f.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {confirmOpen && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#12121A] border border-[#2C2C3C] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FF1E42]/15 border border-[#FF1E42]/40 flex items-center justify-center">
                <Trash2 className="w-5 h-5 text-[#FF1E42]" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  {t.confirmTitle}
                </h3>
                <p className="text-xs text-zinc-400">
                  {permanentDelete ? t.confirmPerm : t.confirmTrash}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#09090D] border border-[#232330] p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-zinc-400">Items:</span>
                <span className="font-semibold text-white">
                  {activeSelectionCount}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Space to reclaim:</span>
                <span className="font-bold text-[#FF1E42]">
                  {formatBytes(activeSelectionBytes)}
                </span>
              </div>
            </div>

            {hasActiveSelected && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex items-start gap-2.5 text-xs text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <span>{t.activeWarning}</span>
              </div>
            )}

            {isSweeping && sweepProgress && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-400">
                  <span>Sweeping...</span>
                  <span>
                    {sweepProgress.current} / {sweepProgress.total}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#09090D] overflow-hidden">
                  <div
                    className="h-full bg-[#FF1E42] transition-all"
                    style={{
                      width: `${
                        (sweepProgress.current /
                          Math.max(1, sweepProgress.total)) *
                        100
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                onClick={() => setConfirmOpen(false)}
                disabled={isSweeping}
                className="px-4 py-2 rounded-xl bg-[#1A1A26] hover:bg-[#232333] text-xs font-medium text-zinc-300 cursor-pointer disabled:opacity-50"
              >
                {t.cancel}
              </button>
              <button
                onClick={handleConfirmSweep}
                disabled={isSweeping}
                className="px-5 py-2 rounded-xl bg-[#FF1E42] hover:bg-[#FF3355] text-xs font-bold text-white neon-glow flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSweeping ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ...
                  </>
                ) : permanentDelete ? (
                  t.deletePerm
                ) : (
                  t.moveTrash
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}