<p align="center">
  <img src="public/wardrobev-logo.png" alt="WardrobeV" width="140" />
</p>

<h1 align="center">WardrobeV</h1>

<p align="center">
  A modern desktop studio for building, previewing, and exporting GTA V addon clothing packs for <strong>FiveM</strong>, <strong>alt:V</strong>, and <strong>Singleplayer</strong>.
</p>

<p align="center">
  Built by <a href="https://irisyle.live">Project Irisyle</a>
</p>

---

## Features

### Clothing & Prop Management
- **Project-First Workspace (`.wvproj`)**: Organize each clothing pack in a single unified folder (`Cache/`, `Exports/`, and `<project>.wvproj`) with OS file association (double-click `.wvproj` to open directly in WardrobeV) and built-in **Git version control** (initialize, commit, view history, and restore snapshots).
- **Flexible Importing**: Import an entire folder, bulk-import an existing **FiveM resource** (`File → Import FiveM Resource...`, ingesting drawables, textures, first-person alternates, and tattoos), or add individual Male (`mp_m_freemode_01`) and Female (`mp_f_freemode_01`) `.ydd` drawables. Matching `.ytd` textures and first-person models (`*_1.ydd`) in the same folder are automatically paired.
- **Full Slot Coverage**: Supports all **12 ped components** and all **13 prop anchors** (`p_head` through `p_ph_r_hand`).
- **Slot Management**: Drag drawables up or down within a component to reorder them (the export follows the list), duplicate a drawable to a new slot at the end of its component, and add **dummy slots**: invisible placeholder drawables or textures that keep a slot number or texture letter taken, so the ones after them keep their numbers.
- **Detailed Inspector**:
  - Custom labels (for your own organization), component/prop slot, ped gender, slot index, and normal (`_u` / `_uni`) vs. skin (`_r` / `_whi`) body type.
  - Add, remove, and reorder textures (order automatically assigns letters `a`–`z`).
  - Import textures as `.ytd` files or as images (`.png`, `.jpg`, `.dds`, `.tga`, `.bmp`). Images are converted to a `.ytd` in the project's `Cache/` folder, using the default format and maximum size from Settings, with mipmaps. A DDS that is already power-of-two and mipmapped keeps its compression.
  - **Linked texture copies**: copy a texture (or all of a drawable's textures) and paste it onto other drawables as a linked copy. Replacing, optimizing, converting, baking or renaming any copy changes all of them; each drawable still gets its own file when you build.
  - Replace a texture from its right-click menu, or by dropping a file from Explorer onto its row (drop several to add them, or a `.psd` / `.pdn` onto a row to link it as that texture's source).
  - First-person alternate model support.
  - Game flags (`ePedCompFlags`), cloth/footstep audio, high-heel height, hair shrink, hair-under-prop scale, prop render flags (`PRF_ALPHA`, `PRF_DECAL`, `PRF_CUTOUT`), and raw expression modifiers.

### Health Checks & One-Click Fixes
- Automatically detects slot collisions, missing or excess textures (>26), guessed gender, unrecognised filenames, missing files, oversized files (>16 MB FiveM streaming warning), missing mipmaps, and textures over 2048 px.
- Every finding includes contextual **Fix** buttons, plus **Fix All** to automatically renumber collisions, trim excess textures, downscale oversized textures, and regenerate mipmaps.
- **Non-destructive**: Optimized and converted textures are saved as new copies—your original files are never overwritten, and you can revert at any time.
- **Linked source files**: Link a Photoshop (`.psd`), Paint.NET (`.pdn`) or image file to a texture (textures imported from an image are linked to it automatically) and bake it into the `.ytd` whenever you like, keeping its normal / specular maps. When you save a source file, WardrobeV can update the texture for you, ask first, or leave it (**Settings**). Changed sources are always baked before export. PSDs need *Maximize Compatibility* (the default).
- **3D preview file**: Show a `.psd`, `.pdn` or image on a drawable in the 3D viewport without linking it to any texture (**3D Preview** under the texture list, or drop a PSD / PDN beside the rows). It reloads each time you save it, so one PSD holding every colour variant can be previewed by toggling its layers.

### Tattoos & Badges
- Import PNG, JPG, BMP, TGA, or `.ytd` designs.
- Choose body zone (`Torso`, `Head`, `Left/Right Arm`, `Left/Right Leg`), ped gender (`Male`, `Female`, or `Both`), and type (`Tattoo` on skin or `Badge` on clothing).
- Drag directly on the zone UV grid to position, scale, and rotate.

### Interactive 3D Ped Preview
- Preview your clothing on real GTA V Male and Female freemode peds with orbit, pan, zoom, camera presets (`Front`, `Side`, `Back`, `Focus`), turntable rotation, wireframe/clay toggles, and multi-texture switching.
- Pop the 3D viewport out into a **separate window** (`F11`) for multi-monitor setups.
- Layer drawables from other slots with the **Multi-Drawable Preview**; each layer can show its own live `.psd` / `.pdn` / image preview file.

### Multi-Platform Export
- **FiveM**: Generates `fxmanifest.lua`, per-ped shop `.meta`, binary `.ymt`, organized `stream/[male|female]/<component>/` assets, first-person alternates (`PED_FIRST_PERSON_ALTERNATE_DATA`), and tattoo overlays (`PED_OVERLAY_FILE`, `TATTOO_SHOP_DLC_FILE`).
- **alt:V**: Generates `resource.toml`, `stream.toml`, `stream/<pack>_<gender>.rpf/` folders, and tattoos.
- **Singleplayer**: Builds a ready-to-install `dlc.rpf` with `content.xml`, `setup2.xml`, metadata, and per-gender RPFs.
- **Folders**: Exports cleanly renamed files only.
- **Export Versioning & FiveM Recovery**: Toggle versioned builds (`v1/`, `v2/`, ... with automatic migration of prior direct exports to `v1/`), and get a FiveM-adjusted `<project>.wvproj` recovery backup inside every FiveM export so you can rebuild a lost project folder in one click.
- **Automatic Addon Splitting**: Drawables are numbered contiguously from `000` per component and gender, and packs exceeding 256 drawables per slot (or 255 total props per gender) are automatically split into additional addons.

---

## Getting Started

1. Download the latest Windows installer (`.exe` or `.msi`) from [GitHub Releases](https://github.com/Project-Irisyle/WardrobeV/releases/latest).
   > **Note (Windows SmartScreen):** Because WardrobeV is currently unsigned, Windows SmartScreen may show *"Windows protected your PC"* on first install. Click **More info → Run anyway** to proceed.
2. **Launch WardrobeV** and create a new project (or open an existing `.wvproj`).
2. *(Optional, for 3D Preview)* Open **Tools → GTA V Setup & Base Ped Extraction**, locate your GTA V (Legacy) folder, and extract the base freemode ped meshes.
3. Click **Import Folder**, **File → Import FiveM Resource...**, or **+ Male** / **+ Female** to load your clothing assets.
4. Review any items flagged under **Findings**, or click **Fix All** to automatically resolve collisions and texture issues.
5. Switch to the **Tattoos** tab to add overlays.
6. Click **Export** (or **Build project**), choose your target platform (**FiveM**, **alt:V**, **Singleplayer**, or **Folders**), and pick an output directory.

### Keyboard Shortcuts
| Shortcut | Action |
| :--- | :--- |
| `Ctrl + O` | Import clothing folder |
| `Ctrl + Shift + O` | Open project |
| `Ctrl + S` | Save project |
| `Ctrl + Shift + S` | Save project as |
| `Ctrl + Z` | Undo |
| `Ctrl + Y` / `Ctrl + Shift + Z` | Redo |
| `Ctrl + 3` | Toggle 3D Ped Viewport |
| `F11` | Pop out / dock 3D Ped Viewport |

---

## Contributing & License

Want to build WardrobeV from source, explore the architecture, or help improve it? See [CONTRIBUTING.md](CONTRIBUTING.md).

The placeholder drawable and texture used for dummy slots come from [grzyClothTool](https://github.com/grzybeek/grzyClothTool) (GPL-3.0).

WardrobeV is open-source under the **GNU General Public License v3.0** ([LICENSE](LICENSE)). While the license permits forking, **we strongly prefer that you submit Pull Requests back to WardrobeV rather than releasing a standalone fork as its own separate tool**—keeping improvements in one place benefits the entire community.
