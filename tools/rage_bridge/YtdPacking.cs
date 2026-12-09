using System.Text.Json;
using System.Text.Json.Serialization;
using CodeWalker.GameFiles;
using CodeWalker.Utils;

namespace RageBridge;

public class UnpackedTexture
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("width")] public int Width { get; set; }
    [JsonPropertyName("height")] public int Height { get; set; }
    [JsonPropertyName("mip_levels")] public int MipLevels { get; set; }
    [JsonPropertyName("format")] public string Format { get; set; } = "";
    /// <summary>The texture shown on the ped (not a normal / specular / palette map).</summary>
    [JsonPropertyName("diffuse")] public bool Diffuse { get; set; }
    /// <summary>Mip 0 as raw RGBA8 (width x height x 4 bytes), or null when it cannot be decoded.</summary>
    [JsonPropertyName("rgba")] public string? Rgba { get; set; }
}

public class UnpackResponse
{
    [JsonPropertyName("status")] public string Status { get; set; } = "ok";
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("textures")] public List<UnpackedTexture> Textures { get; set; } = new();
}

/// <summary>One texture of a .ytd to build: kept from a .ytd, taken from a DDS, or encoded from RGBA.</summary>
public class PackEntry
{
    [JsonPropertyName("name")] public string Name { get; set; } = "texture";
    [JsonPropertyName("keep_ytd")] public string? KeepYtd { get; set; }
    [JsonPropertyName("keep_index")] public int KeepIndex { get; set; }
    [JsonPropertyName("dds")] public string? Dds { get; set; }
    [JsonPropertyName("rgba")] public string? Rgba { get; set; }
    [JsonPropertyName("width")] public int Width { get; set; }
    [JsonPropertyName("height")] public int Height { get; set; }
    [JsonPropertyName("target_width")] public int TargetWidth { get; set; }
    [JsonPropertyName("target_height")] public int TargetHeight { get; set; }
    [JsonPropertyName("format")] public string Format { get; set; } = "bc7";
}

/// <summary>
/// Split a .ytd into its textures and build one back. WardrobeV compresses with a faster
/// encoder than BCnEncoder: it unpacks here, encodes the textures it changes as DDS, and
/// packs the result, keeping untouched textures exactly as they were.
/// </summary>
public static class YtdPacking
{
    private static Texture[] Load(string path)
    {
        var ytd = new YtdFile();
        ytd.Load(File.ReadAllBytes(path));
        return ytd.TextureDict?.Textures?.data_items ?? Array.Empty<Texture>();
    }

    /// <summary>ytd-unpack: write each texture's mip 0 as `dir/&lt;index&gt;.rgba` and describe them.</summary>
    public static UnpackResponse Unpack(string input, string dir)
    {
        var items = Load(input);
        var diffuse = TextureTools.SelectDiffuse(items);
        Directory.CreateDirectory(dir);
        var resp = new UnpackResponse();
        for (int i = 0; i < items.Length; i++)
        {
            var t = items[i];
            var img = TextureTools.Decode(t);
            string? rgba = null;
            if (img != null)
            {
                rgba = Path.Combine(dir, $"{i}.rgba");
                File.WriteAllBytes(rgba, img.Pixels);
            }
            resp.Textures.Add(new UnpackedTexture
            {
                Name = t.Name ?? "texture",
                Width = img?.Width ?? t.Width,
                Height = img?.Height ?? t.Height,
                MipLevels = t.Levels,
                Format = t.Format.ToString(),
                Diffuse = ReferenceEquals(t, diffuse),
                Rgba = rgba,
            });
        }
        return resp;
    }

    /// <summary>ytd-pack: build `output` from the entries listed in the JSON file `listPath`.</summary>
    public static TextureOpResponse Pack(string output, string listPath)
    {
        var entries = JsonSerializer.Deserialize<List<PackEntry>>(File.ReadAllText(listPath))
            ?? throw new Exception("Invalid pack list");
        var kept = new Dictionary<string, Texture[]>(StringComparer.OrdinalIgnoreCase);
        var textures = new List<Texture>(entries.Count);
        foreach (var e in entries)
        {
            Texture tex;
            if (e.KeepYtd != null)
            {
                if (!kept.TryGetValue(e.KeepYtd, out var items))
                    kept[e.KeepYtd] = items = Load(e.KeepYtd);
                tex = items[e.KeepIndex];
            }
            else if (e.Dds != null)
            {
                tex = DDSIO.GetTexture(File.ReadAllBytes(e.Dds));
            }
            else if (e.Rgba != null)
            {
                var img = new TextureTools.Rgba(File.ReadAllBytes(e.Rgba), e.Width, e.Height);
                int w = e.TargetWidth > 0 ? e.TargetWidth : e.Width, h = e.TargetHeight > 0 ? e.TargetHeight : e.Height;
                var sized = (w != img.Width || h != img.Height) ? TextureTools.Resize(img, w, h) : img;
                tex = TextureTools.Encode(sized, e.Name, TextureTools.ParseFormat(e.Format, sized));
            }
            else
            {
                throw new Exception($"Nothing to pack for '{e.Name}'");
            }
            tex.Name = e.Name;
            tex.NameHash = JenkHash.GenHash(e.Name.ToLowerInvariant());
            textures.Add(tex);
        }
        if (textures.Count == 0) throw new Exception("Texture dictionary is empty");
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output))!);
        File.WriteAllBytes(output, TextureTools.SaveYtd(textures));
        return new TextureOpResponse { OutputPath = output, Textures = textures.Select(TextureTools.Info).ToList() };
    }
}
