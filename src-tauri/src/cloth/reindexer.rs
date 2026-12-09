use super::types::*;
use std::collections::HashMap;

pub struct ClothReindexer;

impl ClothReindexer {
    /// Give every (gender, slot) group consecutive numbers starting at `base_index`,
    /// keeping the current order. Items with an unrecognised slot are left alone.
    pub fn auto_reindex_sequential(items: Vec<ClothItem>, base_index: u32) -> Vec<ClothItem> {
        let mut grouped: HashMap<(PedGender, ComponentSlot), Vec<ClothItem>> = HashMap::new();
        let mut untouched = Vec::new();

        for item in items {
            if item.slot == ComponentSlot::Unknown {
                untouched.push(item);
            } else {
                grouped.entry((item.gender, item.slot)).or_default().push(item);
            }
        }

        let mut out: Vec<ClothItem> = Vec::new();
        for (_, mut group) in grouped {
            group.sort_by(|a, b| {
                a.drawable_index
                    .cmp(&b.drawable_index)
                    .then_with(|| a.drawable_file.path.cmp(&b.drawable_file.path))
            });
            for (i, mut item) in group.into_iter().enumerate() {
                item.drawable_index = base_index + i as u32;
                item.rebuild_names();
                out.push(item);
            }
        }
        out.extend(untouched);

        refresh_status(&mut out);
        sort_items(&mut out);
        out
    }

    /// Re-derive names and statuses after the user changed indices or removed items.
    pub fn refresh(mut items: Vec<ClothItem>) -> Vec<ClothItem> {
        for item in items.iter_mut() {
            item.rebuild_names();
        }
        refresh_status(&mut items);
        items
    }
}

pub fn sort_items(items: &mut [ClothItem]) {
    items.sort_by(|a, b| {
        a.gender
            .dlc_prefix()
            .cmp(b.gender.dlc_prefix())
            .then_with(|| a.slot.is_prop().cmp(&b.slot.is_prop()))
            .then_with(|| a.slot.component_id().cmp(&b.slot.component_id()))
            .then_with(|| a.drawable_index.cmp(&b.drawable_index))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(path: &str, gender: PedGender, slot: ComponentSlot, index: u32, variation: &str) -> ClothItem {
        test_item(path, gender, slot, index, variation, &["a"])
    }

    #[test]
    fn resolves_collisions_and_keeps_ids() {
        let items = vec![
            item("a/jbib_000_u.ydd", PedGender::Male, ComponentSlot::Tops, 0, "u"),
            item("b/jbib_000_u.ydd", PedGender::Male, ComponentSlot::Tops, 0, "u"),
        ];
        let mut items = items;
        refresh_status(&mut items);
        assert!(items.iter().all(|i| i.status == HealthStatus::Conflict));

        let out = ClothReindexer::auto_reindex_sequential(items, 0);
        let mut idx: Vec<u32> = out.iter().map(|i| i.drawable_index).collect();
        idx.sort();
        assert_eq!(idx, vec![0, 1]);
        assert!(out.iter().all(|i| i.status == HealthStatus::Ready));
        assert!(out.iter().any(|i| i.id == "a/jbib_000_u.ydd"));
        assert!(out.iter().any(|i| i.drawable_file.filename == "jbib_001_u.ydd"));
    }

    #[test]
    fn props_have_no_variation_suffix() {
        let out = ClothReindexer::auto_reindex_sequential(
            vec![item("p_head_007.ydd", PedGender::Female, ComponentSlot::PropHead, 7, "")],
            0,
        );
        assert_eq!(out[0].drawable_file.filename, "p_head_000.ydd");
        assert_eq!(out[0].textures[0].file.filename, "p_head_diff_000_a.ytd");
    }

    #[test]
    fn skin_drawables_use_whi_textures() {
        let out = ClothReindexer::refresh(vec![item("uppr_002_r.ydd", PedGender::Male, ComponentSlot::Upper, 2, "r")]);
        assert_eq!(out[0].drawable_file.filename, "uppr_002_r.ydd");
        assert_eq!(out[0].textures[0].file.filename, "uppr_diff_002_a_whi.ytd");
        assert_eq!(out[0].textures[0].texture_letter, "a");
    }

    #[test]
    fn refresh_clears_stale_conflicts_after_manual_edit() {
        let mut items = vec![
            item("a.ydd", PedGender::Male, ComponentSlot::Tops, 0, "u"),
            item("b.ydd", PedGender::Male, ComponentSlot::Tops, 0, "u"),
        ];
        refresh_status(&mut items);
        items[1].drawable_index = 5;
        let out = ClothReindexer::refresh(items);
        assert!(out.iter().all(|i| i.status == HealthStatus::Ready));
        assert_eq!(out[1].drawable_file.filename, "jbib_005_u.ydd");
    }
}
