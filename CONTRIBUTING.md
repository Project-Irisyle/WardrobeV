# Contributing to WardrobeV

Thanks for your interest in contributing to WardrobeV! This guide covers the technical architecture, local development setup, testing, and commit conventions.

> **Pull Requests over Standalone Forks**: WardrobeV is licensed under **GPL-3.0**. While the license gives you the legal right to fork, we strongly prefer that you open a Pull Request here rather than rebranding and releasing your own separate fork. Contributing upstream keeps fixes, format updates, and new features together for everyone in the community.

---

## Architecture Overview

WardrobeV is a desktop application built with **Tauri 2 (Rust)**, **React 19 + TypeScript + Tailwind CSS v4 + Three.js**, and a **.NET 10 C# helper (`rage_bridge`)** powered by [CodeWalker](https://github.com/dexyfex/CodeWalker) for RAGE binary file I/O.

```text
React UI (src/)                     Drawable list, item editor, Texture Studio, Tattoos, 3D Ped Viewport
   │  Tauri v2 IPC commands
   ▼
Rust Core (src-tauri/src/cloth/)
   ├── scanner.rs                   Recursive .ydd/.ytd discovery, regex parsing, pairing, gender detection
   ├── reindexer.rs                 Sequential slot renumbering and collision resolution
   ├── exporter.rs                  Pack planning: contiguous numbering, validation, 256-slot/255-prop splitting
   ├── textures.rs                  Texture inspection, optimization, TGA/YTD decoding, Texture Studio encoding
   ├── optimizer.rs                 DDS header reader and FiveM 16 MB streaming budget checks
   ├── game_extractor.rs            GTA V detection (Registry + Steam VDF) and RPF7 base ped extraction
   ├── bridge.rs                    Locates and invokes rage_bridge.exe over JSON/stdout
   └── types.rs / joaat.rs          Shared domain types and RAGE JOAAT hashing
   │  Child process (JSON contract)
   ▼
rage_bridge (tools/rage_bridge/, C# .NET 10 + CodeWalker.Core)
   ├── Program.cs                   CLI dispatcher, base ped & drawable mesh/texture extraction + caching
   ├── TextureTools.cs              BC1–BC7 decode/encode (BCnEncoder.Net), mipmap generation, TGA/PNG conversion
   └── PackBuilder.cs               Binary CPedVariationInfo .ymt, shop .meta, tattoos, FiveM / alt:V / SP dlc.rpf
```

### Key Design Decisions
- **Business logic lives in Rust**: Scanning, pairing, reindexing, validation, and addon splitting are implemented and unit-tested in `src-tauri/src/cloth/`.
- **`rage_bridge` is a thin RAGE I/O layer**: It receives a fully planned JSON payload from Rust and handles RAGE resource serialization (`.ymt`, `.ytd`, `.ydd`, `dlc.rpf`).
- **Non-destructive asset handling**: Optimized or Texture Studio-edited `.ytd` files are written as new copies into the project's `Cache/drawables/` folder (stored relative to the `.wvproj`), so source files are never mutated and projects stay portable.

---

## Prerequisites

- **Node.js** 20+ (22 recommended)
- **Rust** stable toolchain (MSVC on Windows)
- **.NET 10 SDK** (for building `tools/rage_bridge`)
- **CodeWalker.Core**: `tools/rage_bridge/rage_bridge.csproj` references `temp_codewalker/CodeWalker.Core/CodeWalker.Core.csproj` (excluded from git; clone [CodeWalker](https://github.com/dexyfex/CodeWalker) into `temp_codewalker/` locally).

---

## Local Development

```bash
npm install
npm run build:bridge   # publishes self-contained rage_bridge to tools/rage_bridge/publish
npm run tauri dev      # launches desktop app with Vite hot reload
```

`bridge.rs` automatically resolves `rage_bridge.exe` from (in order):
1. Bundled app resources (`rage_bridge/rage_bridge.exe`)
2. Next to the WardrobeV executable
3. Most recently built dev binary under `tools/rage_bridge/{publish,bin/Release/net10.0,bin/Debug/net10.0}`

### Release Build

```bash
npm run tauri:build
```

Publishes a self-contained `rage_bridge` (no .NET runtime required for end users) and bundles it via `src-tauri/tauri.bundle.conf.json`.

---

## Running Tests & Checks

```bash
npx tsc --noEmit       # TypeScript type-check
npm run build          # Frontend production bundle (tsc + vite)
npm test               # Rust unit tests (cd src-tauri && cargo test)
```

Integration tests that require a sample pack or local GTA V installation are marked `#[ignore]`:

```bash
cd src-tauri
cargo test -- --ignored
```

To verify `rage_bridge` builds cleanly:

```bash
dotnet build tools/rage_bridge/rage_bridge.csproj -c Release
```

---

## Commit Message Standard

All commits and Pull Request titles must follow **Conventional Commits** (enforced by CI on PRs):

```text
<type>(<scope>): <short description>
```

### Types
- `feat`: New feature
- `fix`: Bug fix
- `refactor`: Code change that neither fixes a bug nor adds a feature
- `perf`: Performance improvement
- `docs`: Documentation changes
- `test`: Adding or updating tests
- `ci`: CI/CD workflow changes
- `build`: Build system or dependency changes
- `chore`: Maintenance tasks

### Common Scopes
`ui`, `viewport`, `studio`, `tattoos`, `scanner`, `exporter`, `textures`, `bridge`, `project`, `git`, `ci`, `docs`

### Examples
- `feat(exporter): add export versioning toggle with auto-migration`
- `fix(studio): preserve secondary maps when saving multi-texture ytd`
- `ci(github): add frontend and rust test workflows`

---

## Licensing & Third-Party Notes

- **WardrobeV** is licensed under the **GNU General Public License v3.0** ([LICENSE](LICENSE)). Any redistributed modifications or derivatives must also remain open-source under GPL-3.0.
- [CodeWalker](https://github.com/dexyfex/CodeWalker) by dexyfex is used by `rage_bridge` for RAGE binary file formats. It is not redistributed in this repository; review its terms before distributing compiled binaries that bundle it.
- [grzyClothTool](https://github.com/grzybeek/grzyClothTool) (GPL-3.0) was referenced for GTA V / FiveM / alt:V metadata formats and output layouts.
