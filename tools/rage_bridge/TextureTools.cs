using System.Text.Json.Serialization;
using BCnEncoder.Encoder;
using BCnEncoder.Shared;
using CodeWalker.GameFiles;
using CodeWalker.Utils;
using StbImageSharp;
using StbImageWriteSharp;

namespace RageBridge;

public class TextureOpResponse
{
    [JsonPropertyName("status")] public string Status { get; set; } = "ok";
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("output_path")] public string OutputPath { get; set; } = "";
    [JsonPropertyName("textures")] public List<YtdTextureInfo> Textures { get; set; } = new();
    [JsonPropertyName("data_url")] public string? DataUrl { get; set; }
}

/// <summary>Decode, resize, re-encode and pack GTA V textures.</summary>
public static class TextureTools
{
    public record Rgba(byte[] Pixels, int Width, int Height);

    /// <summary>Decode mip 0 of a texture to RGBA8. Handles BC1-BC7 and uncompressed formats.</summary>
    public static Rgba? Decode(Texture tex)
    {
        try
        {
            byte[] dds = DDSIO.GetDDSFile(tex);
            using var ms = new MemoryStream(dds);
            var ddsFile = BCnEncoder.Shared.ImageFiles.DdsFile.Load(ms);
            var colors = new BCnEncoder.Decoder.BcDecoder().Decode(ddsFile);
            if (colors != null && colors.Length > 0)
            {
                var rgba = new byte[colors.Length * 4];
                for (int i = 0; i < colors.Length; i++)
                {
                    rgba[i * 4] = colors[i].r;
                    rgba[i * 4 + 1] = colors[i].g;
                    rgba[i * 4 + 2] = colors[i].b;
                    rgba[i * 4 + 3] = colors[i].a;
                }
                return new Rgba(rgba, tex.Width, tex.Height);
            }
        }
        catch { /* fall through to CodeWalker's decoder */ }

        try
        {
            var px = DDSIO.GetPixels(tex, 0);
            if (px != null && px.Length >= tex.Width * tex.Height * 4) return new Rgba(px, tex.Width, tex.Height);
        }
        catch { }
        return null;
    }

    /// <summary>Bilinear resize (repeated halving for big reductions keeps it sharp-free of aliasing).</summary>
    public static Rgba Resize(Rgba src, int w, int h)
    {
        var cur = src;
        while (cur.Width / 2 >= w && cur.Height / 2 >= h && cur.Width > 1 && cur.Height > 1)
            cur = HalfBox(cur);
        if (cur.Width == w && cur.Height == h) return cur;

        var dst = new byte[w * h * 4];
        for (int y = 0; y < h; y++)
        {
            float sy = (y + 0.5f) * cur.Height / h - 0.5f;
            int y0 = Math.Clamp((int)Math.Floor(sy), 0, cur.Height - 1), y1 = Math.Min(y0 + 1, cur.Height - 1);
            float fy = Math.Clamp(sy - y0, 0, 1);
            for (int x = 0; x < w; x++)
            {
                float sx = (x + 0.5f) * cur.Width / w - 0.5f;
                int x0 = Math.Clamp((int)Math.Floor(sx), 0, cur.Width - 1), x1 = Math.Min(x0 + 1, cur.Width - 1);
                float fx = Math.Clamp(sx - x0, 0, 1);
                for (int c = 0; c < 4; c++)
                {
                    float a = cur.Pixels[(y0 * cur.Width + x0) * 4 + c], b = cur.Pixels[(y0 * cur.Width + x1) * 4 + c];
                    float d = cur.Pixels[(y1 * cur.Width + x0) * 4 + c], e = cur.Pixels[(y1 * cur.Width + x1) * 4 + c];
                    float v = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
                    dst[(y * w + x) * 4 + c] = (byte)Math.Clamp(v + 0.5f, 0, 255);
                }
            }
        }
        return new Rgba(dst, w, h);
    }

    private static Rgba HalfBox(Rgba s)
    {
        int w = Math.Max(1, s.Width / 2), h = Math.Max(1, s.Height / 2);
        var d = new byte[w * h * 4];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
                for (int c = 0; c < 4; c++)
                {
                    int sx = x * 2, sy = y * 2;
                    int sx1 = Math.Min(sx + 1, s.Width - 1), sy1 = Math.Min(sy + 1, s.Height - 1);
                    int sum = s.Pixels[(sy * s.Width + sx) * 4 + c] + s.Pixels[(sy * s.Width + sx1) * 4 + c]
                            + s.Pixels[(sy1 * s.Width + sx) * 4 + c] + s.Pixels[(sy1 * s.Width + sx1) * 4 + c];
                    d[(y * w + x) * 4 + c] = (byte)((sum + 2) / 4);
                }
        return new Rgba(d, w, h);
    }

    private static int FloorPow2(int v)
    {
        int p = 1;
        while (p * 2 <= v) p *= 2;
        return p;
    }

    /// <summary>Map a user/CLI format string to BCnEncoder CompressionFormat. Defaults to BC7.</summary>
    public static CompressionFormat ParseFormat(string? formatHint, Rgba img)
    {
        var key = (formatHint ?? "bc7").Trim().ToLowerInvariant();
        return key switch
        {
            "bc7" or "d3dfmt_bc7" or "auto" or "" => CompressionFormat.Bc7,
            "bc1" or "dxt1" or "d3dfmt_dxt1" => CompressionFormat.Bc1,
            "bc1a" or "dxt1a" => CompressionFormat.Bc1WithAlpha,
            "bc2" or "dxt3" or "d3dfmt_dxt3" => CompressionFormat.Bc2,
            "bc3" or "dxt5" or "d3dfmt_dxt5" => CompressionFormat.Bc3,
            "bc4" or "ati1" or "d3dfmt_ati1" => CompressionFormat.Bc4,
            "bc5" or "ati2" or "d3dfmt_ati2" => CompressionFormat.Bc5,
            "rgba" or "a8b8g8r8" or "d3dfmt_a8b8g8r8" => CompressionFormat.Rgba,
            "bgra" or "a8r8g8b8" or "d3dfmt_a8r8g8b8" => CompressionFormat.Bgra,
            _ => CompressionFormat.Bc7,
        };
    }

    /// <summary>Encode RGBA to any GTA V BCn or uncompressed format with a full mip chain.</summary>
    public static Texture Encode(Rgba img, string name, CompressionFormat format)
    {
        var encoder = new BcEncoder();
        encoder.OutputOptions.GenerateMipMaps = true;
        encoder.OutputOptions.Quality = CompressionQuality.Balanced;
        encoder.OutputOptions.Format = format;
        encoder.OutputOptions.FileFormat = OutputFileFormat.Dds;

        var dds = encoder.EncodeToDds(img.Pixels, img.Width, img.Height, BCnEncoder.Encoder.PixelFormat.Rgba32);
        using var ms = new MemoryStream();
        dds.Write(ms);
        var tex = DDSIO.GetTexture(ms.ToArray());
        tex.Name = name;
        tex.NameHash = JenkHash.GenHash(name.ToLowerInvariant());
        return tex;
    }

    public static byte[] SaveYtd(List<Texture> textures)
    {
        var ytd = new YtdFile { TextureDict = new TextureDictionary() };
        ytd.TextureDict.BuildFromTextureList(textures);
        return ytd.Save();
    }

    public static YtdTextureInfo Info(Texture t) => new()
    {
        Name = t.Name ?? "",
        Width = t.Width,
        Height = t.Height,
        MipLevels = t.Levels,
        Format = t.Format.ToString(),
    };

    /// <summary>
    /// Rebuild every texture in a .ytd: shrink anything larger than maxDim (keeping aspect,
    /// power-of-two sizes), convert to `formatHint` (defaults to BC7), and regenerate mipmaps.
    /// The input file is not modified.
    /// </summary>
    public static TextureOpResponse OptimizeYtd(string input, string output, int maxDim, string formatHint = "bc7")
    {
        var ytd = new YtdFile();
        ytd.Load(File.ReadAllBytes(input));
        var items = ytd.TextureDict?.Textures?.data_items;
        if (items == null || items.Length == 0)
            return new TextureOpResponse { Status = "error", Error = "Texture dictionary is empty" };

        var rebuilt = new List<Texture>();
        foreach (var t in items)
        {
            var img = Decode(t) ?? throw new Exception($"Cannot decode texture '{t.Name}' ({t.Format})");
            int w = FloorPow2(img.Width), h = FloorPow2(img.Height);
            while (maxDim > 0 && (w > maxDim || h > maxDim)) { w = Math.Max(4, w / 2); h = Math.Max(4, h / 2); }
            var resized = (w != img.Width || h != img.Height) ? Resize(img, w, h) : img;
            // Preserve BC5 for normal maps unless the caller explicitly requested a non-default format.
            var fmt = (t.Format == TextureFormat.D3DFMT_ATI2 && (formatHint == "auto" || formatHint == "bc7"))
                ? CompressionFormat.Bc5
                : ParseFormat(formatHint, resized);
            rebuilt.Add(Encode(resized, t.Name ?? "texture", fmt));
        }

        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        File.WriteAllBytes(output, SaveYtd(rebuilt));
        return new TextureOpResponse { OutputPath = output, Textures = rebuilt.Select(Info).ToList() };
    }

    /// <summary>Convert all textures in a .ytd to a target GTA V pixel format without downscaling.</summary>
    public static TextureOpResponse ConvertYtd(string input, string output, string targetFormat)
    {
        var ytd = new YtdFile();
        ytd.Load(File.ReadAllBytes(input));
        var items = ytd.TextureDict?.Textures?.data_items;
        if (items == null || items.Length == 0)
            return new TextureOpResponse { Status = "error", Error = "Texture dictionary is empty" };

        var rebuilt = new List<Texture>();
        foreach (var t in items)
        {
            var img = Decode(t) ?? throw new Exception($"Cannot decode texture '{t.Name}' ({t.Format})");
            int w = Math.Max(4, FloorPow2(img.Width)), h = Math.Max(4, FloorPow2(img.Height));
            var sized = (w != img.Width || h != img.Height) ? Resize(img, w, h) : img;
            rebuilt.Add(Encode(sized, t.Name ?? "texture", ParseFormat(targetFormat, sized)));
        }

        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        File.WriteAllBytes(output, SaveYtd(rebuilt));
        return new TextureOpResponse { OutputPath = output, Textures = rebuilt.Select(Info).ToList() };
    }

    /// <summary>Load a PNG/JPG/BMP/TGA/DDS file to RGBA8.</summary>
    public static Rgba LoadImage(string path)
    {
        if (IsDds(path))
        {
            var dds = LoadDds(path);
            return Decode(dds) ?? throw new Exception($"Cannot decode {Path.GetFileName(path)} ({dds.Format})");
        }
        using var fs = File.OpenRead(path);
        var img = ImageResult.FromStream(fs, StbImageSharp.ColorComponents.RedGreenBlueAlpha);
        return new Rgba(img.Data, img.Width, img.Height);
    }

    /// <summary>
    /// Build a single-texture .ytd from an image. The image is fitted to power-of-two
    /// dimensions (at most maxDim). Defaults to BC7.
    /// </summary>
    public static TextureOpResponse ImageToYtd(string imagePath, string output, string textureName, string formatHint, int maxDim)
    {
        // A DDS that is already game-ready (power-of-two, mipmapped, within maxDim) goes in
        // as it is, keeping the compression and mipmaps it was authored with.
        if (IsDds(imagePath))
        {
            var dds = LoadDds(imagePath);
            bool pow2 = IsPow2(dds.Width) && IsPow2(dds.Height);
            if (pow2 && dds.Levels > 1 && (maxDim <= 0 || Math.Max(dds.Width, dds.Height) <= maxDim))
            {
                dds.Name = textureName;
                dds.NameHash = JenkHash.GenHash(textureName.ToLowerInvariant());
                Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
                File.WriteAllBytes(output, SaveYtd(new List<Texture> { dds }));
                return new TextureOpResponse { OutputPath = output, Textures = new() { Info(dds) } };
            }
        }
        var img = LoadImage(imagePath);
        int w = CeilPow2(img.Width), h = CeilPow2(img.Height);
        while (w > maxDim || h > maxDim) { w = Math.Max(4, w / 2); h = Math.Max(4, h / 2); }
        var sized = (w != img.Width || h != img.Height) ? Resize(img, w, h) : img;
        var format = ParseFormat(formatHint, sized);
        var tex = Encode(sized, textureName, format);
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        File.WriteAllBytes(output, SaveYtd(new List<Texture> { tex }));
        return new TextureOpResponse { OutputPath = output, Textures = new() { Info(tex) } };
    }

    private static bool IsDds(string path) => path.EndsWith(".dds", StringComparison.OrdinalIgnoreCase);

    private static bool IsPow2(int v) => v > 0 && (v & (v - 1)) == 0;

    private static Texture LoadDds(string path)
    {
        try
        {
            return DDSIO.GetTexture(File.ReadAllBytes(path));
        }
        catch (Exception e)
        {
            throw new Exception($"{Path.GetFileName(path)} is not a DDS format GTA V supports ({e.Message})");
        }
    }

    private static int CeilPow2(int v)
    {
        int p = 4;
        while (p < v) p *= 2;
        return p;
    }

    /// <summary>Pick the diffuse texture from a dictionary (avoiding normal/bump/spec/palette maps).</summary>
    public static Texture? SelectDiffuse(Texture[]? items)
    {
        if (items == null || items.Length == 0) return null;
        if (items.Length == 1) return items[0];

        var tex = items.FirstOrDefault(t =>
            (t.Name?.Contains("diff", StringComparison.OrdinalIgnoreCase) ?? false) ||
            (t.Name?.EndsWith("_d", StringComparison.OrdinalIgnoreCase) ?? false));

        tex ??= items.FirstOrDefault(t =>
            !(t.Name?.Contains("normal", StringComparison.OrdinalIgnoreCase) ?? false) &&
            !(t.Name?.Contains("_nrm", StringComparison.OrdinalIgnoreCase) ?? false) &&
            !(t.Name?.Contains("norm", StringComparison.OrdinalIgnoreCase) ?? false) &&
            !(t.Name?.Contains("bump", StringComparison.OrdinalIgnoreCase) ?? false) &&
            !(t.Name?.Contains("spec", StringComparison.OrdinalIgnoreCase) ?? false) &&
            !(t.Name?.Contains("palette", StringComparison.OrdinalIgnoreCase) ?? false) &&
            t.Format != TextureFormat.D3DFMT_ATI2);

        return tex ?? items.OrderByDescending(t => t.Width * t.Height).FirstOrDefault();
    }

    /// <summary>Pick the normal/bump map texture from a dictionary (supports BC5/ATI2 and named normal maps).</summary>
    public static Texture? SelectNormal(Texture[]? items)
    {
        if (items == null || items.Length == 0) return null;
        var tex = items.FirstOrDefault(t =>
            (t.Name?.Contains("normal", StringComparison.OrdinalIgnoreCase) ?? false) ||
            (t.Name?.Contains("norm", StringComparison.OrdinalIgnoreCase) ?? false) ||
            (t.Name?.Contains("nrm", StringComparison.OrdinalIgnoreCase) ?? false) ||
            (t.Name?.Contains("bump", StringComparison.OrdinalIgnoreCase) ?? false) ||
            (t.Name?.EndsWith("_n", StringComparison.OrdinalIgnoreCase) ?? false) ||
            (t.Name?.EndsWith("_nm", StringComparison.OrdinalIgnoreCase) ?? false));
        tex ??= items.FirstOrDefault(t => t.Format == TextureFormat.D3DFMT_ATI2);
        return tex;
    }

    /// <summary>Look up a texture bound to a specific shader sampler (e.g. BumpSampler) on a Drawable's ShaderGroup.</summary>
    public static Texture? SelectShaderTexture(ShaderGroup? sg, ShaderParamNames paramName, Texture[]? fallbackYtd)
    {
        var shaders = sg?.Shaders?.data_items;
        if (shaders == null) return null;
        var embDict = sg?.TextureDictionary;
        foreach (var shader in shaders)
        {
            var plist = shader?.ParametersList;
            var sparams = plist?.Parameters;
            var hashes = plist?.Hashes;
            if (sparams == null || hashes == null) continue;
            int count = Math.Min(sparams.Length, hashes.Length);
            for (int i = 0; i < count; i++)
            {
                if ((ShaderParamNames)hashes[i] != paramName) continue;
                var sp = sparams[i];
                if (sp.Data is Texture fullTex && fullTex.Data != null) return fullTex;
                if (sp.Data is TextureBase tb)
                {
                    var emb = embDict?.Lookup(tb.NameHash);
                    if (emb != null) return emb;
                    if (fallbackYtd != null)
                    {
                        var ext = fallbackYtd.FirstOrDefault(t => t.NameHash == tb.NameHash || string.Equals(t.Name, tb.Name, StringComparison.OrdinalIgnoreCase));
                        if (ext != null) return ext;
                    }
                }
            }
        }
        return null;
    }

    /// <summary>Pick the specular/roughness map texture from a dictionary.</summary>
    public static Texture? SelectSpecular(Texture[]? items)
    {
        if (items == null || items.Length == 0) return null;
        return items.FirstOrDefault(t =>
            (t.Name?.Contains("spec", StringComparison.OrdinalIgnoreCase) ?? false) ||
            (t.Name?.EndsWith("_s", StringComparison.OrdinalIgnoreCase) ?? false));
    }

    /// <summary>
    /// Decode a GTA V normal map to a 3-channel tangent-space RGB PNG-ready buffer.
    /// Reconstructs the Blue (Z) channel for 2-channel BC5/ATI2 normal maps so Three.js
    /// renders accurate bump/normal shading instead of inverted/flat normals.
    /// </summary>
    public static Rgba? DecodeNormalMap(Texture tex)
    {
        var img = Decode(tex);
        if (img == null) return null;

        // Detect 2-channel RG normal maps (BC5/ATI2 always decodes with B == 0).
        bool reconstructZ = tex.Format == TextureFormat.D3DFMT_ATI2;
        if (!reconstructZ)
        {
            int samples = Math.Min(256, img.Width * img.Height);
            int step = Math.Max(1, (img.Width * img.Height) / Math.Max(1, samples));
            int zeroB = 0;
            for (int i = 0; i < samples; i++)
            {
                if (img.Pixels[(i * step) * 4 + 2] <= 2) zeroB++;
            }
            if (zeroB > samples * 0.9) reconstructZ = true;
        }

        if (reconstructZ)
        {
            var px = img.Pixels;
            for (int i = 0; i < px.Length; i += 4)
            {
                float nx = (px[i] / 255f) * 2f - 1f;
                float ny = (px[i + 1] / 255f) * 2f - 1f;
                float nz = MathF.Sqrt(MathF.Max(0f, 1f - nx * nx - ny * ny));
                px[i + 2] = (byte)Math.Clamp((nz * 0.5f + 0.5f) * 255f + 0.5f, 0f, 255f);
                px[i + 3] = 255;
            }
        }
        else
        {
            var px = img.Pixels;
            for (int i = 3; i < px.Length; i += 4) px[i] = 255;
        }

        return img;
    }

    /// <summary>Decode the diffuse texture of a .ytd to a PNG file + data URL.</summary>
    public static TextureOpResponse YtdToPng(string ytdPath, string pngPath)
    {
        var ytd = new YtdFile();
        ytd.Load(File.ReadAllBytes(ytdPath));
        var t = SelectDiffuse(ytd.TextureDict?.Textures?.data_items)
            ?? throw new Exception("Texture dictionary is empty");
        var img = Decode(t) ?? throw new Exception($"Cannot decode texture '{t.Name}' ({t.Format})");
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(pngPath))!);
        using (var fs = File.Create(pngPath))
            new ImageWriter().WritePng(img.Pixels, img.Width, img.Height, StbImageWriteSharp.ColorComponents.RedGreenBlueAlpha, fs);
        return new TextureOpResponse
        {
            OutputPath = pngPath,
            Textures = new() { Info(t) },
            DataUrl = "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(pngPath)),
        };
    }

    /// <summary>Convert any StbImageSharp-supported image (PNG, JPG, BMP, TGA) to a PNG file + data URL.</summary>
    public static TextureOpResponse ImageToPng(string imagePath, string pngPath)
    {
        var img = LoadImage(imagePath);
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(pngPath))!);
        using (var fs = File.Create(pngPath))
            new ImageWriter().WritePng(img.Pixels, img.Width, img.Height, StbImageWriteSharp.ColorComponents.RedGreenBlueAlpha, fs);
        return new TextureOpResponse
        {
            OutputPath = pngPath,
            DataUrl = "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(pngPath)),
        };
    }

    /// <summary>
    /// Replace only the diffuse texture in an existing .ytd with an edited image, preserving
    /// any normal/specular/palette maps that share the dictionary.
    /// </summary>
    public static TextureOpResponse ReplaceTextureInYtd(string originalYtd, string imagePath, string output, int maxDim, string formatHint = "bc7")
    {
        if (!File.Exists(originalYtd))
            return ImageToYtd(imagePath, output, "diffuse", formatHint, maxDim);

        var ytd = new YtdFile();
        ytd.Load(File.ReadAllBytes(originalYtd));
        var items = ytd.TextureDict?.Textures?.data_items;
        var target = SelectDiffuse(items);
        if (items == null || target == null)
            return ImageToYtd(imagePath, output, "diffuse", formatHint, maxDim);

        var img = LoadImage(imagePath);
        int cap = maxDim > 0 ? maxDim : Math.Max(4, Math.Max((int)target.Width, (int)target.Height));
        int w = CeilPow2(img.Width), h = CeilPow2(img.Height);
        while (w > cap || h > cap) { w = Math.Max(4, w / 2); h = Math.Max(4, h / 2); }
        var sized = (w != img.Width || h != img.Height) ? Resize(img, w, h) : img;
        var replacement = Encode(sized, target.Name ?? "diffuse", ParseFormat(formatHint, sized));

        var rebuilt = new List<Texture>(items.Length);
        bool replaced = false;
        foreach (var t in items)
        {
            if (!replaced && ReferenceEquals(t, target))
            {
                rebuilt.Add(replacement);
                replaced = true;
            }
            else
            {
                rebuilt.Add(t);
            }
        }
        if (!replaced) rebuilt.Add(replacement);

        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        File.WriteAllBytes(output, SaveYtd(rebuilt));
        return new TextureOpResponse { OutputPath = output, Textures = rebuilt.Select(Info).ToList() };
    }
}
