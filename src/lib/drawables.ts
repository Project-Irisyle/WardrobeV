import { ClothItem, ClothTexture, ComponentSlot, PedGender } from '../types/cloth';
import { FixContext, updateItem } from './fixes';
import { tauriInvoke } from './tauri';

const inGroup = (i: ClothItem, gender: PedGender, slot: ComponentSlot) => i.gender === gender && i.slot === slot;

/** The slot number after the last drawable of this ped and component. */
export function nextIndexAtEnd(items: ClothItem[], gender: PedGender, slot: ComponentSlot): number {
  const used = items.filter((i) => inGroup(i, gender, slot)).map((i) => i.drawable_index);
  return used.length === 0 ? 0 : Math.max(...used) + 1;
}

/**
 * Add dummy drawables (invisible placeholders that hold a slot number) at the end of a
 * component. Returns their ids.
 */
export async function addDummyDrawables(ctx: FixContext, gender: PedGender, slot: ComponentSlot, count = 1): Promise<string[]> {
  if (slot === 'unknown' || count < 1) return [];
  const start = nextIndexAtEnd(ctx.getItems(), gender, slot);
  const created = await tauriInvoke<ClothItem[]>('create_dummy_drawables', {
    gender,
    slot,
    indices: Array.from({ length: count }, (_, k) => start + k),
    projectDir: ctx.projectDir ?? null,
  });
  await ctx.commit((items) => {
    // Numbered again against the latest list, in case drawables were added meanwhile.
    let next = nextIndexAtEnd(items, gender, slot);
    return [...items, ...created.map((c) => ({ ...c, drawable_index: next++ }))];
  });
  const first = String(start).padStart(3, '0');
  ctx.log(count === 1 ? `Added a dummy slot at #${first}` : `Added ${count} dummy slots from #${first}`, 'success');
  return created.map((c) => c.id);
}

/**
 * Copy a drawable to a new slot at the end of its component: same model and textures, its
 * own slot number. Returns the copy's id.
 */
export async function duplicateDrawable(ctx: FixContext, itemId: string): Promise<string | null> {
  const src = ctx.getItems().find((i) => i.id === itemId);
  if (!src || src.slot === 'unknown') return null;
  const id = `${src.id}#copy-${Date.now().toString(36)}`;
  let index = 0;
  await ctx.commit((items) => {
    const latest = items.find((i) => i.id === itemId);
    if (!latest) return items;
    index = nextIndexAtEnd(items, latest.gender, latest.slot);
    const copy: ClothItem = {
      ...structuredClone(latest),
      id,
      label: latest.label ? `${latest.label} (copy)` : '',
      drawable_index: index,
      findings: latest.findings.filter((f) => f.code !== 'slot_collision'),
    };
    return [...items, copy];
  });
  ctx.log(`Duplicated ${src.label || src.drawable_file.filename} to #${String(index).padStart(3, '0')}`, 'success');
  return id;
}

/**
 * Put drawables of one ped and component in a new order. They swap slot numbers among
 * themselves (the set of numbers stays the same), and the export follows that order.
 */
export async function reorderDrawables(ctx: FixContext, orderedIds: string[]) {
  await ctx.commit((items) => {
    const group = items.filter((i) => orderedIds.includes(i.id));
    const numbers = group.map((i) => i.drawable_index).sort((a, b) => a - b);
    const ids = orderedIds.filter((id) => group.some((i) => i.id === id));
    const next = new Map(ids.map((id, k) => [id, numbers[k]]));
    return items.map((i) => (next.has(i.id) ? { ...i, drawable_index: next.get(i.id)! } : i));
  });
}

/** Add dummy textures (placeholders that hold a letter) after a drawable's textures. */
export async function addDummyTextures(ctx: FixContext, itemId: string, count = 1) {
  const created = await tauriInvoke<ClothTexture[]>('create_dummy_textures', { count, projectDir: ctx.projectDir ?? null });
  await ctx.commit((items) => updateItem(items, itemId, (i) => ({ ...i, textures: [...i.textures, ...created] })));
  ctx.log(count === 1 ? 'Added a dummy texture' : `Added ${count} dummy textures`, 'success');
}
