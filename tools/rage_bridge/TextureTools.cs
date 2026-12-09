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

    private static bool HasAlpha(Rgba img)
    {
        for (int i = 3; i < img.Pixels.Length; i += 4)
            if (img.Pixels[i] < 250) return true;
        return false;
    }

    private static CompressionFormat PickFormat(TextureFormat? original, Rgba img) => original switch
    {
        TextureFormat.D3DFMT_DXT1 => HasAlpha(img) ? CompressionFormat.Bc3 : CompressionFormat.Bc1,
        TextureFormat.D3DFMT_BC7 => CompressionFormat.Bc7,
        TextureFormat.D3DFMT_ATI2 => CompressionFormat.Bc5,
        TextureFormat.D3DFMT_ATI1 => CompressionFormat.Bc4,
        _ => CompressionFormat.Bc3,
    };

    /// <summary>Encode RGBA to a BCn texture with a full mip chain and wrap it as a CodeWalker Texture.</summary>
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
    /// power-of-two sizes) and regenerate mipmaps. The input file is not modified.
    /// </summary>
    public static TextureOpResponse OptimizeYtd(string input, string output, int maxDim)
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
            while (w > maxDim || h > maxDim) { w = Math.Max(4, w / 2); h = Math.Max(4, h / 2); }
            var resized = (w != img.Width || h != img.Height) ? Resize(img, w, h) : img;
            rebuilt.Add(Encode(resized, t.Name ?? "texture", PickFormat(t.Format, resized)));
        }

        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        File.WriteAllBytes(output, SaveYtd(rebuilt));
        return new TextureOpResponse { OutputPath = output, Textures = rebuilt.Select(Info).ToList() };
    }

    /// <summary>Load a PNG/JPG/BMP/TGA file to RGBA8.</summary>
    public static Rgba LoadImage(string path)
    {
        using var fs = File.OpenRead(path);
        var img = ImageResult.FromStream(fs, StbImageSharp.ColorComponents.RedGreenBlueAlpha);
        return new Rgba(img.Data, img.Width, img.Height);
    }

    /// <summary>
    /// Build a single-texture .ytd from an image. The image is fitted to power-of-two
    /// dimensions (at most maxDim). `formatHint` is "bc1", "bc3", "bc7" or "auto".
    /// </summary>
    public static TextureOpResponse ImageToYtd(string imagePath, string output, string textureName, string formatHint, int maxDim)
    {
        var img = LoadImage(imagePath);
        int w = CeilPow2(img.Width), h = CeilPow2(img.Height);
        while (w > maxDim || h > maxDim) { w = Math.Max(4, w / 2); h = Math.Max(4, h / 2); }
        var sized = (w != img.Width || h != img.Height) ? Resize(img, w, h) : img;
        var format = formatHint switch
        {
            "bc1" => HasAlpha(sized) ? CompressionFormat.Bc3 : CompressionFormat.Bc1,
            "bc7" => CompressionFormat.Bc7,
            "bc3" => CompressionFormat.Bc3,
            _ => HasAlpha(sized) ? CompressionFormat.Bc3 : CompressionFormat.Bc1,
        };
        var tex = Encode(sized, textureName, format);
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        File.WriteAllBytes(output, SaveYtd(new List<Texture> { tex }));
        return new TextureOpResponse { OutputPath = output, Textures = new() { Info(tex) } };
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
            !(t.Name?.Contains("bump", StringComparison.OrdinalIgnoreCase) ?? false) &&
            !(t.Name?.Contains("spec", StringComparison.OrdinalIgnoreCase) ?? false) &&
            !(t.Name?.Contains("palette", StringComparison.OrdinalIgnoreCase) ?? false));

        return tex ?? items.OrderByDescending(t => t.Width * t.Height).FirstOrDefault();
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
    public static TextureOpResponse ReplaceTextureInYtd(string originalYtd, string imagePath, string output, int maxDim)
    {
        if (!File.Exists(originalYtd))
            return ImageToYtd(imagePath, output, "diffuse", "auto", maxDim);

        var ytd = new YtdFile();
        ytd.Load(File.ReadAllBytes(originalYtd));
        var items = ytd.TextureDict?.Textures?.data_items;
        var target = SelectDiffuse(items);
        if (items == null || target == null)
            return ImageToYtd(imagePath, output, "diffuse", "auto", maxDim);

        var img = LoadImage(imagePath);
        int cap = maxDim > 0 ? maxDim : Math.Max(4, Math.Max((int)target.Width, (int)target.Height));
        int w = CeilPow2(img.Width), h = CeilPow2(img.Height);
        while (w > cap || h > cap) { w = Math.Max(4, w / 2); h = Math.Max(4, h / 2); }
        var sized = (w != img.Width || h != img.Height) ? Resize(img, w, h) : img;
        var replacement = Encode(sized, target.Name ?? "diffuse", PickFormat(target.Format, sized));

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
