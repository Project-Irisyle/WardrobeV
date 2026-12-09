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

/** Add dummy textures (placeholders that hold a letter) after a drawable's textures. */
export async function addDummyTextures(ctx: FixContext, itemId: string, count = 1) {
  const created = await tauriInvoke<ClothTexture[]>('create_dummy_textures', { count, projectDir: ctx.projectDir ?? null });
  await ctx.commit((items) => updateItem(items, itemId, (i) => ({ ...i, textures: [...i.textures, ...created] })));
  ctx.log(count === 1 ? 'Added a dummy texture' : `Added ${count} dummy textures`, 'success');
}
