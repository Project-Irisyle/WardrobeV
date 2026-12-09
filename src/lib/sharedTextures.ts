import { ClothItem, ClothTexture } from '../types/cloth';
import { FixContext, updateItem } from './fixes';

/**
 * Linked texture copies. Textures with the same `shared_id` on different drawables are one
 * texture in the editor: replacing, optimising, converting, baking, renaming or linking a
 * source on one copy changes all of them. Each drawable still exports its own file.
 */

/** Textures copied with "Copy Texture" / "Copy All Textures". */
export interface TextureClipboard {
  itemId: string;
  paths: string[];
}

/** What a texture's linked copies share (everything except its letter and file name). */
const sharedPart = (t: ClothTexture) => [
  t.file.path,
  t.file.size_bytes,
  t.file.is_oversized,
  t.source_path ?? null,
  t.label ?? null,
  t.live_source ?? null,
  t.live_baked_stamp ?? null,
  Boolean(t.reserved),
];
const sameShared = (a: ClothTexture, b: ClothTexture) => sharedPart(a).every((v, k) => v === sharedPart(b)[k]);

/**
 * After a change from `prev` to `next`, copy each changed linked texture onto its other
 * copies, with the findings about its file.
 */
export function syncSharedTextures(prev: ClothItem[], next: ClothItem[]): ClothItem[] {
  const before = new Map<string, ClothTexture>();
  for (const i of prev) for (const t of i.textures) if (t.shared_id) before.set(`${i.id}\n${t.shared_id}`, t);
  const changed = new Map<string, { item: ClothItem; tex: ClothTexture }>();
  for (const i of next) {
    for (const t of i.textures) {
      if (!t.shared_id || changed.has(t.shared_id)) continue;
      const old = before.get(`${i.id}\n${t.shared_id}`);
      if (old && !sameShared(old, t)) changed.set(t.shared_id, { item: i, tex: t });
    }
  }
  if (changed.size === 0) return next;
  return next.map((i) => {
    const oldPaths = new Set<string>();
    const newPaths = new Map<string, ClothItem>();
    let touched = false;
    const textures = i.textures.map((t) => {
      const c = t.shared_id ? changed.get(t.shared_id) : undefined;
      if (!c || c.item.id === i.id || sameShared(t, c.tex)) return t;
      touched = true;
      if (t.file.path !== c.tex.file.path) {
        oldPaths.add(t.file.path);
        newPaths.set(c.tex.file.path, c.item);
      }
      return {
        ...t,
        file: { ...t.file, path: c.tex.file.path, size_bytes: c.tex.file.size_bytes, is_oversized: c.tex.file.is_oversized },
        source_path: c.tex.source_path,
        label: c.tex.label,
        live_source: c.tex.live_source,
        live_baked_stamp: c.tex.live_baked_stamp,
        reserved: c.tex.reserved,
      };
    });
    if (!touched) return i;
    const findings = i.findings.filter((f) => !f.target || !oldPaths.has(f.target));
    for (const [path, from] of newPaths) {
      findings.push(...from.findings.filter((f) => f.target === path && !findings.some((g) => g.code === f.code && g.target === path)));
    }
    return { ...i, textures, findings };
  });
}

/** How many textures in the project share each id. */
export function sharedCounts(items: ClothItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const i of items) for (const t of i.textures) if (t.shared_id) counts.set(t.shared_id, (counts.get(t.shared_id) ?? 0) + 1);
  return counts;
}

const newSharedId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `shared-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/**
 * Paste copied textures onto a drawable as linked copies (the copied textures become linked
 * too). Textures the drawable already has are skipped. Returns how many were added.
 */
export async function pasteTexturesAsReference(ctx: FixContext, clip: TextureClipboard, targetId: string): Promise<number> {
  let added = 0;
  let problem: string | null = null;
  await ctx.commit((items) => {
    const src = items.find((i) => i.id === clip.itemId);
    const target = items.find((i) => i.id === targetId);
    if (!src) {
      problem = 'The drawable the textures were copied from is no longer in the project.';
      return items;
    }
    if (!target) return items;
    const picks = clip.paths
      .map((p) => src.textures.find((t) => t.file.path === p))
      .filter((t): t is ClothTexture => Boolean(t));
    if (picks.length === 0) {
      problem = 'The copied textures are no longer on their drawable.';
      return items;
    }
    const ids = new Map(picks.map((t) => [t.file.path, t.shared_id ?? newSharedId()]));
    const fresh = picks.filter(
      (t) => !target.textures.some((x) => x.file.path === t.file.path || (x.shared_id != null && x.shared_id === ids.get(t.file.path)))
    );
    added = fresh.length;
    if (added === 0) {
      problem = picks.length === 1 ? 'This drawable already has that texture.' : 'This drawable already has those textures.';
      return items;
    }
    const link = (t: ClothTexture) => (ids.has(t.file.path) && !t.shared_id ? { ...t, shared_id: ids.get(t.file.path)! } : t);
    const paths = new Set(fresh.map((t) => t.file.path));
    return items.map((i) => {
      if (i.id === src.id) return { ...i, textures: i.textures.map(link) };
      if (i.id !== target.id) return i;
      return {
        ...i,
        textures: [...i.textures, ...fresh.map((t) => ({ ...t, shared_id: ids.get(t.file.path)! }))],
        findings: [...i.findings, ...src.findings.filter((f) => f.target && paths.has(f.target) && f.code !== 'missing_file')],
      };
    });
  });
  if (problem) throw new Error(problem);
  ctx.log(`Pasted ${added} linked texture${added === 1 ? '' : 's'}`, 'success');
  return added;
}

/** Make one copy independent again (a group left with a single texture is unlinked too). */
export async function unlinkSharedTexture(ctx: FixContext, itemId: string, texturePath: string) {
  await ctx.commit((items) => {
    const id = items.find((i) => i.id === itemId)?.textures.find((t) => t.file.path === texturePath)?.shared_id;
    if (!id) return items;
    const next = updateItem(items, itemId, (i) => ({
      ...i,
      textures: i.textures.map((t) => (t.file.path === texturePath ? { ...t, shared_id: null } : t)),
    }));
    if ((sharedCounts(next).get(id) ?? 0) > 1) return next;
    return next.map((i) =>
      i.textures.some((t) => t.shared_id === id) ? { ...i, textures: i.textures.map((t) => (t.shared_id === id ? { ...t, shared_id: null } : t)) } : i
    );
  });
}
