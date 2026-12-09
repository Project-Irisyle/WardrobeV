import { ClothFile, ClothItem, Finding, GeneratedTexture, PedGender } from '../types/cloth';
import { tauriInvoke } from './tauri';

const MAX_TEXTURES = 26;
const BUDGET = 16 * 1024 * 1024;
export const OPTIMISE_MAX_DIM = 2048;

/** A new item list, or a function from the latest list to the new one. */
export type ItemsUpdate = ClothItem[] | ((latest: ClothItem[]) => ClothItem[]);

export interface FixContext {
  /** The item list as it was rendered (for labels such as "Move to #003"). */
  items: ClothItem[];
  /** The item list right now, including edits made while an action was running. */
  getItems: () => ClothItem[];
  /**
   * Replace the item list; the backend re-derives names and statuses. Pass a function so
   * the change applies to the latest list: slow actions (optimise, file pickers) must not
   * overwrite edits made while they ran.
   */
  commit: (update: ItemsUpdate) => Promise<void>;
  log: (message: string, level?: 'info' | 'warn' | 'error' | 'success') => void;
  /** Maximum texture dimension used by Optimise / Fix All (defaults to 2048). */
  maxDim?: number;
  /** Default GTA V pixel format for Optimise / uploads (defaults to "bc7"). */
  textureFormat?: string;
  /** Active project root directory (writes optimised copies into `<projectDir>/Cache/drawables`). */
  projectDir?: string | null;
  /** Called while images are converted to .ytd files, and with null when they are done. */
  onImportProgress?: (progress: ImportProgress | null) => void;
}

/** Image conversion progress: `done` of `total` images finished, `name` is in progress. */
export interface ImportProgress {
  done: number;
  total: number;
  name: string;
}

export interface FixAction {
  label: string;
  run: () => Promise<void>;
  danger?: boolean;
}

export const updateItem = (items: ClothItem[], id: string, fn: (i: ClothItem) => ClothItem) =>
  items.map((i) => (i.id === id ? fn(i) : i));

/** Smallest number not used by another item of the same gender and slot. */
export function nextFreeIndex(items: ClothItem[], item: ClothItem): number {
  const used = new Set(
    items.filter((i) => i.id !== item.id && i.gender === item.gender && i.slot === item.slot).map((i) => i.drawable_index)
  );
  let n = 0;
  while (used.has(n)) n++;
  return n;
}

/** Point a texture at a generated copy, remembering the original. */
export function withReplacedTexture(item: ClothItem, oldPath: string, gen: GeneratedTexture): ClothItem {
  return {
    ...item,
    textures: item.textures.map((t) =>
      t.file.path === oldPath
        ? {
            ...t,
            source_path: t.source_path ?? oldPath,
            file: { ...t.file, path: gen.path, size_bytes: gen.size_bytes, is_oversized: gen.size_bytes > BUDGET },
          }
        : t
    ),
    findings: item.findings.filter((f) => f.target !== oldPath),
  };
}

/** Optimise one texture file; returns an update to commit (applies to the latest list). */
export async function optimiseTexture(ctx: FixContext, itemId: string, path: string) {
  const gen = await tauriInvoke<GeneratedTexture>('optimise_texture', {
    path,
    maxDim: ctx.maxDim ?? OPTIMISE_MAX_DIM,
    format: ctx.textureFormat ?? 'bc7',
    projectDir: ctx.projectDir ?? null,
  });
  const t = gen.textures[0];
  ctx.log(`Optimised ${path.split(/[\\/]/).pop()}${t ? `: ${t.width}x${t.height} ${t.format}, ${t.mip_levels} mips` : ''}`, 'success');
  return (items: ClothItem[]) => updateItem(items, itemId, (i) => withReplacedTexture(i, path, gen));
}

export async function convertTextureFormat(ctx: FixContext, itemId: string, path: string, format: string) {
  const gen = await tauriInvoke<GeneratedTexture>('convert_texture_format', {
    path,
    format,
    projectDir: ctx.projectDir ?? null,
  });
  const t = gen.textures[0];
  ctx.log(`Converted ${path.split(/[\\/]/).pop()} to ${t ? t.format : format.toUpperCase()}`, 'success');
  return (items: ClothItem[]) => updateItem(items, itemId, (i) => withReplacedTexture(i, path, gen));
}

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Images that can be imported as textures (converted to a .ytd first). */
export const IMAGE_FILE = /\.(png|jpe?g|dds|tga|bmp)$/i;
/** A .ytd or an importable image. */
export const isTextureFile = (path: string) => /\.ytd$/i.test(path) || IMAGE_FILE.test(path);
/** Photoshop / Paint.NET files. */
export const LAYERED_FILE = /\.(psd|psb|pdn)$/i;
/** Files that can be linked as a texture's source or previewed on the 3D ped. */
export const isSourceFile = (path: string) => LAYERED_FILE.test(path) || IMAGE_FILE.test(path);

/** A .ytd ready to use, and the image it was made from (linked as the texture's source). */
export interface ImportedTexture {
  path: string;
  source: string | null;
  /** Change stamp of `source` just before it was read. */
  stamp: number | null;
}

/** Source-link fields for a texture made from `imported`. */
const sourceLink = (imported: ImportedTexture) => ({ live_source: imported.source, live_baked_stamp: imported.stamp });

/**
 * Turn picked or dropped files into .ytd paths: a .ytd is used as it is, and an image is
 * converted into a new .ytd in the project's Cache (max size and format from the settings).
 */
export async function importTextureFiles(ctx: FixContext, paths: string[]): Promise<ImportedTexture[]> {
  const out: ImportedTexture[] = [];
  const total = paths.filter((p) => IMAGE_FILE.test(p)).length;
  let done = 0;
  try {
    for (const p of paths) {
      if (/\.ytd$/i.test(p)) {
        out.push({ path: p, source: null, stamp: null });
        continue;
      }
      if (!IMAGE_FILE.test(p)) {
        ctx.log(`Skipped ${fileName(p)}: use a .ytd, .png, .jpg, .dds, .tga or .bmp file.`, 'warn');
        continue;
      }
      ctx.onImportProgress?.({ done, total, name: fileName(p) });
      out.push(...(await importImage(ctx, p)));
      done++;
    }
  } finally {
    if (total > 0) ctx.onImportProgress?.(null);
  }
  return out;
}

/** Convert one image; returns the new .ytd, or nothing when it failed (logged). */
async function importImage(ctx: FixContext, p: string): Promise<ImportedTexture[]> {
  try {
    const stamp = await tauriInvoke<number>('source_file_stamp', { path: p }).catch(() => null);
    const gen = await tauriInvoke<GeneratedTexture>('import_image_texture', {
      path: p,
      maxDim: ctx.maxDim ?? OPTIMISE_MAX_DIM,
      format: ctx.textureFormat ?? 'bc7',
      projectDir: ctx.projectDir ?? null,
    });
    const t = gen.textures[0];
    ctx.log(`Imported ${fileName(p)}${t ? `: ${t.width}x${t.height} ${t.format}, ${t.mip_levels} mips` : ''}`, 'success');
    return [{ path: gen.path, source: p, stamp }];
  } catch (err) {
    ctx.log(`Could not import ${fileName(p)}: ${String(err)}`, 'error');
    return [];
  }
}

/**
 * Add textures (picked by the user when `picked` is not given) as the next variants.
 * Images are converted to .ytd files first.
 */
export async function addTexturesTo(ctx: FixContext, itemId: string, picked?: string[]) {
  const chosen = picked ?? (await tauriInvoke<string[]>('pick_files', { kind: 'ytd' }));
  if (chosen.length === 0) return;
  const imported = await importTextureFiles(ctx, chosen);
  if (imported.length === 0) return;
  const current = ctx.getItems().find((i) => i.id === itemId);
  if (!current) return;
  // The backend appends and checks the new files; merge only the texture side back in.
  const paths = imported.map((t) => t.path);
  const [withNew] = await tauriInvoke<ClothItem[]>('attach_textures', { items: [current], itemId, paths });
  const added = withNew.textures
    .filter((t) => !current.textures.some((c) => c.file.path === t.file.path))
    .map((t) => {
      const from = imported.find((m) => m.path === t.file.path);
      return from?.source ? { ...t, ...sourceLink(from) } : t;
    });
  const newFindings = withNew.findings.filter((f) => added.some((t) => t.file.path === f.target));
  await ctx.commit((items) =>
    updateItem(items, itemId, (i) => ({
      ...i,
      textures: [...i.textures, ...added.filter((t) => !i.textures.some((c) => c.file.path === t.file.path))],
      findings: [...i.findings, ...newFindings],
    }))
  );
  ctx.log(`Added ${added.length} texture(s)`, 'success');
}

/**
 * Swap the file behind one texture variant for another .ytd or image (picked by the user
 * when `newPath` is not given; images are converted first). The variant keeps its letter,
 * name and place in the list. Its optimised copy and source file belong to the old file, so
 * both are dropped; an image becomes the new source file.
 */
export async function replaceTexture(ctx: FixContext, itemId: string, oldPath: string, newPath?: string) {
  const chosen = newPath ?? (await tauriInvoke<string[]>('pick_files', { kind: 'replace' }))[0];
  if (!chosen || chosen === oldPath) return;
  if (!isTextureFile(chosen)) throw new Error(`${fileName(chosen)} is not a .ytd or an image (.png, .jpg, .dds, .tga, .bmp).`);
  const before = ctx.getItems().find((i) => i.id === itemId);
  if (!before?.textures.some((t) => t.file.path === oldPath)) return;
  const twin = before.textures.find((t) => t.file.path === chosen);
  if (twin) throw new Error(`${fileName(chosen)} is already texture ${twin.texture_letter.toUpperCase()} of this drawable.`);
  const [imported] = await importTextureFiles(ctx, [chosen]);
  if (!imported) return;
  const picked = imported.path;
  // Read the item again: converting an image takes a while.
  const item = ctx.getItems().find((i) => i.id === itemId);
  if (!item?.textures.some((t) => t.file.path === oldPath)) return;
  const info = await tauriInvoke<ClothFile>('inspect_asset_file', { path: picked });
  const swap = (i: ClothItem): ClothItem => ({
    ...i,
    textures: i.textures.map((t) =>
      t.file.path === oldPath
        ? {
            ...t,
            file: { ...t.file, path: picked, size_bytes: info.size_bytes, is_oversized: info.is_oversized },
            source_path: null,
            ...sourceLink(imported),
          }
        : t
    ),
    findings: i.findings.filter((f) => f.target !== oldPath),
  });
  // Check the new file's mipmaps / resolution (best effort) on this item alone.
  let checked: Finding[] | null = null;
  try {
    const [annotated] = await tauriInvoke<ClothItem[]>('annotate_items', { items: [swap(item)] });
    checked = annotated.findings.filter((f) => f.target === picked);
  } catch {
    // Bridge unavailable: the next texture check will catch up.
  }
  let letter = '';
  await ctx.commit((items) =>
    updateItem(items, itemId, (i) => {
      // The texture may have been removed or replaced while the file was checked.
      const tex = i.textures.find((t) => t.file.path === oldPath);
      if (!tex || i.textures.some((t) => t.file.path === picked)) return i;
      letter = tex.texture_letter.toUpperCase();
      const r = swap(i);
      return checked ? { ...r, findings: [...r.findings.filter((f) => f.target !== picked), ...checked] } : r;
    })
  );
  if (letter) ctx.log(`Replaced texture ${letter} with ${fileName(picked)}`, 'success');
}

/**
 * Link a source file (.psd / .pdn / image, picked by the user when `picked` is not given) to a
 * texture. It is baked into the texture on request, when it is saved (per the settings) and
 * before export.
 */
export async function linkSourceFile(ctx: FixContext, itemId: string, texturePath: string, picked?: string) {
  const source = picked ?? (await tauriInvoke<string[]>('pick_files', { kind: 'source' }))[0];
  if (!source) return;
  if (!isSourceFile(source)) throw new Error(`${fileName(source)} is not a .psd, .pdn or image file.`);
  let letter = '';
  await ctx.commit((items) =>
    updateItem(items, itemId, (i) => ({
      ...i,
      textures: i.textures.map((t) => {
        if (t.file.path !== texturePath) return t;
        letter = t.texture_letter.toUpperCase();
        return { ...t, live_source: source, live_baked_stamp: null };
      }),
    }))
  );
  if (letter) ctx.log(`Linked ${fileName(source)} to texture ${letter}. Bake it from the Source menu; it is also baked before export.`, 'success');
}

export async function unlinkSourceFile(ctx: FixContext, itemId: string, texturePath: string) {
  await ctx.commit((items) =>
    updateItem(items, itemId, (i) => ({
      ...i,
      textures: i.textures.map((t) => (t.file.path === texturePath ? { ...t, live_source: null, live_baked_stamp: null } : t)),
    }))
  );
}

/** Bake a texture's source file into a new .ytd; returns an update to commit. */
export async function bakeSourceFile(ctx: FixContext, itemId: string, texturePath: string) {
  const tex = ctx.getItems().find((i) => i.id === itemId)?.textures.find((t) => t.file.path === texturePath);
  if (!tex?.live_source) throw new Error('This texture has no linked source file.');
  const [gen, stamp] = await tauriInvoke<[GeneratedTexture, number]>('bake_source_file', {
    source: tex.live_source,
    originalPath: tex.source_path ?? tex.file.path,
    maxDim: ctx.maxDim ?? OPTIMISE_MAX_DIM,
    format: ctx.textureFormat ?? 'bc7',
    projectDir: ctx.projectDir ?? null,
  });
  ctx.log(`Baked ${fileName(tex.live_source)} into texture ${tex.texture_letter.toUpperCase()} (${fileName(gen.path)})`, 'success');
  return (items: ClothItem[]) =>
    updateItem(items, itemId, (i) => {
      const next = withReplacedTexture(i, texturePath, gen);
      return { ...next, textures: next.textures.map((t) => (t.file.path === gen.path ? { ...t, live_baked_stamp: stamp } : t)) };
    });
}

/** A texture whose linked source file has been saved since it was last baked. */
export interface StaleSource {
  itemId: string;
  texturePath: string;
  source: string;
  stamp: number;
}

/** Textures whose source file changed since their last bake (missing files are skipped). */
export async function findStaleSources(items: ClothItem[]): Promise<StaleSource[]> {
  const linked = items.flatMap((i) => i.textures.filter((t) => t.live_source).map((t) => ({ itemId: i.id, tex: t })));
  if (linked.length === 0) return [];
  const stamps = await tauriInvoke<(number | null)[]>('source_file_stamps', { paths: linked.map((l) => l.tex.live_source) });
  return linked.flatMap(({ itemId, tex }, k) => {
    const stamp = stamps[k];
    return stamp == null || stamp === tex.live_baked_stamp
      ? []
      : [{ itemId, texturePath: tex.file.path, source: tex.live_source!, stamp }];
  });
}

/** Bake each texture in `stale`, one after another. Returns how many were baked. */
export async function bakeSources(ctx: FixContext, stale: StaleSource[]): Promise<number> {
  let baked = 0;
  for (const s of stale) {
    // The texture may have been baked, replaced or unlinked meanwhile.
    const tex = ctx.getItems().find((i) => i.id === s.itemId)?.textures.find((t) => t.file.path === s.texturePath);
    if (tex?.live_source !== s.source) continue;
    try {
      await ctx.commit(await bakeSourceFile(ctx, s.itemId, s.texturePath));
      baked++;
    } catch (err) {
      ctx.log(`Could not bake ${fileName(s.source)}: ${String(err)}`, 'error');
    }
  }
  return baked;
}

/**
 * Show a .psd / .pdn / image on a drawable in the 3D viewport (picked by the user when `picked`
 * is undefined; null stops the preview). It is not linked to any texture and never exported.
 */
export async function setPreviewSource(ctx: FixContext, itemId: string, picked?: string | null) {
  const source = picked === undefined ? (await tauriInvoke<string[]>('pick_files', { kind: 'source' }))[0] : picked;
  if (source === undefined) return;
  if (source && !isSourceFile(source)) throw new Error(`${fileName(source)} is not a .psd, .pdn or image file.`);
  await ctx.commit((items) => updateItem(items, itemId, (i) => ({ ...i, preview_source: source })));
  if (source) ctx.log(`Previewing ${fileName(source)} on the 3D ped. It updates each time you save it.`, 'success');
}

/** Use the original file again for a texture that points at an optimised or converted copy. */
export async function revertTexture(ctx: FixContext, itemId: string, generatedPath: string) {
  const item = ctx.getItems().find((i) => i.id === itemId);
  const tex = item?.textures.find((t) => t.file.path === generatedPath);
  if (!item || !tex?.source_path) return;
  const origPath = tex.source_path;
  let fileMeta: Partial<ClothFile> = { path: origPath };
  try {
    const info = await tauriInvoke<ClothFile>('inspect_asset_file', { path: origPath });
    fileMeta = { path: origPath, size_bytes: info.size_bytes, is_oversized: info.is_oversized };
  } catch {
    // Missing original: keep the path so the missing-file check flags it.
  }
  const revert = (i: ClothItem): ClothItem => ({
    ...i,
    textures: i.textures.map((t) =>
      t.file.path === generatedPath ? { ...t, file: { ...t.file, ...fileMeta }, source_path: null, live_baked_stamp: null } : t
    ),
    // Findings about the generated copy no longer apply.
    findings: i.findings.filter((f) => f.target !== generatedPath),
  });
  // Re-check the original's mipmaps / resolution (best effort) on this item alone.
  let checked: Finding[] | null = null;
  try {
    const [annotated] = await tauriInvoke<ClothItem[]>('annotate_items', { items: [revert(item)] });
    checked = annotated.findings.filter((f) => f.target === origPath);
  } catch {
    // Bridge unavailable: the next texture check will catch up.
  }
  await ctx.commit((items) =>
    updateItem(items, itemId, (i) => {
      const r = revert(i);
      return checked ? { ...r, findings: [...r.findings.filter((f) => f.target !== origPath), ...checked] } : r;
    })
  );
  ctx.log(`Reverted to the original ${origPath.split(/[\\/]/).pop()}`, 'success');
}

/** The one-click actions that resolve a finding (empty when it needs manual work). */
export function fixesFor(item: ClothItem, finding: Finding, ctx: FixContext): FixAction[] {
  const setGender = (gender: PedGender): FixAction => ({
    label: gender === 'male' ? 'Male' : 'Female',
    run: () =>
      ctx.commit((items) =>
        updateItem(items, item.id, (i) => ({
          ...i,
          gender,
          findings: i.findings.filter((f) => f.code !== 'gender_guessed'),
        }))
      ),
  });
  const removeItem: FixAction = {
    label: 'Remove item',
    danger: true,
    run: () => ctx.commit((items) => items.filter((i) => i.id !== item.id)),
  };
  const removeTexture = (path: string): FixAction => ({
    label: 'Remove texture',
    danger: true,
    run: () =>
      ctx.commit((items) =>
        updateItem(items, item.id, (i) => ({
          ...i,
          textures: i.textures.filter((t) => t.file.path !== path),
          findings: i.findings.filter((f) => f.target !== path),
        }))
      ),
  });
  const optimise = (path: string): FixAction => ({
    label: 'Optimise',
    run: async () => ctx.commit(await optimiseTexture(ctx, item.id, path)),
  });

  switch (finding.code) {
    case 'slot_collision':
      return [
        {
          label: `Move to #${String(nextFreeIndex(ctx.items, item)).padStart(3, '0')}`,
          run: () =>
            ctx.commit((items) =>
              updateItem(items, item.id, (i) => ({ ...i, drawable_index: nextFreeIndex(items, i) }))
            ),
        },
      ];
    case 'no_textures':
      return [{ label: 'Add textures...', run: () => addTexturesTo(ctx, item.id) }, removeItem];
    case 'too_many_textures':
      return [
        {
          label: `Keep first ${MAX_TEXTURES}`,
          run: () =>
            ctx.commit((items) => updateItem(items, item.id, (i) => ({ ...i, textures: i.textures.slice(0, MAX_TEXTURES) }))),
        },
      ];
    case 'gender_guessed':
      return [setGender('male'), setGender('female')];
    case 'oversized_texture':
    case 'texture_too_large':
    case 'texture_no_mipmaps':
      return finding.target ? [optimise(finding.target)] : [];
    case 'texture_unreadable':
      return finding.target ? [removeTexture(finding.target)] : [];
    case 'missing_file': {
      const target = finding.target;
      const isTex = target ? item.textures.some((t) => t.file.path === target) : false;
      const isFp = target ? item.first_person_path === target : false;
      const relink: FixAction = {
        label: 'Locate file...',
        run: async () => {
          const [chosen] = await tauriInvoke<string[]>('pick_files', { kind: isTex ? 'replace' : 'ydd' });
          if (!chosen) return;
          // A texture can be relinked to an image, which is converted to a .ytd first.
          const [imported] = isTex ? await importTextureFiles(ctx, [chosen]) : [{ path: chosen, source: null, stamp: null }];
          if (!imported) return;
          const picked = imported.path;
          const info = await tauriInvoke<ClothFile>('inspect_asset_file', { path: picked });
          const clear = (i: ClothItem) => i.findings.filter((f) => !(f.code === 'missing_file' && f.target === target));
          await ctx.commit((items) =>
            updateItem(items, item.id, (i) => {
              if (isTex && target) {
                return {
                  ...i,
                  textures: i.textures.map((t) =>
                    t.file.path === target
                      ? {
                          ...t,
                          file: { ...t.file, path: picked, size_bytes: info.size_bytes, is_oversized: info.is_oversized },
                          ...(imported.source ? sourceLink(imported) : {}),
                        }
                      : t
                  ),
                  findings: clear(i),
                };
              }
              if (isFp) return { ...i, first_person_path: picked, findings: clear(i) };
              return {
                ...i,
                drawable_file: { ...i.drawable_file, path: picked, size_bytes: info.size_bytes, is_oversized: info.is_oversized },
                findings: clear(i),
              };
            })
          );
          ctx.log(`Relinked missing file to ${picked}`, 'success');
        },
      };
      return [relink, removeItem];
    }
    default:
      // unrecognised_name: choose a component in the editor. oversized_drawable: needs a 3D tool.
      return [];
  }
}

/**
 * Apply every fix that needs no decision: renumber collisions, trim extra textures,
 * optimise oversized / mipmap-less textures. Returns the count and the resulting items.
 * Each step applies to the latest list, so edits made meanwhile are kept.
 */
export async function fixAll(ctx: FixContext): Promise<{ count: number; items: ClothItem[] }> {
  let count = 0;

  await ctx.commit((latest) => {
    let items = latest;
    // Renumber colliding items to the next free number, one at a time so each sees the last.
    for (const item of items.filter((i) => i.findings.some((f) => f.code === 'slot_collision'))) {
      const current = items.find((i) => i.id === item.id)!;
      const stillColliding = items.some(
        (o) => o.id !== current.id && o.gender === current.gender && o.slot === current.slot && o.drawable_index === current.drawable_index
      );
      if (!stillColliding) continue;
      const idx = nextFreeIndex(items, current);
      items = updateItem(items, current.id, (i) => ({ ...i, drawable_index: idx }));
      count++;
    }
    return items.map((i) => {
      if (i.textures.length > MAX_TEXTURES) {
        count++;
        return { ...i, textures: i.textures.slice(0, MAX_TEXTURES) };
      }
      return i;
    });
  });

  const textureFixes = ctx.getItems().flatMap((i) =>
    i.findings
      .filter((f) => f.target && ['oversized_texture', 'texture_too_large', 'texture_no_mipmaps'].includes(f.code))
      .map((f) => ({ id: i.id, path: f.target! }))
  );
  const done = new Set<string>();
  for (const { id, path } of textureFixes) {
    if (done.has(path)) continue;
    done.add(path);
    // Skip textures the user removed or replaced while earlier ones were optimising.
    if (!ctx.getItems().some((i) => i.id === id && i.textures.some((t) => t.file.path === path))) continue;
    try {
      await ctx.commit(await optimiseTexture(ctx, id, path));
      count++;
    } catch (err) {
      ctx.log(`Could not optimise ${path}: ${String(err)}`, 'error');
    }
  }

  return { count, items: ctx.getItems() };
}
