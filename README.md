<div align="center">
  <img src="assets/logo.png" alt="DevBroom Logo" width="140" />
  <h1>DevBroom</h1>
  <p><strong>Fast, context-aware Rust & Tauri disk cleaner for developers.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Built%20with-Rust%20%2B%20Tauri%20v2-FF1E42?style=for-the-badge" alt="Rust + Tauri" />
    <img src="https://img.shields.io/badge/License-MIT-111118?style=for-the-badge" alt="MIT License" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-232330?style=for-the-badge" alt="Cross-platform" />
  </p>
</div>

---

## About

**DevBroom** is a fast, cross-platform desktop utility built with Rust and Tauri that helps developers reclaim gigabytes of wasted disk space in seconds. Over time, local coding workspaces silently accumulate massive build artifacts and dependency folders like `node_modules`, `.venv`, Rust `target` directories, Gradle caches, and .NET build outputs.

Unlike naive disk cleaners that match folder names blindly, DevBroom uses a **context-aware Rust scanning engine**. Before flagging any directory, it verifies sibling project markers, such as `Cargo.toml`, `package.json`, `pyvenv.cfg`, or `.csproj`, ensuring your personal files are never misidentified. It also analyzes recent project activity, distinguishing stale, untouched workspaces from projects you actively worked on this week.

Safety comes first. By default, DevBroom moves selected artifacts to your operating system’s Trash or Recycle Bin rather than permanently erasing them, while gracefully handling locked files and protected system directories across Windows, macOS, and Linux.

Wrapped in a sleek neon-red and obsidian desktop interface — free of Electron bloat, telemetry, or subscriptions — DevBroom turns tedious cleanup into a one-click workflow. Whether you are freeing space on an overflowing laptop SSD or tidying up months of side projects, DevBroom gives you full visibility and control. Download a native binary and sweep away the clutter today.

---

## Supported Artifacts & Context Markers

| Ecosystem | Detected Directories | Verified Context Marker |
| :--- | :--- | :--- |
| **Node.js / Frontend** | `node_modules`, `.next`, `.nuxt`, `.turbo`, `.parcel-cache`, `dist`, `build` | `package.json` |
| **Python** | `.venv`, `venv`, `env`, `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`, `dist` | `pyvenv.cfg` / `python` binary / `pyproject.toml` |
| **Rust** | `target` | `Cargo.toml` |
| **Java / Kotlin** | `.gradle`, `build`, `target` | `build.gradle(.kts)` / `settings.gradle` / `pom.xml` |
| **.NET / C#** | `bin`, `obj` | `.csproj` / `.fsproj` / `.vbproj` / `.sln` |
| **C / C++** | `build`, `cmake-build-debug`, `cmake-build-release` | `CMakeLists.txt` |
| **PHP** | `vendor` | `composer.json` |
| **Dart / Flutter** | `.dart_tool`, `build` | `pubspec.yaml` |

---

## Tech Stack

- **Backend:** Rust (`ignore`, `rayon`, `walkdir`, `trash`)
- **Framework:** Tauri v2
- **Frontend:** React + TypeScript + Tailwind CSS

---

## Development

```bash
npm install
npm run tauri dev