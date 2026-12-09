//! Fast block compression for imported images. BCnEncoder (in the bridge) needs about a
//! minute for one 2048 px BC7 texture; Intel's ISPC kernels (`intel_tex_2`), split across
//! all cores, take well under a second. The result is a mipmapped DDS that the bridge
//! packs into a .ytd unchanged.

use super::layered_image::Image;
use intel_tex_2::{bc1, bc3, bc7, RgbaSurface};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Format {
    Bc1,
    Bc3,
    Bc7,
}

impl Format {
    /// The formats encoded here; others (BC2, BC4, BC5, RGBA...) stay with the bridge.
    pub fn from_hint(hint: &str) -> Option<Format> {
        match hint.trim().to_ascii_lowercase().as_str() {
            "bc7" | "d3dfmt_bc7" | "auto" | "" => Some(Format::Bc7),
            "bc3" | "dxt5" | "d3dfmt_dxt5" => Some(Format::Bc3),
            "bc1" | "dxt1" | "d3dfmt_dxt1" => Some(Format::Bc1),
            _ => None,
        }
    }

    fn block_bytes(self) -> usize {
        if self == Format::Bc1 {
            8
        } else {
            16
        }
    }
}

/// Power-of-two size for an image, at most `max_dim` on its longer side. Matches the
/// bridge's image-to-ytd: round each side up, then halve both until they fit.
pub fn target_size(width: u32, height: u32, max_dim: u32) -> (u32, u32) {
    let up = |v: u32| v.max(4).next_power_of_two();
    let (mut w, mut h) = (up(width), up(height));
    while max_dim > 0 && (w > max_dim || h > max_dim) {
        w = (w / 2).max(4);
        h = (h / 2).max(4);
    }
    (w, h)
}

/// Resize to `target_size`, build every mip level and compress them into a DDS file.
pub fn encode_dds(img: &Image, max_dim: u32, format: Format) -> Result<Vec<u8>, String> {
    let (w, h) = target_size(img.width, img.height, max_dim);
    encode_dds_sized(img, w, h, format)
}

/// Resize to `w` x `h` (powers of two), build every mip level and compress them into a DDS file.
pub fn encode_dds_sized(img: &Image, w: u32, h: u32, format: Format) -> Result<Vec<u8>, String> {
    if !w.is_power_of_two() || !h.is_power_of_two() {
        return Err(format!("Texture size {}x{} is not a power of two", w, h));
    }
    if img.rgba.len() != (img.width * img.height * 4) as usize {
        return Err("Bad image buffer".to_string());
    }
    let mut level = if (w, h) == (img.width, img.height) {
        img.rgba.clone()
    } else {
        let src = image::RgbaImage::from_raw(img.width, img.height, img.rgba.clone()).ok_or("Bad image buffer")?;
        image::imageops::resize(&src, w, h, image::imageops::FilterType::CatmullRom).into_raw()
    };
    let opaque = img.rgba.chunks_exact(4).all(|p| p[3] == 255);

    let (mut lw, mut lh) = (w, h);
    let mut data = Vec::new();
    let mut mips = 0u32;
    loop {
        data.extend_from_slice(&compress(format, opaque, &level, lw, lh));
        mips += 1;
        if lw == 1 && lh == 1 {
            break;
        }
        let (nw, nh) = ((lw / 2).max(1), (lh / 2).max(1));
        level = half(&level, lw, lh, nw, nh);
        (lw, lh) = (nw, nh);
    }
    Ok([header(w, h, mips, format), data].concat())
}

/// Box-filter one level down (sides are powers of two, so each texel averages 2x2, 2x1 or 1x2).
fn half(src: &[u8], w: u32, h: u32, nw: u32, nh: u32) -> Vec<u8> {
    let (w, nw, nh) = (w as usize, nw as usize, nh as usize);
    let (sx, sy) = (w / nw, h as usize / nh);
    let mut out = vec![0u8; nw * nh * 4];
    for y in 0..nh {
        for x in 0..nw {
            for c in 0..4 {
                let mut sum = 0u32;
                for dy in 0..sy {
                    for dx in 0..sx {
                        sum += src[((y * sy + dy) * w + x * sx + dx) * 4 + c] as u32;
                    }
                }
                let n = (sx * sy) as u32;
                out[(y * nw + x) * 4 + c] = ((sum + n / 2) / n) as u8;
            }
        }
    }
    out
}

/// Compress one level, padding levels under 4x4 to a full block, on every core.
fn compress(format: Format, opaque: bool, rgba: &[u8], w: u32, h: u32) -> Vec<u8> {
    let (pw, ph) = (w.max(4), h.max(4));
    let padded;
    let px: &[u8] = if (pw, ph) == (w, h) {
        rgba
    } else {
        padded = (0..ph)
            .flat_map(|y| (0..pw).map(move |x| (x.min(w - 1), y.min(h - 1))))
            .flat_map(|(x, y)| {
                let i = ((y * w + x) * 4) as usize;
                rgba[i..i + 4].to_vec()
            })
            .collect::<Vec<u8>>();
        &padded
    };

    let block_rows = (ph / 4) as usize;
    let row_bytes = (pw / 4) as usize * format.block_bytes();
    let mut out = vec![0u8; block_rows * row_bytes];
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4);
    let rows_per = block_rows.div_ceil(threads).max(1);
    let settings = if opaque { bc7::opaque_basic_settings() } else { bc7::alpha_basic_settings() };
    std::thread::scope(|s| {
        for (i, chunk) in out.chunks_mut(rows_per * row_bytes).enumerate() {
            let y0 = i * rows_per * 4;
            let rows = chunk.len() / row_bytes * 4;
            let stride = pw as usize * 4;
            let surface = RgbaSurface { data: &px[y0 * stride..(y0 + rows) * stride], width: pw, height: rows as u32, stride: pw * 4 };
            let settings = &settings;
            s.spawn(move || match format {
                Format::Bc7 => bc7::compress_blocks_into(settings, &surface, chunk),
                Format::Bc3 => bc3::compress_blocks_into(&surface, chunk),
                Format::Bc1 => bc1::compress_blocks_into(&surface, chunk),
            });
        }
    });
    out
}

/// DDS header: legacy DXT1 / DXT5 FourCC, or a DX10 header for BC7.
fn header(w: u32, h: u32, mips: u32, format: Format) -> Vec<u8> {
    let mut out = Vec::with_capacity(148);
    let u = |out: &mut Vec<u8>, v: u32| out.extend_from_slice(&v.to_le_bytes());
    out.extend_from_slice(b"DDS ");
    u(&mut out, 124);
    u(&mut out, 0x1 | 0x2 | 0x4 | 0x1000 | 0x20000 | 0x80000); // caps, height, width, pixelformat, mipcount, linearsize
    u(&mut out, h);
    u(&mut out, w);
    u(&mut out, (w.max(4) / 4 * h.max(4) / 4) * format.block_bytes() as u32);
    u(&mut out, 0); // depth
    u(&mut out, mips);
    out.extend_from_slice(&[0u8; 44]);
    u(&mut out, 32);
    u(&mut out, 0x4); // DDPF_FOURCC
    out.extend_from_slice(match format {
        Format::Bc1 => b"DXT1",
        Format::Bc3 => b"DXT5",
        Format::Bc7 => b"DX10",
    });
    out.extend_from_slice(&[0u8; 20]);
    u(&mut out, 0x1000 | 0x8 | 0x400000); // texture, complex, mipmap
    out.extend_from_slice(&[0u8; 16]);
    if format == Format::Bc7 {
        u(&mut out, 98); // DXGI_FORMAT_BC7_UNORM
        u(&mut out, 3); // TEXTURE2D
        u(&mut out, 0);
        u(&mut out, 1); // array size
        u(&mut out, 0);
    }
    out
}

/// Width, height and mip count of a DDS file, from its header.
pub fn dds_info(bytes: &[u8]) -> Option<(u32, u32, u32)> {
    if bytes.len() < 128 || &bytes[..4] != b"DDS " {
        return None;
    }
    let at = |o: usize| u32::from_le_bytes(bytes[o..o + 4].try_into().unwrap());
    Some((at(16), at(12), at(28).max(1)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_match_the_bridge() {
        assert_eq!(target_size(300, 200, 2048), (512, 256));
        assert_eq!(target_size(4096, 2048, 2048), (2048, 1024));
        assert_eq!(target_size(1, 1, 2048), (4, 4));
        assert_eq!(target_size(3000, 100, 1024), (1024, 32));
    }

    #[test]
    fn encodes_a_full_mip_chain() {
        let img = Image { width: 6, height: 3, rgba: vec![200; 6 * 3 * 4] };
        for f in [Format::Bc1, Format::Bc3, Format::Bc7] {
            let dds = encode_dds(&img, 2048, f).unwrap();
            assert_eq!(dds_info(&dds), Some((8, 4, 4)));
            let head = if f == Format::Bc7 { 148 } else { 128 };
            // 8x4 = 2 blocks, 4x2, 2x1 and 1x1 are padded to 1 block each.
            assert_eq!(dds.len(), head + 5 * f.block_bytes());
        }
    }
}
