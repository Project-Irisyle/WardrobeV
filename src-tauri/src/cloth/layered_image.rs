//! Read the flattened image of a Photoshop (.psd / .psb) or Paint.NET (.pdn) file, for the
//! live texture preview and for baking it into a .ytd.
//!
//! * PSD: the merged image Photoshop stores after the layers (written when "Maximize
//!   Compatibility" is on, which is the default). 8/16/32-bit RGB, grayscale and CMYK.
//! * PDN: Paint.NET 3.x-5.x files. The layer list is a .NET BinaryFormatter (MS-NRBF) object
//!   graph; each layer's pixels (BGRA) follow it as chunked, usually gzip-compressed blocks.
//!   Visible layers are composited with their opacity (normal blending).
//!
//! Everything is bounds-checked and returns errors: a damaged file must never take the app down.

use flate2::read::GzDecoder;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::Path;

/// Straight-alpha RGBA8 pixels.
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

const MAX_SIDE: u32 = 16384;

pub fn is_layered_image(path: &str) -> bool {
    let l = path.to_ascii_lowercase();
    l.ends_with(".psd") || l.ends_with(".psb") || l.ends_with(".pdn")
}

pub fn decode_file(path: &Path) -> Result<Image, String> {
    let bytes = fs::read(path).map_err(|e| format!("{}: {}", path.display(), e))?;
    let lower = path.to_string_lossy().to_ascii_lowercase();
    let img = if lower.ends_with(".pdn") { decode_pdn(&bytes) } else { decode_psd(&bytes) };
    img.map_err(|e| format!("{}: {}", path.file_name().and_then(|n| n.to_str()).unwrap_or("image"), e))
}

/// Modification stamp (time mixed with size) to notice saves; fits a JavaScript number.
pub fn stamp(path: &Path) -> Result<u64, String> {
    let m = fs::metadata(path).map_err(|e| format!("{}: {}", path.display(), e))?;
    let ms = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok((ms.wrapping_mul(1_000_003) ^ m.len()) & ((1u64 << 53) - 1))
}

/// Box-filter downscale so the longer side is at most `max_side`.
pub fn downscale(img: Image, max_side: u32) -> Image {
    let longest = img.width.max(img.height);
    if longest <= max_side || max_side == 0 {
        return img;
    }
    let f = (longest as f64 / max_side as f64).ceil() as u32;
    let (w, h) = ((img.width / f).max(1), (img.height / f).max(1));
    let mut out = vec![0u8; (w * h * 4) as usize];
    for y in 0..h {
        for x in 0..w {
            let mut acc = [0u32; 4];
            let mut n = 0u32;
            for sy in y * f..((y + 1) * f).min(img.height) {
                for sx in x * f..((x + 1) * f).min(img.width) {
                    let i = ((sy * img.width + sx) * 4) as usize;
                    let a = img.rgba[i + 3] as u32;
                    for c in 0..3 {
                        acc[c] += img.rgba[i + c] as u32 * a;
                    }
                    acc[3] += a;
                    n += 1;
                }
            }
            let o = ((y * w + x) * 4) as usize;
            if acc[3] > 0 {
                for c in 0..3 {
                    out[o + c] = (acc[c] / acc[3]) as u8;
                }
            }
            out[o + 3] = (acc[3] / n.max(1)) as u8;
        }
    }
    Image { width: w, height: h, rgba: out }
}

pub fn encode_png(img: &Image) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, img.width, img.height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        let mut w = enc.write_header().map_err(|e| e.to_string())?;
        w.write_image_data(&img.rgba).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

// ---------------------------------------------------------------- byte reader

struct Cur<'a> {
    b: &'a [u8],
    p: usize,
}

impl<'a> Cur<'a> {
    fn new(b: &'a [u8], p: usize) -> Self {
        Cur { b, p }
    }
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let end = self.p.checked_add(n).filter(|&e| e <= self.b.len()).ok_or("Unexpected end of file")?;
        let s = &self.b[self.p..end];
        self.p = end;
        Ok(s)
    }
    fn skip(&mut self, n: usize) -> Result<(), String> {
        self.take(n).map(|_| ())
    }
    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }
    fn le<const N: usize>(&mut self) -> Result<[u8; N], String> {
        Ok(self.take(N)?.try_into().unwrap())
    }
    fn i32(&mut self) -> Result<i32, String> {
        Ok(i32::from_le_bytes(self.le()?))
    }
    fn u16_be(&mut self) -> Result<u16, String> {
        Ok(u16::from_be_bytes(self.le()?))
    }
    fn u32_be(&mut self) -> Result<u32, String> {
        Ok(u32::from_be_bytes(self.le()?))
    }
    fn u64_be(&mut self) -> Result<u64, String> {
        Ok(u64::from_be_bytes(self.le()?))
    }
    /// .NET length-prefixed string (7-bit encoded length, UTF-8).
    fn lps(&mut self) -> Result<String, String> {
        let mut len = 0usize;
        for shift in (0..35).step_by(7) {
            let b = self.u8()?;
            len |= ((b & 0x7f) as usize) << shift;
            if b & 0x80 == 0 {
                return Ok(String::from_utf8_lossy(self.take(len)?).into_owned());
            }
        }
        Err("Bad string length".into())
    }
}

fn count(n: i32) -> Result<usize, String> {
    usize::try_from(n).ok().filter(|&n| n < 1 << 28).ok_or_else(|| "Bad count".to_string())
}

// ---------------------------------------------------------------- PSD

fn decode_psd(b: &[u8]) -> Result<Image, String> {
    let mut c = Cur::new(b, 0);
    if c.take(4)? != b"8BPS" {
        return Err("Not a Photoshop file".into());
    }
    let psb = match c.u16_be()? {
        1 => false,
        2 => true,
        v => return Err(format!("Unsupported PSD version {}", v)),
    };
    c.skip(6)?;
    let channels = c.u16_be()? as usize;
    let height = c.u32_be()?;
    let width = c.u32_be()?;
    let depth = c.u16_be()?;
    let mode = c.u16_be()?;
    if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
        return Err(format!("Unsupported size {}x{}", width, height));
    }
    if !matches!(depth, 8 | 16 | 32) {
        return Err(format!("Unsupported bit depth {}", depth));
    }
    let skip_section = |c: &mut Cur, long: bool| -> Result<(), String> {
        let n = if long { c.u64_be()? as usize } else { c.u32_be()? as usize };
        c.skip(n)
    };
    skip_section(&mut c, false)?; // colour mode data
    skip_section(&mut c, false)?; // image resources
    skip_section(&mut c, psb)?; // layer and mask information
    let compression = c.u16_be()?;
    let (w, h) = (width as usize, height as usize);
    let bps = depth as usize / 8;
    let row_bytes = w * bps;

    // Planar channel data, one plane per channel.
    let mut planes: Vec<Vec<u8>> = Vec::with_capacity(channels);
    match compression {
        0 => {
            for _ in 0..channels {
                planes.push(c.take(row_bytes * h)?.to_vec());
            }
        }
        1 => {
            let mut counts = Vec::with_capacity(channels * h);
            for _ in 0..channels * h {
                counts.push(if psb { c.u32_be()? as usize } else { c.u16_be()? as usize });
            }
            for ch in 0..channels {
                let mut plane = Vec::with_capacity(row_bytes * h);
                for row in 0..h {
                    let src = c.take(counts[ch * h + row])?;
                    let start = plane.len();
                    unpack_bits(src, &mut plane, row_bytes)?;
                    plane.resize(start + row_bytes, 0);
                }
                planes.push(plane);
            }
        }
        v => return Err(format!("Unsupported PSD compression {} (ZIP)", v)),
    }

    let sample = |plane: &[u8], i: usize| -> u8 {
        match bps {
            1 => plane[i],
            2 => plane[i * 2],
            _ => {
                let f = f32::from_be_bytes([plane[i * 4], plane[i * 4 + 1], plane[i * 4 + 2], plane[i * 4 + 3]]);
                (f.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
            }
        }
    };
    let mut rgba = vec![255u8; w * h * 4];
    let has = |n: usize| channels >= n;
    for i in 0..w * h {
        let px = &mut rgba[i * 4..i * 4 + 4];
        match mode {
            3 if has(3) => {
                for k in 0..3 {
                    px[k] = sample(&planes[k], i);
                }
                if has(4) {
                    px[3] = sample(&planes[3], i);
                }
            }
            1 | 8 if has(1) => {
                let g = sample(&planes[0], i);
                px[..3].copy_from_slice(&[g, g, g]);
                if has(2) {
                    px[3] = sample(&planes[1], i);
                }
            }
            4 if has(4) => {
                // Photoshop stores CMYK inverted (0 = full ink).
                let k = sample(&planes[3], i) as u32;
                for ch in 0..3 {
                    px[ch] = (sample(&planes[ch], i) as u32 * k / 255) as u8;
                }
                if has(5) {
                    px[3] = sample(&planes[4], i);
                }
            }
            _ => return Err(format!("Unsupported colour mode {} with {} channels", mode, channels)),
        }
    }
    Ok(Image { width, height, rgba })
}

/// PackBits RLE, appending at most `limit` bytes for one row.
fn unpack_bits(src: &[u8], out: &mut Vec<u8>, limit: usize) -> Result<(), String> {
    let start = out.len();
    let mut i = 0;
    while i < src.len() && out.len() - start < limit {
        let n = src[i] as i8;
        i += 1;
        if n >= 0 {
            let len = n as usize + 1;
            let run = src.get(i..i + len).ok_or("Bad RLE data")?;
            out.extend_from_slice(run);
            i += len;
        } else if n != -128 {
            let v = *src.get(i).ok_or("Bad RLE data")?;
            i += 1;
            out.extend(std::iter::repeat(v).take((1 - n as isize) as usize));
        }
    }
    out.truncate(start + limit.min(out.len() - start));
    Ok(())
}

// ---------------------------------------------------------------- MS-NRBF (BinaryFormatter)

#[derive(Clone, Debug)]
#[allow(dead_code)] // string values are kept for debugging dumps
enum Val {
    Null,
    Nulls(usize),
    Bool(bool),
    Int(i64),
    Float(f64),
    Str(String),
    /// A reference to, or an inline record of, the object with this id.
    Obj(i32),
    End,
    Other,
}

impl Val {
    fn int(&self) -> Option<i64> {
        match self {
            Val::Int(n) => Some(*n),
            Val::Float(f) => Some(*f as i64),
            _ => None,
        }
    }
}

#[derive(Clone)]
struct ClassMeta {
    name: String,
    members: Vec<String>,
    /// (binary type, primitive type) per member, when the record carries types.
    types: Option<Vec<(u8, u8)>>,
}

struct Obj {
    class: String,
    fields: Vec<(String, Val)>,
}

#[derive(Default)]
struct Nrbf {
    objs: HashMap<i32, Obj>,
    /// Object ids in the order their records appear.
    order: Vec<i32>,
    metas: HashMap<i32, ClassMeta>,
}

impl Obj {
    fn get(&self, suffix: &str) -> Option<&Val> {
        self.fields
            .iter()
            .find(|(n, _)| n == suffix || n.ends_with(&format!("+{}", suffix)))
            .map(|(_, v)| v)
    }
}

impl Nrbf {
    fn insert(&mut self, id: i32, obj: Obj) {
        self.order.push(id);
        self.objs.insert(id, obj);
    }

    fn obj(&self, v: Option<&Val>) -> Option<&Obj> {
        match v {
            Some(Val::Obj(id)) => self.objs.get(id),
            _ => None,
        }
    }

    fn primitive(c: &mut Cur, t: u8) -> Result<Val, String> {
        Ok(match t {
            1 => Val::Bool(c.u8()? != 0),
            2 => Val::Int(c.u8()? as i64),
            3 => {
                let lead = c.u8()?;
                let extra = if lead >= 0xF0 { 3 } else if lead >= 0xE0 { 2 } else if lead >= 0xC0 { 1 } else { 0 };
                c.skip(extra)?;
                Val::Other
            }
            5 | 18 => Val::Str(c.lps()?),
            6 => Val::Float(f64::from_le_bytes(c.le()?)),
            7 => Val::Int(i16::from_le_bytes(c.le()?) as i64),
            8 => Val::Int(c.i32()? as i64),
            9 | 12 | 13 => Val::Int(i64::from_le_bytes(c.le()?)),
            10 => Val::Int(c.u8()? as i8 as i64),
            11 => Val::Float(f32::from_le_bytes(c.le()?) as f64),
            14 => Val::Int(u16::from_le_bytes(c.le()?) as i64),
            15 => Val::Int(u32::from_le_bytes(c.le()?) as i64),
            16 => Val::Int(u64::from_le_bytes(c.le()?) as i64),
            17 => Val::Null,
            _ => return Err(format!("Unknown primitive type {}", t)),
        })
    }

    fn primitive_size(t: u8) -> Option<usize> {
        Some(match t {
            1 | 2 | 10 => 1,
            7 | 14 => 2,
            8 | 11 | 15 => 4,
            6 | 9 | 12 | 13 | 16 => 8,
            _ => return None,
        })
    }

    fn class_info(c: &mut Cur) -> Result<(i32, String, Vec<String>), String> {
        let id = c.i32()?;
        let name = c.lps()?;
        let n = count(c.i32()?)?;
        let mut members = Vec::with_capacity(n);
        for _ in 0..n {
            members.push(c.lps()?);
        }
        Ok((id, name, members))
    }

    fn additional_info(c: &mut Cur, bt: u8) -> Result<u8, String> {
        Ok(match bt {
            0 | 7 => c.u8()?,
            3 => {
                c.lps()?;
                0
            }
            4 => {
                c.lps()?;
                c.i32()?;
                0
            }
            _ => 0,
        })
    }

    fn type_info(c: &mut Cur, n: usize) -> Result<Vec<(u8, u8)>, String> {
        let kinds: Vec<u8> = (0..n).map(|_| c.u8()).collect::<Result<_, _>>()?;
        kinds.into_iter().map(|bt| Ok((bt, Self::additional_info(c, bt)?))).collect()
    }

    fn class_values(&mut self, c: &mut Cur, id: i32, meta: ClassMeta) -> Result<Val, String> {
        let mut fields = Vec::with_capacity(meta.members.len());
        for (i, name) in meta.members.iter().enumerate() {
            let v = match &meta.types {
                Some(t) if t[i].0 == 0 => Self::primitive(c, t[i].1)?,
                _ => self.record(c)?,
            };
            fields.push((name.clone(), v));
        }
        self.metas.insert(id, meta.clone());
        self.insert(id, Obj { class: meta.name, fields });
        Ok(Val::Obj(id))
    }

    /// Elements of an object array (records, with null runs).
    fn object_elements(&mut self, c: &mut Cur, id: i32, len: usize) -> Result<Val, String> {
        let mut fields = Vec::new();
        while fields.len() < len {
            match self.record(c)? {
                Val::Nulls(n) => fields.extend((0..n).map(|_| (String::new(), Val::Null))),
                v => fields.push((String::new(), v)),
            }
        }
        self.insert(id, Obj { class: "[]".into(), fields });
        Ok(Val::Obj(id))
    }

    fn record(&mut self, c: &mut Cur) -> Result<Val, String> {
        let kind = c.u8()?;
        match kind {
            0 => {
                c.skip(16)?;
                Ok(Val::Other)
            }
            1 => {
                let id = c.i32()?;
                let meta_id = c.i32()?;
                let meta = self.metas.get(&meta_id).cloned().ok_or("Unknown class reference")?;
                self.class_values(c, id, meta)
            }
            2 | 3 => {
                let (id, name, members) = Self::class_info(c)?;
                if kind == 3 {
                    c.i32()?;
                }
                self.class_values(c, id, ClassMeta { name, members, types: None })
            }
            4 | 5 => {
                let (id, name, members) = Self::class_info(c)?;
                let types = Self::type_info(c, members.len())?;
                if kind == 5 {
                    c.i32()?;
                }
                self.class_values(c, id, ClassMeta { name, members, types: Some(types) })
            }
            6 => {
                let id = c.i32()?;
                let s = c.lps()?;
                self.insert(id, Obj { class: "String".into(), fields: vec![(String::new(), Val::Str(s))] });
                Ok(Val::Obj(id))
            }
            7 => {
                let id = c.i32()?;
                let array_kind = c.u8()?;
                let rank = count(c.i32()?)?;
                let mut len = 1usize;
                for _ in 0..rank {
                    len = len.checked_mul(count(c.i32()?)?).ok_or("Array too large")?;
                }
                if matches!(array_kind, 3 | 4 | 5) {
                    c.skip(rank * 4)?;
                }
                let bt = c.u8()?;
                let prim = Self::additional_info(c, bt)?;
                if bt == 0 {
                    let size = Self::primitive_size(prim).ok_or("Unsupported primitive array")?;
                    c.skip(len.checked_mul(size).ok_or("Array too large")?)?;
                    self.insert(id, Obj { class: "[]".into(), fields: Vec::new() });
                    Ok(Val::Obj(id))
                } else {
                    self.object_elements(c, id, len)
                }
            }
            8 => {
                let t = c.u8()?;
                Self::primitive(c, t)
            }
            9 => Ok(Val::Obj(c.i32()?)),
            10 => Ok(Val::Null),
            11 => Ok(Val::End),
            12 => {
                c.i32()?;
                c.lps()?;
                self.record(c)
            }
            13 => Ok(Val::Nulls(c.u8()? as usize)),
            14 => Ok(Val::Nulls(count(c.i32()?)?)),
            15 => {
                let id = c.i32()?;
                let len = count(c.i32()?)?;
                let t = c.u8()?;
                match Self::primitive_size(t) {
                    Some(size) => c.skip(len * size)?,
                    None => {
                        for _ in 0..len {
                            Self::primitive(c, t)?;
                        }
                    }
                }
                self.insert(id, Obj { class: "[]".into(), fields: Vec::new() });
                Ok(Val::Obj(id))
            }
            16 | 17 => {
                let id = c.i32()?;
                let len = count(c.i32()?)?;
                self.object_elements(c, id, len)
            }
            k => Err(format!("Unsupported serialization record {}", k)),
        }
    }
}

// ---------------------------------------------------------------- PDN

fn decode_pdn(b: &[u8]) -> Result<Image, String> {
    let mut c = Cur::new(b, 0);
    if c.take(4)? != b"PDN3" {
        return Err("Not a Paint.NET file".into());
    }
    let hl = c.take(3)?;
    let header_len = hl[0] as usize | (hl[1] as usize) << 8 | (hl[2] as usize) << 16;
    c.skip(header_len)?;
    match c.take(2)? {
        [0x00, 0x01] => {}
        [0x1f, 0x8b] => return Err("Old compressed Paint.NET format: open and save it again in Paint.NET".into()),
        _ => return Err("Unsupported Paint.NET file format (save it again with Paint.NET 4 or 5)".into()),
    }

    let mut graph = Nrbf::default();
    loop {
        if let Val::End = graph.record(&mut c)? {
            break;
        }
    }

    // Layer pixels follow the object graph, one block per deferred MemoryBlock, in the order
    // the MemoryBlock records appear.
    let blocks: Vec<i32> = graph
        .order
        .iter()
        .copied()
        .filter(|id| {
            let o = &graph.objs[id];
            o.class.ends_with("MemoryBlock") && matches!(o.get("deferred"), Some(Val::Bool(true)))
                && !matches!(o.get("hasParent"), Some(Val::Bool(true)))
        })
        .collect();
    let mut data: HashMap<i32, Vec<u8>> = HashMap::new();
    for id in &blocks {
        let o = &graph.objs[id];
        let len = o
            .get("length64")
            .or_else(|| o.get("length"))
            .and_then(Val::int)
            .and_then(|n| usize::try_from(n).ok())
            .filter(|&n| n <= (MAX_SIDE as usize).pow(2) * 4)
            .ok_or("Bad layer size")?;
        data.insert(*id, read_memory_block(&mut c, len)?);
    }

    // Layers, bottom first: the document's layer list, else stream order.
    let doc_layers = graph
        .objs
        .values()
        .find(|o| o.class == "PaintDotNet.Document")
        .and_then(|d| graph.obj(d.get("layers")))
        .and_then(|list| {
            let size = list.get("_size").and_then(Val::int).unwrap_or(i64::MAX) as usize;
            graph.obj(list.get("_items")).map(|items| {
                items.fields.iter().take(size).filter_map(|(_, v)| if let Val::Obj(id) = v { Some(*id) } else { None }).collect::<Vec<_>>()
            })
        });
    let layer_ids = doc_layers.unwrap_or_else(|| graph.order.iter().copied().filter(|id| graph.objs[id].class.ends_with("BitmapLayer")).collect());

    let doc = graph.objs.values().find(|o| o.class == "PaintDotNet.Document");
    let mut width = doc.and_then(|d| d.get("width")).and_then(Val::int).unwrap_or(0) as u32;
    let mut height = doc.and_then(|d| d.get("height")).and_then(Val::int).unwrap_or(0) as u32;
    let mut canvas: Vec<f32> = Vec::new();
    let mut drawn = 0;

    for lid in layer_ids {
        let Some(layer) = graph.objs.get(&lid) else { continue };
        let props = layer
            .fields
            .iter()
            .filter(|(n, _)| n.ends_with("properties"))
            .filter_map(|(_, v)| graph.obj(Some(v)))
            .find(|o| o.get("opacity").is_some());
        let visible = !matches!(props.and_then(|p| p.get("visible")), Some(Val::Bool(false)));
        let opacity = props.and_then(|p| p.get("opacity")).and_then(Val::int).unwrap_or(255).clamp(0, 255) as f32 / 255.0;
        let Some(surface) = graph.obj(layer.get("surface")) else { continue };
        let sw = surface.get("width").and_then(Val::int).unwrap_or(0) as u32;
        let sh = surface.get("height").and_then(Val::int).unwrap_or(0) as u32;
        let stride = surface.get("stride").and_then(Val::int).unwrap_or(sw as i64 * 4) as usize;
        let Some(Val::Obj(block_id)) = surface.get("scan0") else { continue };
        let Some(pixels) = data.get(block_id) else { continue };
        if width == 0 || height == 0 {
            width = sw;
            height = sh;
        }
        if sw != width || sh != height || sw == 0 || sh == 0 || sw > MAX_SIDE || sh > MAX_SIDE || pixels.len() < stride * sh as usize {
            continue;
        }
        if canvas.is_empty() {
            canvas = vec![0.0; (width * height * 4) as usize];
        }
        if !visible || opacity <= 0.0 {
            continue;
        }
        drawn += 1;
        for y in 0..height as usize {
            for x in 0..width as usize {
                let s = y * stride + x * 4;
                let a = pixels[s + 3] as f32 / 255.0 * opacity;
                if a <= 0.0 {
                    continue;
                }
                let d = (y * width as usize + x) * 4;
                let da = canvas[d + 3];
                let oa = a + da * (1.0 - a);
                // BGRA source; the canvas keeps straight RGB in 0..1.
                for (k, src) in [pixels[s + 2], pixels[s + 1], pixels[s]].into_iter().enumerate() {
                    canvas[d + k] = (src as f32 / 255.0 * a + canvas[d + k] * da * (1.0 - a)) / oa;
                }
                canvas[d + 3] = oa;
            }
        }
    }
    if canvas.is_empty() {
        return Err("No layers found".into());
    }
    if drawn == 0 {
        return Err("Every layer is hidden".into());
    }
    let rgba = canvas.iter().map(|v| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8).collect();
    Ok(Image { width, height, rgba })
}

/// One serialized MemoryBlock: format byte (0 = gzip chunks, 1 = raw chunks), big-endian
/// chunk size, then chunks (number, size, data) in any order.
fn read_memory_block(c: &mut Cur, len: usize) -> Result<Vec<u8>, String> {
    let format = c.u8()?;
    let chunk_size = c.u32_be()? as usize;
    if chunk_size == 0 {
        return Err("Bad layer chunk size".into());
    }
    let chunks = len.div_ceil(chunk_size);
    let mut out = vec![0u8; len];
    for _ in 0..chunks {
        let number = c.u32_be()? as usize;
        let size = c.u32_be()? as usize;
        let raw = c.take(size)?;
        let start = number.checked_mul(chunk_size).filter(|&s| s < len).ok_or("Bad layer chunk")?;
        let end = (start + chunk_size).min(len);
        let dest = &mut out[start..end];
        match format {
            0 => GzDecoder::new(raw).read_exact(dest).map_err(|e| format!("Bad layer data: {}", e))?,
            1 => dest.copy_from_slice(raw.get(..dest.len()).ok_or("Bad layer chunk")?),
            f => return Err(format!("Unknown layer data format {}", f)),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packbits_round_trip() {
        let mut out = Vec::new();
        // literal run of 3, then 4 copies of 9
        unpack_bits(&[2, 1, 2, 3, 0xFD, 9], &mut out, 7).unwrap();
        assert_eq!(out, vec![1, 2, 3, 9, 9, 9, 9]);
    }

    #[test]
    fn rejects_garbage_without_panicking() {
        assert!(decode_psd(b"8BPS\x00\x01").is_err());
        assert!(decode_pdn(b"PDN3\x05\x00\x00<a/>").is_err());
        assert!(decode_pdn(&[0u8; 3]).is_err());
    }

    /// Decode real files: `WV_SAMPLE_IMAGES="a.psd;b.pdn" cargo test samples -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn samples() {
        let list = std::env::var("WV_SAMPLE_IMAGES").unwrap_or_default();
        for p in list.split(';').filter(|s| !s.is_empty()) {
            let t = std::time::Instant::now();
            match decode_file(Path::new(p)) {
                Ok(img) => {
                    let opaque = img.rgba.chunks(4).filter(|px| px[3] > 0).count();
                    let png = encode_png(&downscale(img, 512)).unwrap();
                    let out = std::env::temp_dir().join(format!("wv_sample_{}.png", Path::new(p).file_stem().unwrap().to_string_lossy()));
                    fs::write(&out, png).unwrap();
                    println!("OK {} -> {} ({} visible px, {:?})", p, out.display(), opaque, t.elapsed());
                }
                Err(e) => println!("ERR {}: {}", p, e),
            }
        }
    }

    /// Bake a real file through rage_bridge: `WV_SAMPLE_BAKE=file.pdn cargo test bake_sample -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bake_sample() {
        let Ok(p) = std::env::var("WV_SAMPLE_BAKE") else { return };
        let out = std::env::temp_dir().join("wv_bake_test");
        let _ = fs::create_dir_all(&out);
        let baked = super::super::textures::bake_layered_image(&p, None, "bc7", Some(&out)).unwrap();
        println!("baked {} ({} bytes): {:?}", baked.path, baked.size_bytes, baked.textures);
        assert!(baked.size_bytes > 0);
    }
}
