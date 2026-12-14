export type TechCategory =
  | "Node"
  | "Python"
  | "Rust"
  | "Java"
  | "DotNet"
  | "Cpp"
  | "Php"
  | "Dart";

export type SafetyStatus = "Safe" | "Moderate" | "Active";

export interface ArtifactItem {
  id: string;
  name: string;
  projectName: string;
  path: string;
  category: TechCategory;
  sizeBytes: number;
  fileCount: number;
  daysSinceActivity: number;
  safety: SafetyStatus;
}

export interface ScanOptions {
  rootPath: string;
  minSizeMb: number;
  staleDaysThreshold: number;
}

export interface ScanProgress {
  scannedDirs: number;
  foundCount: number;
  currentPath: string;
}

export interface ScanResult {
  items: ArtifactItem[];
  totalSizeBytes: number;
  elapsedMs: number;
}

export interface SweepTarget {
  path: string;
  sizeBytes: number;
}

export interface SweepProgress {
  current: number;
  total: number;
  currentPath: string;
}

export interface SweepError {
  path: string;
  reason: string;
}

export interface SweepResult {
  deletedPaths: string[];
  failed: SweepError[];
  reclaimedBytes: number;
}

export const CATEGORY_META: Record<
  TechCategory,
  { label: string; color: string; badgeClass: string }
> = {
  Node: {
    label: "Node.js",
    color: "#22C55E",
    badgeClass: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  },
  Python: {
    label: "Python",
    color: "#3B82F6",
    badgeClass: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  },
  Rust: {
    label: "Rust",
    color: "#F97316",
    badgeClass: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  },
  Java: {
    label: "Java / Gradle",
    color: "#EF4444",
    badgeClass: "bg-red-500/15 text-red-400 border-red-500/30",
  },
  DotNet: {
    label: ".NET / C#",
    color: "#A855F7",
    badgeClass: "bg-purple-500/15 text-purple-400 border-purple-500/30",
  },
  Cpp: {
    label: "C / C++",
    color: "#06B6D4",
    badgeClass: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
  },
  Php: {
    label: "PHP",
    color: "#6366F1",
    badgeClass: "bg-indigo-500/15 text-indigo-400 border-indigo-500/30",
  },
  Dart: {
    label: "Dart / Flutter",
    color: "#14B8A6",
    badgeClass: "bg-teal-500/15 text-teal-400 border-teal-500/30",
  },
};

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const k = 1024;
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), units.length - 1);
  const value = bytes / Math.pow(k, i);
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(i >= 3 ? 2 : 1)} ${units[i]}`;
}

export function formatAge(days: number): string {
  if (days === 0) return "Today";
  if (days === 1) return "1 day ago";
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? "1 mo ago" : `${months} mos ago`;
}