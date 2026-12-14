import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  FolderOpen,
  HardDrive,
  Loader2,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import "./App.css";
import {
  ArtifactItem,
  CATEGORY_META,
  formatAge,
  formatBytes,
  ScanProgress,
  ScanResult,
  SweepProgress,
  SweepResult,
  TechCategory,
} from "./types";

type SortKey = "size" | "age" | "name";

const DEMO_ITEMS: ArtifactItem[] = [
  {
    id: "/projects/saas-dashboard/node_modules",
    name: "node_modules",
    projectName: "saas-dashboard",
    path: "/projects/saas-dashboard/node_modules",
    category: "Node",
    sizeBytes: 1_840_000_000,
    fileCount: 48210,
    daysSinceActivity: 64,
    safety: "Safe",
  },
  {
    id: "/projects/rust-engine/target",
    name: "target",
    projectName: "rust-engine",
    path: "/projects/rust-engine/target",
    category: "Rust",
    sizeBytes: 4_520_000_000,
    fileCount: 12940,
    daysSinceActivity: 45,
    safety: "Safe",
  },
  {
    id: "/projects/ml-pipeline/.venv",
    name: ".venv",
    projectName: "ml-pipeline",
    path: "/projects/ml-pipeline/.venv",
    category: "Python",
    sizeBytes: 2_910_000_000,
    fileCount: 31020,
    daysSinceActivity: 3,
    safety: "Active",
  },
  {
    id: "/projects/android-client/.gradle",
    name: ".gradle",
    projectName: "android-client",
    path: "/projects/android-client/.gradle",
    category: "Java",
    sizeBytes: 980_000_000,
    fileCount: 6420,
    daysSinceActivity: 19,
    safety: "Moderate",
  },
];

export default function App() {
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const [rootPath, setRootPath] = useState("");
  const [suggestedPaths, setSuggestedPaths] = useState<string[]>([]);
  const [minSizeMb, setMinSizeMb] = useState(10);
  const [staleDays, setStaleDays] = useState(30);
  const [showSettings, setShowSettings] = useState(false);

  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [scanElapsedMs, setScanElapsedMs] = useState<number | null>(null);
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<TechCategory | "ALL">(
    "ALL"
  );
  const [onlySafeFilter, setOnlySafeFilter] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("size");

  const [permanentDelete, setPermanentDelete] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSweeping, setIsSweeping] = useState(false);
  const [sweepProgress, setSweepProgress] = useState<SweepProgress | null>(
    null
  );
  const [lastSweepResult, setLastSweepResult] = useState<SweepResult | null>(
    null
  );

  useEffect(() => {
    if (isTauri) {
      invoke<string[]>("get_suggested_paths")
        .then((paths) => {
          setSuggestedPaths(paths);
          if (paths.length > 0) setRootPath(paths[0]);
        })
        .catch(() => {});
    }

    let unlistenScan: (() => void) | undefined;
    let unlistenSweep: (() => void) | undefined;
    let mounted = true;

    const setup = async () => {
      try {
        const u1 = await listen<ScanProgress>("scan-progress", (e) => {
          if (mounted) setScanProgress(e.payload);
        });
        const u2 = await listen<SweepProgress>("sweep-progress", (e) => {
          if (mounted) setSweepProgress(e.payload);
        });
        if (!mounted) {
          u1();
          u2();
        } else {
          unlistenScan = u1;
          unlistenSweep = u2;
        }
      } catch {
        // Ignored outside Tauri
      }
    };
    setup();

    return () => {
      mounted = false;
      unlistenScan?.();
      unlistenSweep?.();
    };
  }, [isTauri]);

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

  const handleScan = async () => {
    setErrorMsg(null);
    setLastSweepResult(null);

    if (!isTauri) {
      setItems(DEMO_ITEMS);
      setScanElapsedMs(142);
      setSelectedIds(
        new Set(
          DEMO_ITEMS.filter((i) => i.safety === "Safe").map((i) => i.id)
        )
      );
      return;
    }

    if (!rootPath.trim()) {
      setErrorMsg("Select or paste a folder path before scanning.");
      return;
    }

    setIsScanning(true);
    setScanProgress(null);

    try {
      const res = await invoke<ScanResult>("scan_workspace", {
        options: {
          rootPath: rootPath.trim(),
          minSizeMb,
          staleDaysThreshold: staleDays,
        },
      });
      setItems(res.items);
      setScanElapsedMs(res.elapsedMs);
      setSelectedIds(
        new Set(
          res.items.filter((i) => i.safety === "Safe").map((i) => i.id)
        )
      );
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsScanning(false);
      setScanProgress(null);
    }
  };

  const handleReveal = async (path: string) => {
    if (!isTauri) return;
    try {
      await revealItemInDir(path);
    } catch (err) {
      setErrorMsg(`Cannot open folder: ${String(err)}`);
    }
  };

  const handleConfirmSweep = async () => {
    const targets = items.filter((i) => selectedIds.has(i.id));
    if (targets.length === 0) return;

    if (!isTauri) {
      const reclaimed = targets.reduce((acc, i) => acc + i.sizeBytes, 0);
      setItems((prev) => prev.filter((i) => !selectedIds.has(i.id)));
      setSelectedIds(new Set());
      setConfirmOpen(false);
      setLastSweepResult({
        deletedPaths: targets.map((t) => t.path),
        failed: [],
        reclaimedBytes: reclaimed,
      });
      return;
    }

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

  const hasActiveSelected = useMemo(
    () => selectedItems.some((i) => i.safety === "Active"),
    [selectedItems]
  );

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectSafeOnly = () => {
    setSelectedIds(
      new Set(
        filteredItems.filter((i) => i.safety === "Safe").map((i) => i.id)
      )
    );
  };

  const selectAllVisible = () => {
    setSelectedIds(new Set(filteredItems.map((i) => i.id)));
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#09090D] text-zinc-100">
      <header className="border-b border-[#232330] bg-[#0B0B11]/90 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-5 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#FF1E42]/15 border border-[#FF1E42]/40 flex items-center justify-center neon-glow">
              <Flame className="w-5 h-5 text-[#FF1E42]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">
                  Dev<span className="text-[#FF1E42]">Broom</span>
                </h1>
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#191924] text-zinc-400 border border-[#2A2A38]">
                  v0.1
                </span>
              </div>
              <p className="text-xs text-zinc-500">
                Context-aware developer artifact cleaner
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!isTauri && (
              <span className="text-xs px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/30">
                Browser UI Preview (Demo Mode)
              </span>
            )}
            <button
              onClick={() => setShowSettings((s) => !s)}
              className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-2 transition cursor-pointer ${
                showSettings
                  ? "bg-[#FF1E42]/15 border-[#FF1E42]/50 text-[#FF1E42]"
                  : "bg-[#12121A] border-[#232330] text-zinc-300 hover:border-zinc-600"
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
              Settings
            </button>
          </div>
        </div>

        {showSettings && (
          <div className="border-t border-[#232330] bg-[#0F0F16]">
            <div className="max-w-6xl mx-auto px-5 py-4 flex flex-wrap items-center gap-6 text-sm">
              <label className="flex items-center gap-2.5 text-zinc-300">
                <span className="text-xs text-zinc-400">
                  Min artifact size (MB):
                </span>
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
                <span className="text-xs text-zinc-400">
                  Mark safe after (days untouched):
                </span>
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
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 py-6 pb-28 space-y-6">
        <section className="rounded-2xl bg-[#111118] border border-[#232330] p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1 flex items-center gap-2 bg-[#09090D] border border-[#232330] focus-within:border-[#FF1E42]/70 rounded-xl px-3.5 py-2.5 transition">
              <HardDrive className="w-4 h-4 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder={
                  isTauri
                    ? "Enter or select workspace path (e.g. C:\\Projects or ~/dev)"
                    : "Click SCAN to load interactive demo data..."
                }
                className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
              />
            </div>

            <div className="flex gap-2.5">
              {isTauri && (
                <button
                  onClick={handleBrowseFolder}
                  disabled={isScanning}
                  className="px-4 py-2.5 rounded-xl bg-[#181822] hover:bg-[#20202D] border border-[#2A2A3A] text-sm font-medium text-zinc-200 flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  <FolderOpen className="w-4 h-4 text-[#FF1E42]" />
                  Browse
                </button>
              )}

              <button
                onClick={handleScan}
                disabled={isScanning}
                className="px-6 py-2.5 rounded-xl bg-[#FF1E42] hover:bg-[#FF3355] text-white text-sm font-semibold tracking-wide flex items-center gap-2 neon-glow transition cursor-pointer disabled:opacity-60"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    SCANNING
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    SCAN
                  </>
                )}
              </button>
            </div>
          </div>

          {suggestedPaths.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-zinc-500 mr-1">Quick paths:</span>
              {suggestedPaths.slice(0, 6).map((p) => (
                <button
                  key={p}
                  onClick={() => setRootPath(p)}
                  className={`text-[11px] px-2.5 py-1 rounded-lg border transition cursor-pointer truncate max-w-[220px] ${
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

          {isScanning && scanProgress && (
            <div className="pt-2 border-t border-[#1D1D28] flex items-center justify-between text-xs text-zinc-400 gap-4">
              <span className="truncate">
                Scanning: <span className="text-zinc-300">{scanProgress.currentPath}</span>
              </span>
              <span className="shrink-0 font-mono text-[#FF1E42]">
                {scanProgress.scannedDirs.toLocaleString()} dirs •{" "}
                {scanProgress.foundCount} found
              </span>
            </div>
          )}
        </section>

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
                  Swept {lastSweepResult.deletedPaths.length} folders — reclaimed{" "}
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
                <p className="font-semibold">
                  {lastSweepResult.failed.length} item(s) could not be removed:
                </p>
                {lastSweepResult.failed.map((f) => (
                  <p key={f.path} className="text-amber-200/80">
                    • <span className="font-mono">{f.path}</span>: {f.reason}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}

        {items.length > 0 && (
          <section className="rounded-2xl bg-[#111118] border border-[#232330] p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-wider text-zinc-500 font-semibold">
                  Reclaimable Workspace Space
                </p>
                <div className="flex items-baseline gap-3 mt-1">
                  <span className="text-4xl font-extrabold text-[#FF1E42] neon-text-glow tracking-tight">
                    {formatBytes(totalBytes)}
                  </span>
                  <span className="text-sm text-zinc-400">
                    across {items.length} artifacts
                    {scanElapsedMs !== null && ` • ${(scanElapsedMs / 1000).toFixed(2)}s`}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={selectSafeOnly}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-xs font-medium cursor-pointer transition"
                >
                  Select Safe ({staleDays}d+)
                </button>
                <button
                  onClick={selectAllVisible}
                  className="px-3 py-1.5 rounded-lg bg-[#181822] hover:bg-[#222230] border border-[#2A2A3A] text-zinc-300 text-xs font-medium cursor-pointer transition"
                >
                  Select All
                </button>
                <button
                  onClick={deselectAll}
                  className="px-3 py-1.5 rounded-lg bg-[#181822] hover:bg-[#222230] border border-[#2A2A3A] text-zinc-400 text-xs font-medium cursor-pointer transition"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="h-2.5 w-full rounded-full bg-[#09090D] overflow-hidden flex">
              {categoryBreakdown.map(([cat, bytes]) => {
                const pct = totalBytes > 0 ? (bytes / totalBytes) * 100 : 0;
                return (
                  <div
                    key={cat}
                    style={{
                      width: `${pct}%`,
                      backgroundColor: CATEGORY_META[cat].color,
                    }}
                    title={`${CATEGORY_META[cat].label}: ${formatBytes(bytes)}`}
                  />
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => setCategoryFilter("ALL")}
                  className={`text-xs px-2.5 py-1 rounded-lg border cursor-pointer transition ${
                    categoryFilter === "ALL"
                      ? "bg-[#FF1E42]/15 border-[#FF1E42]/50 text-[#FF1E42]"
                      : "bg-[#09090D] border-[#232330] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  All ({items.length})
                </button>
                {categoryBreakdown.map(([cat, bytes]) => (
                  <button
                    key={cat}
                    onClick={() =>
                      setCategoryFilter((prev) => (prev === cat ? "ALL" : cat))
                    }
                    className={`text-xs px-2.5 py-1 rounded-lg border flex items-center gap-1.5 cursor-pointer transition ${
                      categoryFilter === cat
                        ? "bg-[#FF1E42]/15 border-[#FF1E42]/50 text-white"
                        : "bg-[#09090D] border-[#232330] text-zinc-400 hover:text-zinc-200"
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

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setOnlySafeFilter((s) => !s)}
                  className={`text-xs px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer transition ${
                    onlySafeFilter
                      ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-400"
                      : "bg-[#09090D] border-[#232330] text-zinc-400"
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Safe only
                </button>

                <div className="flex items-center gap-1.5 bg-[#09090D] border border-[#232330] rounded-lg px-2.5 py-1.5">
                  <Search className="w-3.5 h-3.5 text-zinc-500" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter..."
                    className="w-28 sm:w-36 bg-transparent text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none"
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
          <section className="rounded-2xl bg-[#111118] border border-[#232330] overflow-hidden divide-y divide-[#1D1D28]">
            {filteredItems.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-500">
                No artifacts match current filters.
              </div>
            ) : (
              filteredItems.map((item) => {
                const checked = selectedIds.has(item.id);
                const meta = CATEGORY_META[item.category];
                return (
                  <div
                    key={item.id}
                    onClick={() => toggleItem(item.id)}
                    className={`px-4 py-3.5 flex items-center justify-between gap-4 transition cursor-pointer ${
                      checked
                        ? "bg-[#FF1E42]/[0.06] hover:bg-[#FF1E42]/[0.09]"
                        : "hover:bg-[#161620]"
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                          checked
                            ? "bg-[#FF1E42] border-[#FF1E42] text-white"
                            : "bg-[#09090D] border-zinc-700"
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-white truncate">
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

                          {item.safety === "Safe" && (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 flex items-center gap-1">
                              <ShieldCheck className="w-3 h-3" /> Safe
                            </span>
                          )}
                          {item.safety === "Active" && (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/25 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" /> Active
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-3 mt-1 text-xs text-zinc-500">
                          <span className="truncate font-mono" title={item.path}>
                            {item.path}
                          </span>
                          <span className="shrink-0">
                            {item.fileCount.toLocaleString()} files
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right">
                        <div className="font-bold text-sm text-white">
                          {formatBytes(item.sizeBytes)}
                        </div>
                        <div className="text-[11px] text-zinc-500 flex items-center justify-end gap-1">
                          <Clock className="w-3 h-3" />
                          {formatAge(item.daysSinceActivity)}
                        </div>
                      </div>

                      {isTauri && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleReveal(item.path);
                          }}
                          title="Show in folder"
                          className="p-2 rounded-lg bg-[#09090D] border border-[#232330] text-zinc-400 hover:text-white hover:border-zinc-500 transition cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </section>
        ) : (
          !isScanning && (
            <section className="rounded-2xl border border-dashed border-[#262636] bg-[#0D0D14]/60 p-12 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[#FF1E42]/10 border border-[#FF1E42]/30 flex items-center justify-center">
                <Flame className="w-6 h-6 text-[#FF1E42]" />
              </div>
              <h2 className="text-base font-semibold text-zinc-200">
                Ready to reclaim your disk space
              </h2>
              <p className="text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
                Pick your projects folder and press <strong className="text-zinc-300">SCAN</strong>.
                DevBroom verifies markers like <code className="text-zinc-400">Cargo.toml</code>,{" "}
                <code className="text-zinc-400">package.json</code>, and{" "}
                <code className="text-zinc-400">pyvenv.cfg</code> so your personal files are never
                touched.
              </p>
            </section>
          )
        )}
      </main>

      {selectedItems.length > 0 && (
        <div className="fixed bottom-0 inset-x-0 border-t border-[#282838] bg-[#0D0D14]/95 backdrop-blur-md z-30">
          <div className="max-w-6xl mx-auto px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div>
                <p className="text-xs text-zinc-400">
                  Selected{" "}
                  <strong className="text-white">{selectedItems.length}</strong>{" "}
                  items
                </p>
                <p className="text-lg font-extrabold text-[#FF1E42]">
                  {formatBytes(selectedBytes)} to sweep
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
                    permanentDelete ? "text-red-400 font-semibold" : "text-zinc-300"
                  }
                >
                  Permanent delete (skip Trash)
                </span>
              </label>
            </div>

            <button
              onClick={() => setConfirmOpen(true)}
              className="px-6 py-2.5 rounded-xl bg-[#FF1E42] hover:bg-[#FF3355] text-white text-sm font-bold flex items-center gap-2 neon-glow transition cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              SWEEP SELECTED
            </button>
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
                  Confirm Workspace Sweep
                </h3>
                <p className="text-xs text-zinc-400">
                  {permanentDelete
                    ? "Files will be permanently erased!"
                    : "Files will be moved safely to system Trash."}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#09090D] border border-[#232330] p-3.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-zinc-400">Artifacts to remove:</span>
                <span className="font-semibold text-white">
                  {selectedItems.length}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Space to reclaim:</span>
                <span className="font-bold text-[#FF1E42]">
                  {formatBytes(selectedBytes)}
                </span>
              </div>
            </div>

            {hasActiveSelected && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex items-start gap-2.5 text-xs text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <span>
                  Warning: your selection includes <strong>Active</strong>{" "}
                  projects modified in the last 7 days.
                </span>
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
                        (sweepProgress.current / Math.max(1, sweepProgress.total)) *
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
                Cancel
              </button>
              <button
                onClick={handleConfirmSweep}
                disabled={isSweeping}
                className="px-5 py-2 rounded-xl bg-[#FF1E42] hover:bg-[#FF3355] text-xs font-bold text-white neon-glow flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSweeping ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Sweeping...
                  </>
                ) : permanentDelete ? (
                  "Delete Permanently"
                ) : (
                  "Move to Trash"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}