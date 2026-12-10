# Changelog

All notable changes to WardrobeV are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.7] - 2026-12-09

### Fixed

- The audio preset dropdown now lists every preset the game has (67), including the cop belt,
  backpack, gas mask, tool belt, scuba and the rest of the gear sounds, which are grouped under
  *Gear & other*.

## [0.2.6] - 2026-12-09

### Added

- **Linked texture copies.** Right-click a texture and choose *Copy Texture*, or copy all of a
  drawable's textures (from its right-click menu or the empty part of its texture list). Then
  right-click another drawable, or the empty part of its texture list, and choose *Paste ... as
  Linked Copies*. Replacing, optimizing, converting, reverting, baking or renaming any copy
  changes all of them. Letters and file names stay per drawable, and each drawable still exports
  its own file. Linked rows show the number of copies; *Unlink This Copy* makes one independent
  again.

## [0.2.5] - 2026-12-09

### Added

- **Undo and redo** (Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z, and the new **Edit** menu) for changes to
  drawables, textures and tattoos, up to 100 steps. Undoing back to the saved state clears the
  unsaved-changes mark. Text fields keep their own undo while you type in them.
- Type **wv** in Windows Search to find WardrobeV: the installer adds a Start menu shortcut named
  *WV*, and Win+R → `wv` starts it too. Existing installs get these with their next update.

## [0.2.4] - 2026-12-09

### Added

- **Dummy slots.** A dummy drawable is an invisible placeholder that keeps its slot number taken in
  the export, so the drawables after it keep their numbers; a dummy texture does the same for a
  texture letter. Right-click a component or a drawable and choose *Add Dummy Slot* (it goes at
  the end of the component), or use **Dummy** under a drawable's texture list. Placeholders in a
  scanned folder or an imported FiveM resource are recognised, and grzyClothTool projects keep
  their reserved drawables as dummy slots instead of dropping them.
- **Duplicate to New Slot** in a drawable's right-click menu: a copy with the same model and
  textures, added at the end of its component.
- **Drag drawables to reorder them** within a component. They swap slot numbers among
  themselves, and the export follows the new order.
- **3D preview file**: show a `.psd`, `.pdn` or image on a drawable in the 3D viewport without
  linking it to a texture (**3D Preview** under the texture list, or drop a PSD / PDN beside the
  texture rows). It reloads each time you save it.
- **Live previews on layered drawables**: each drawable in the Multi-Drawable Preview can show its
  own preview file, from the eye button on its row.
- **Update textures when their source file is saved**, with a new setting: Off, Ask (the
  default) or On. Images imported as textures are linked as their source, so exporting over the
  PNG updates the texture.

### Changed

- The texture *Live* menu is now **Source**: link a `.psd`, `.pdn` or image to a texture and bake
  it in when you choose (and before export). A linked file no longer paints the 3D viewport; use
  the 3D preview file for that. A bake now uses the maximum size from Settings rather than the
  texture's current size.
- The drawable list always shows each component in slot-number order.

## [0.2.3] - 2026-12-09

### Fixed

- The **Audio preset** field showed no options. It is now a dropdown of the known presets, grouped
  by upper body, lower body and shoes, with a *Custom...* entry for any other name. This applies to
  both the inspector and bulk edit.

## [0.2.2] - 2026-12-09

### Added

- A progress indicator under the texture list while images are being imported, with the file name
  and, for several files, a count and progress bar.

### Changed

- **Much faster texture compression.** BC7, BC3 and BC1 textures are now compressed with Intel's
  ISPC encoder, split across all CPU cores:
  - Importing a 2048 px image as BC7 took about a minute; it now takes under a second, with better
    image quality.
  - **Optimize** on a dictionary of six BC7 textures took 49 seconds; it now takes about 4.
  - **Convert** and baking a linked PSD / PDN use the same encoder; a 2048 px BC7 texture now takes
    a second or two.

  Maps that an action doesn't change (normal, specular...) are kept exactly as they were.

## [0.2.1] - 2026-12-09

### Added

- **Import images as textures.** Add, Replace, drag and drop, and *Locate file...* accept `.png`,
  `.jpg`, `.dds`, `.tga` and `.bmp` as well as `.ytd`. Images are converted to a `.ytd` in the
  project's `Cache/` folder, using the default format and maximum size from Settings, with
  mipmaps. A DDS that is already power-of-two and mipmapped is used as it is, keeping its
  compression.

## [0.2.0] - 2026-12-09

### Added

- **Redesigned drawable editor.** A header with the drawable's slot, gender, texture count and size,
  a toolbar (3D Preview, Optimize, Convert, Analyse, Open), and three tabs: **General**, **Findings**
  (grouped, with Fix buttons) and **Files**. Texture rows show thumbnails.
- **Texture multi-select and drag sorting.** Select textures with Click, Ctrl+Click, Shift+Click,
  Shift+Arrow keys or Ctrl+A, then drag them to a new position; the letters update to match.
  Optimize, Convert, Revert, Move and Remove apply to every selected texture.
- **Texture names.** Give a texture variant a name with F2, a double-click or *Rename* in its
  right-click menu. Names are saved with the project and shown in the 3D viewport; they are not
  exported.
- **Replace a texture.** Choose *Replace with Another .ytd...* in a texture's right-click menu, or drop
  a `.ytd` from Explorer onto its row. The variant keeps its letter, name and position.
- **Drop files on the texture list.** Drop several `.ytd` files to add them, or drop a `.psd` / `.pdn`
  on a texture to link it for live preview.
- **Edit several drawables at once.** Select more than one drawable to set gender, type, body type,
  audio, high heels and flags on all of them. Fields that differ show as *mixed* and are left alone
  until you change them. You can also optimize, convert, revert or remove all their textures.
- **Live PSD / PDN preview.** Link a Photoshop (`.psd`) or Paint.NET (`.pdn`) file to a texture. The
  3D viewport (docked or popped out) updates every time you save the file, and the image is baked
  into the `.ytd`, keeping its normal and specular maps, with *Bake Live Source Now* or automatically
  before export. PSDs must be saved with *Maximize Compatibility* (Photoshop's default). Paint.NET
  layers are combined with normal blending only.
- **Unsaved changes in the title bar.** The window title shows the project's name, followed by `*`
  while there are unsaved changes.

### Changed

- **Projects are self-contained.** When you save, files the project uses from outside its folder
  (imported drawables and textures, first-person models, relinked files, tattoo images) are copied
  into its `Cache/` folder, and the project uses the copies. A project can now be moved or shared
  without broken paths.
- **Clear cache** (Settings) also clears the cached base peds and any optimized texture copies that
  no open drawable uses.
- The 3D viewport and three.js load the first time the viewport opens, so the app starts faster.
- Texture analysis checks all of a drawable's textures in one pass.
- Saved panel sizes no longer squeeze the editor off a smaller window: the 3D viewport gives way
  first, then the drawable list.
- The drawable list supports Arrow keys, Home, End and Delete, and Shift-selection extends from the
  last plain or Ctrl click.
- Pulling, switching branches or aborting a merge in the Git panel offers to save first, since these
  reload the project from disk.

### Removed

- **Texture Studio.** Edit textures in your image editor and link the file for live preview instead.
  Projects that used Texture Studio still open; its data is dropped on the next save.
- **In-game clothing inspector.** FiveM exports no longer include the optional `/clothinspector`
  script. Re-exporting a pack deletes the old `inspector/` folder.

### Fixed

- The 3D pop-out window no longer gets its own taskbar button.
- The main window can be closed again (with the unsaved-changes prompt), and closing it also closes
  the 3D pop-out.
- Edits made while a slow action ran (importing, optimizing, converting, file pickers, Auto Re-index)
  are no longer lost when that action finishes.
- Exporting no longer marks the project as unsaved when the export settings did not change.
- The JOAAT tool hashes names as UTF-8, like the game and the exporter, so names with non-ASCII
  characters get the right hash.
- Tattoo names can no longer break the overlay XML.
- The 3D viewport reloads the base ped after game files are extracted, and switching textures keeps
  a live texture preview.
- Game setup keeps the GTA V folder you chose or typed.

### Security

- **Updates are verified.** Releases now publish `SHA256SUMS.txt`, and the updater only installs an
  installer that is listed there with a matching SHA-256 hash and comes from this project's GitHub
  releases. Releases before 0.2.0 do not have that file, so the updater can't install them.
- The Git panel refuses remote URLs, branch names and commits that look like command-line options.

## [0.1.0]

- First release.

[Unreleased]: https://github.com/Project-Irisyle/WardrobeV/compare/v0.2.6...HEAD
[0.2.6]: https://github.com/Project-Irisyle/WardrobeV/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/Project-Irisyle/WardrobeV/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/Project-Irisyle/WardrobeV/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/Project-Irisyle/WardrobeV/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/Project-Irisyle/WardrobeV/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Project-Irisyle/WardrobeV/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Project-Irisyle/WardrobeV/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Project-Irisyle/WardrobeV/releases/tag/v0.1.0
