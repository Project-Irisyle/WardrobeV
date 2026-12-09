using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Serialization;
using CodeWalker.GameFiles;
using CodeWalker.Utils;
using StbImageWriteSharp;

namespace RageBridge;

public class MeshPart
{
    [JsonPropertyName("name")]
    public string Name { get; set; } = "";

    [JsonPropertyName("partType")]
    public string PartType { get; set; } = ""; // head, uppr, lowr, feet, clothing

    [JsonPropertyName("positions")]
    public float[] Positions { get; set; } = Array.Empty<float>();

    [JsonPropertyName("normals")]
    public float[] Normals { get; set; } = Array.Empty<float>();

    [JsonPropertyName("uvs")]
    public float[] Uvs { get; set; } = Array.Empty<float>();

    [JsonPropertyName("indices")]
    public int[] Indices { get; set; } = Array.Empty<int>();

    [JsonPropertyName("texturePath")]
    public string? TexturePath { get; set; }

    [JsonPropertyName("textureDataUrl")]
    public string? TextureDataUrl { get; set; }

    [JsonPropertyName("normalDataUrl")]
    public string? NormalDataUrl { get; set; }

    [JsonPropertyName("specularDataUrl")]
    public string? SpecularDataUrl { get; set; }
}

public class BridgeResponse
{
    [JsonPropertyName("status")]
    public string Status { get; set; } = "ok";

    [JsonPropertyName("error")]
    public string? Error { get; set; }

    [JsonPropertyName("parts")]
    public List<MeshPart> Parts { get; set; } = new();

    // Fingerprint of the source files the cached response was built from.
    [JsonPropertyName("sourceStamp")]
    public string? SourceStamp { get; set; }
}

public class YtdTextureInfo
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("width")] public int Width { get; set; }
    [JsonPropertyName("height")] public int Height { get; set; }
    [JsonPropertyName("mip_levels")] public int MipLevels { get; set; }
    [JsonPropertyName("format")] public string Format { get; set; } = "";
}

public class YtdInspectResponse
{
    [JsonPropertyName("status")] public string Status { get; set; } = "ok";
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("textures")] public List<YtdTextureInfo> Textures { get; set; } = new();
}

public class Program
{
    public static int Main(string[] args)
    {
        if (args.Length == 0)
        {
            Console.WriteLine(JsonSerializer.Serialize(new BridgeResponse { Status = "error", Error = "No command specified. Usage: rage_bridge <export-base-ped|export-drawable|build-pack|inspect-ytd> [args...]" }));
            return 1;
        }

        string cmd = args[0].ToLowerInvariant();
        try
        {
            if (cmd == "export-base-ped")
            {
                string gender = args.Length > 1 ? args[1] : "mp_m_freemode_01";
                if (gender != "mp_m_freemode_01" && gender != "mp_f_freemode_01")
                {
                    gender = gender.Contains("f", StringComparison.OrdinalIgnoreCase) ? "mp_f_freemode_01" : "mp_m_freemode_01";
                }

                var resp = ExportBasePed(gender);
                Console.WriteLine(JsonSerializer.Serialize(resp));
                return resp.Status == "ok" ? 0 : 1;
            }
            else if (cmd == "export-drawable")
            {
                if (args.Length < 2)
                {
                    Console.WriteLine(JsonSerializer.Serialize(new BridgeResponse { Status = "error", Error = "Missing ydd path" }));
                    return 1;
                }
                string yddPath = args[1];
                string? ytdPath = args.Length > 2 && !string.IsNullOrWhiteSpace(args[2]) && args[2] != "none" ? args[2] : null;

                var resp = ExportDrawable(yddPath, ytdPath);
                Console.WriteLine(JsonSerializer.Serialize(resp));
                return resp.Status == "ok" ? 0 : 1;
            }
            else if (cmd == "build-pack")
            {
                if (args.Length < 2)
                {
                    Console.WriteLine(JsonSerializer.Serialize(new BuildPackResponse { Status = "error", Error = "Missing request file path" }));
                    return 1;
                }
                var req = JsonSerializer.Deserialize<BuildPackRequest>(File.ReadAllText(args[1]));
                var resp = req == null
                    ? new BuildPackResponse { Status = "error", Error = "Invalid build request" }
                    : PackBuilder.Build(req);
                Console.WriteLine(JsonSerializer.Serialize(resp));
                return resp.Status == "ok" ? 0 : 1;
            }
            else if (cmd == "inspect-ytds")
            {
                // Batch: one result per path, in order. Errors are per file.
                var results = args.Skip(1).Select(p =>
                {
                    try { return InspectYtd(p); }
                    catch (Exception e) { return new YtdInspectResponse { Status = "error", Error = e.Message }; }
                }).ToList();
                Console.WriteLine(JsonSerializer.Serialize(results));
                return 0;
            }
            else if (cmd == "ytd-unpack")
            {
                // ytd-unpack <in.ytd> <outDir>
                UnpackResponse resp;
                try { resp = YtdPacking.Unpack(args[1], args[2]); }
                catch (Exception e) { resp = new UnpackResponse { Status = "error", Error = e.Message }; }
                Console.WriteLine(JsonSerializer.Serialize(resp));
                return resp.Status == "ok" ? 0 : 1;
            }
            else if (cmd == "ytd-pack")
            {
                // ytd-pack <out.ytd> <entries.json>
                TextureOpResponse resp;
                try { resp = YtdPacking.Pack(args[1], args[2]); }
                catch (Exception e) { resp = new TextureOpResponse { Status = "error", Error = e.Message }; }
                Console.WriteLine(JsonSerializer.Serialize(resp));
                return resp.Status == "ok" ? 0 : 1;
            }
            else if (cmd == "optimize-ytd" || cmd == "convert-ytd" || cmd == "image-to-ytd" || cmd == "ytd-to-png" || cmd == "image-to-png" || cmd == "replace-ytd-texture")
            {
                TextureOpResponse resp;
                try
                {
                    resp = cmd switch
                    {
                        // optimize-ytd <in.ytd> <out.ytd> <maxDim> [format=bc7]
                        "optimize-ytd" => TextureTools.OptimizeYtd(args[1], args[2], int.Parse(args[3]), args.Length > 4 ? args[4] : "bc7"),
                        // convert-ytd <in.ytd> <out.ytd> <format>
                        "convert-ytd" => TextureTools.ConvertYtd(args[1], args[2], args[3]),
                        // image-to-ytd <image> <out.ytd> <textureName> <format> <maxDim>
                        "image-to-ytd" => TextureTools.ImageToYtd(args[1], args[2], args[3], args[4], int.Parse(args[5])),
                        // replace-ytd-texture <orig.ytd> <image> <out.ytd> <maxDim> [format=bc7]
                        "replace-ytd-texture" => TextureTools.ReplaceTextureInYtd(args[1], args[2], args[3], int.Parse(args[4]), args.Length > 5 ? args[5] : "bc7"),
                        // image-to-png <image> <out.png>
                        "image-to-png" => TextureTools.ImageToPng(args[1], args[2]),
                        // ytd-to-png <in.ytd> <out.png>
                        _ => TextureTools.YtdToPng(args[1], args[2]),
                    };
                }
                catch (Exception e)
                {
                    resp = new TextureOpResponse { Status = "error", Error = e.Message };
                }
                Console.WriteLine(JsonSerializer.Serialize(resp));
                return resp.Status == "ok" ? 0 : 1;
            }
            else if (cmd == "inspect-ytd")
            {
                if (args.Length < 2)
                {
                    Console.WriteLine(JsonSerializer.Serialize(new YtdInspectResponse { Status = "error", Error = "Missing ytd path" }));
                    return 1;
                }
                var resp = InspectYtd(args[1]);
                Console.WriteLine(JsonSerializer.Serialize(resp));
                return resp.Status == "ok" ? 0 : 1;
            }
            else
            {
                Console.WriteLine(JsonSerializer.Serialize(new BridgeResponse { Status = "error", Error = $"Unknown command: {cmd}" }));
                return 1;
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine(JsonSerializer.Serialize(new BridgeResponse { Status = "error", Error = ex.ToString() }));
            return 1;
        }
    }

    private static string ResolveAppDataRoot()
    {
        string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string wv = Path.Combine(localAppData, "WardrobeV");
        string legacy = Path.Combine(localAppData, "OpenClothStudio");
        if (!Directory.Exists(Path.Combine(wv, "base_ped")) && Directory.Exists(Path.Combine(legacy, "base_ped")))
            return legacy;
        return wv;
    }

    private static BridgeResponse ExportBasePed(string gender)
    {
        string appRoot = ResolveAppDataRoot();
        string basePedDir = Path.Combine(appRoot, "base_ped", gender);
        string cacheDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WardrobeV", "cache", gender);
        Directory.CreateDirectory(cacheDir);

        string cacheFile = Path.Combine(cacheDir, "base_ped_v2.json");
        string stamp = Directory.Exists(basePedDir) ? DirectoryStamp(basePedDir) : "";
        if (File.Exists(cacheFile))
        {
            try
            {
                string cachedJson = File.ReadAllText(cacheFile);
                var cached = JsonSerializer.Deserialize<BridgeResponse>(cachedJson);
                if (cached != null && cached.Parts.Count > 0 && cached.SourceStamp == stamp)
                {
                    return cached;
                }
            }
            catch
            {
                // Re-export if corrupted
            }
        }

        if (!Directory.Exists(basePedDir))
        {
            return new BridgeResponse { Status = "error", Error = $"Base ped directory not found: {basePedDir}" };
        }

        string upprYdd = File.Exists(Path.Combine(basePedDir, "uppr_015_r.ydd")) ? "uppr_015_r.ydd" : "uppr_000_r.ydd";
        string upprYtdPattern = upprYdd.Contains("015") ? "uppr_diff_015_*" : "uppr_diff_*";

        string lowrYdd = File.Exists(Path.Combine(basePedDir, "lowr_015_r.ydd")) ? "lowr_015_r.ydd" : "lowr_000_r.ydd";
        string lowrYtdPattern = lowrYdd.Contains("015") ? "lowr_diff_015_*" : "lowr_diff_*";

        string feetYdd = File.Exists(Path.Combine(basePedDir, "feet_000_u.ydd")) ? "feet_000_u.ydd" : (File.Exists(Path.Combine(basePedDir, "feet_000_r.ydd")) ? "feet_000_r.ydd" : "feet_000_u.ydd");

        var partsConfig = new (string yddFile, string partType, string ytdPattern)[]
        {
            ("head_000_r.ydd", "head", "head_diff_*"),
            (upprYdd, "uppr", upprYtdPattern),
            (lowrYdd, "lowr", lowrYtdPattern),
            (feetYdd, "feet", "feet_diff_*")
        };

        var resp = new BridgeResponse { Status = "ok" };

        foreach (var (yddName, partType, ytdPattern) in partsConfig)
        {
            string yddPath = Path.Combine(basePedDir, yddName);
            if (!File.Exists(yddPath)) continue;

            string? texturePath = null;
            string? textureDataUrl = null;
            // Find diffuse YTD
            var matchingYtds = Directory.GetFiles(basePedDir, ytdPattern + ".ytd");
            if (matchingYtds.Length > 0)
            {
                string ytdPath = matchingYtds[0];
                string outPng = CachedPngPath(cacheDir, ytdPath);
                if (TryExtractYtdToPng(ytdPath, outPng, out var dataUrl))
                {
                    texturePath = outPng;
                    textureDataUrl = dataUrl;
                }
            }

            var part = ExtractMeshFromYdd(File.ReadAllBytes(yddPath), yddName, partType, texturePath, textureDataUrl, cacheDir, yddPath, matchingYtds.Length > 0 ? matchingYtds[0] : null);
            if (part != null)
            {
                resp.Parts.Add(part);
            }
        }

        if (resp.Parts.Count == 0)
        {
            return new BridgeResponse { Status = "error", Error = "No base ped drawables found" };
        }

        // Cache result
        resp.SourceStamp = stamp;
        try
        {
            File.WriteAllText(cacheFile, JsonSerializer.Serialize(resp));
        }
        catch { }

        return resp;
    }

    private static BridgeResponse ExportDrawable(string yddPath, string? ytdPath)
    {
        if (!File.Exists(yddPath))
        {
            return new BridgeResponse { Status = "error", Error = $"YDD file not found: {yddPath}" };
        }

        string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string cacheDir = Path.Combine(localAppData, "WardrobeV", "cache", "drawables");
        Directory.CreateDirectory(cacheDir);

        string fileNameNoExt = Path.GetFileNameWithoutExtension(yddPath);
        string? texturePath = null;
        string? textureDataUrl = null;

        if (!string.IsNullOrEmpty(ytdPath) && File.Exists(ytdPath))
        {
            string outPng = CachedPngPath(cacheDir, ytdPath);
            if (TryExtractYtdToPng(ytdPath, outPng, out var dataUrl))
            {
                texturePath = outPng;
                textureDataUrl = dataUrl;
            }
        }

        var part = ExtractMeshFromYdd(File.ReadAllBytes(yddPath), fileNameNoExt, "clothing", texturePath, textureDataUrl, cacheDir, yddPath, ytdPath);
        if (part == null)
        {
            return new BridgeResponse { Status = "error", Error = "Failed to extract geometry from YDD" };
        }

        var resp = new BridgeResponse { Status = "ok" };
        resp.Parts.Add(part);
        return resp;
    }

    /// <summary>Cache file name unique to the YTD's full path, size and modification time.</summary>
    private static string CachedPngPath(string cacheDir, string ytdPath)
    {
        var fi = new FileInfo(ytdPath);
        string key = $"{Path.GetFullPath(ytdPath).ToLowerInvariant()}|{fi.Length}|{fi.LastWriteTimeUtc.Ticks}";
        byte[] hash = System.Security.Cryptography.SHA1.HashData(System.Text.Encoding.UTF8.GetBytes(key));
        string shortHash = Convert.ToHexString(hash, 0, 8).ToLowerInvariant();
        return Path.Combine(cacheDir, $"{Path.GetFileNameWithoutExtension(ytdPath)}_{shortHash}.png");
    }

    private static string DirectoryStamp(string dir)
    {
        var files = Directory.GetFiles(dir);
        long latest = files.Length == 0 ? 0 : files.Max(f => File.GetLastWriteTimeUtc(f).Ticks);
        return $"{files.Length}:{latest}";
    }

    private static YtdInspectResponse InspectYtd(string ytdPath)
    {
        if (!File.Exists(ytdPath))
            return new YtdInspectResponse { Status = "error", Error = $"YTD file not found: {ytdPath}" };

        var ytd = new YtdFile();
        ytd.Load(File.ReadAllBytes(ytdPath));
        var items = ytd.TextureDict?.Textures?.data_items;
        var resp = new YtdInspectResponse();
        if (items == null) return resp;

        foreach (var t in items)
        {
            resp.Textures.Add(new YtdTextureInfo
            {
                Name = t.Name ?? "",
                Width = t.Width,
                Height = t.Height,
                MipLevels = t.Levels,
                Format = t.Format.ToString(),
            });
        }
        return resp;
    }

    private static bool TryExtractYtdToPng(string ytdPath, string outPngPath, out string? dataUrl)
    {
        dataUrl = null;
        try
        {
            if (File.Exists(outPngPath) && new FileInfo(outPngPath).Length > 0)
            {
                byte[] pngBytes = File.ReadAllBytes(outPngPath);
                dataUrl = "data:image/png;base64," + Convert.ToBase64String(pngBytes);
                return true;
            }

            var ytd = new YtdFile();
            ytd.Load(File.ReadAllBytes(ytdPath));
            var tex = TextureTools.SelectDiffuse(ytd.TextureDict?.Textures?.data_items);
            if (tex == null) return false;

            var decoded = TextureTools.Decode(tex);
            if (decoded == null) return false;

            using (var stream = File.Create(outPngPath))
            {
                var writer = new ImageWriter();
                writer.WritePng(decoded.Pixels, decoded.Width, decoded.Height, ColorComponents.RedGreenBlueAlpha, stream);
            }

            byte[] savedBytes = File.ReadAllBytes(outPngPath);
            dataUrl = "data:image/png;base64," + Convert.ToBase64String(savedBytes);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static string? EncodeRgbaCached(string cacheDir, string keySource, string tag, Func<TextureTools.Rgba?> decodeFn)
    {
        try
        {
            var fi = File.Exists(keySource) ? new FileInfo(keySource) : null;
            string key = $"{keySource.ToLowerInvariant()}|{tag}|{fi?.Length ?? 0}|{fi?.LastWriteTimeUtc.Ticks ?? 0}";
            byte[] hash = System.Security.Cryptography.SHA1.HashData(System.Text.Encoding.UTF8.GetBytes(key));
            string shortHash = Convert.ToHexString(hash, 0, 8).ToLowerInvariant();
            string outPng = Path.Combine(cacheDir, $"{tag}_{shortHash}.png");

            if (File.Exists(outPng) && new FileInfo(outPng).Length > 0)
            {
                return "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(outPng));
            }
            var rgba = decodeFn();
            if (rgba == null) return null;
            using (var stream = File.Create(outPng))
            {
                new ImageWriter().WritePng(rgba.Pixels, rgba.Width, rgba.Height, ColorComponents.RedGreenBlueAlpha, stream);
            }
            return "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(outPng));
        }
        catch
        {
            return null;
        }
    }

    private static (float x, float y, float z, bool valid) ReadVec3(byte[] vbytes, int off, VertexComponentType type)
    {
        switch (type)
        {
            case VertexComponentType.Float3:
            case VertexComponentType.Float4:
                return (
                    BitConverter.ToSingle(vbytes, off),
                    BitConverter.ToSingle(vbytes, off + 4),
                    BitConverter.ToSingle(vbytes, off + 8),
                    true
                );
            case VertexComponentType.Half4:
                return (
                    (float)BitConverter.UInt16BitsToHalf(BitConverter.ToUInt16(vbytes, off)),
                    (float)BitConverter.UInt16BitsToHalf(BitConverter.ToUInt16(vbytes, off + 2)),
                    (float)BitConverter.UInt16BitsToHalf(BitConverter.ToUInt16(vbytes, off + 4)),
                    true
                );
            case VertexComponentType.RGBA8SNorm:
                return (
                    (sbyte)vbytes[off] / 127f,
                    (sbyte)vbytes[off + 1] / 127f,
                    (sbyte)vbytes[off + 2] / 127f,
                    true
                );
            case VertexComponentType.Colour:
            case VertexComponentType.UByte4:
                return (
                    vbytes[off] / 127.5f - 1f,
                    vbytes[off + 1] / 127.5f - 1f,
                    vbytes[off + 2] / 127.5f - 1f,
                    true
                );
            default:
                return (0f, 0f, 1f, false);
        }
    }

    private static MeshPart? ExtractMeshFromYdd(
        byte[] data,
        string name,
        string partType,
        string? texturePath,
        string? textureDataUrl,
        string cacheDir,
        string yddSourcePath,
        string? ytdSourcePath)
    {
        var ydd = new YddFile();
        ydd.Load(data);
        if (ydd.Drawables == null || ydd.Drawables.Length == 0) return null;

        var d = ydd.Drawables[0];
        var models = (d.DrawableModels?.High is { Length: > 0 } high) ? high
            : (d.DrawableModels?.Med is { Length: > 0 } med) ? med
            : d.AllModels;
        if (models == null || models.Length == 0) return null;

        // Extract embedded normal/specular (and fallback diffuse) maps from the YDD's ShaderGroup TextureDictionary.
        var embeddedItems = d.ShaderGroup?.TextureDictionary?.Textures?.data_items;
        Texture[]? ytdItems = null;
        if (!string.IsNullOrEmpty(ytdSourcePath) && File.Exists(ytdSourcePath))
        {
            try
            {
                var ytd = new YtdFile();
                ytd.Load(File.ReadAllBytes(ytdSourcePath));
                ytdItems = ytd.TextureDict?.Textures?.data_items;
            }
            catch { }
        }

        if (string.IsNullOrEmpty(textureDataUrl) && embeddedItems != null)
        {
            var embDiff = TextureTools.SelectDiffuse(embeddedItems);
            if (embDiff != null)
                textureDataUrl = EncodeRgbaCached(cacheDir, yddSourcePath, $"emb_diff_{embDiff.Name}", () => TextureTools.Decode(embDiff));
        }

        string? normalDataUrl = null;
        var embNorm = TextureTools.SelectShaderTexture(d.ShaderGroup, ShaderParamNames.BumpSampler, null)
            ?? TextureTools.SelectNormal(embeddedItems);
        var normTex = embNorm
            ?? TextureTools.SelectShaderTexture(d.ShaderGroup, ShaderParamNames.BumpSampler, ytdItems)
            ?? TextureTools.SelectNormal(ytdItems);
        if (normTex != null)
        {
            var src = embNorm != null ? yddSourcePath : (ytdSourcePath ?? yddSourcePath);
            normalDataUrl = EncodeRgbaCached(cacheDir, src, $"norm_{normTex.Name}", () => TextureTools.DecodeNormalMap(normTex));
        }

        string? specularDataUrl = null;
        var embSpec = TextureTools.SelectShaderTexture(d.ShaderGroup, ShaderParamNames.SpecSampler, null)
            ?? TextureTools.SelectSpecular(embeddedItems);
        var specTex = embSpec
            ?? TextureTools.SelectShaderTexture(d.ShaderGroup, ShaderParamNames.SpecSampler, ytdItems)
            ?? TextureTools.SelectSpecular(ytdItems);
        if (specTex != null)
        {
            var src = embSpec != null ? yddSourcePath : (ytdSourcePath ?? yddSourcePath);
            specularDataUrl = EncodeRgbaCached(cacheDir, src, $"spec_{specTex.Name}", () => TextureTools.Decode(specTex));
        }

        var positions = new List<float>();
        var normals = new List<float>();
        var uvs = new List<float>();
        var indices = new List<int>();
        bool hasAnyValidNormal = false;

        int vertexBase = 0;

        foreach (var model in models)
        {
            if (model?.Geometries == null) continue;
            foreach (var g in model.Geometries)
            {
                var vb = g.VertexBuffer;
                var ib = g.IndexBuffer;
                if (vb == null || ib == null) continue;
                var decl = vb.Info;
                if (decl == null) continue;

                int posOffset = decl.GetComponentOffset((int)VertexSemantics.Position);
                if (posOffset < 0) continue;
                var posType = decl.GetComponentType((int)VertexSemantics.Position);

                int normOffset = -1;
                var normType = VertexComponentType.Nothing;
                if (((decl.Flags >> (int)VertexSemantics.Normal) & 1) == 1)
                {
                    normOffset = decl.GetComponentOffset((int)VertexSemantics.Normal);
                    normType = decl.GetComponentType((int)VertexSemantics.Normal);
                }

                int uvOffset = -1;
                var uvType = VertexComponentType.Nothing;
                if (((decl.Flags >> (int)VertexSemantics.TexCoord0) & 1) == 1)
                {
                    uvOffset = decl.GetComponentOffset((int)VertexSemantics.TexCoord0);
                    uvType = decl.GetComponentType((int)VertexSemantics.TexCoord0);
                }

                int stride = vb.VertexStride;
                byte[] vbytes = g.VertexData.VertexBytes;
                int vcount = (int)vb.VertexCount;

                for (int i = 0; i < vcount; i++)
                {
                    int baseOff = i * stride;
                    var (gx, gy, gz, _) = ReadVec3(vbytes, baseOff + posOffset, posType);

                    // GTA coords (X right, Y fwd, Z up) -> Three.js (X right, Y up, Z -fwd)
                    positions.Add(gx);
                    positions.Add(gz);
                    positions.Add(-gy);

                    if (normOffset >= 0)
                    {
                        var (gnx, gny, gnz, ok) = ReadVec3(vbytes, baseOff + normOffset, normType);
                        float tx = gnx, ty = gnz, tz = -gny;
                        float len = MathF.Sqrt(tx * tx + ty * ty + tz * tz);
                        if (ok && float.IsFinite(len) && len > 1e-5f)
                        {
                            hasAnyValidNormal = true;
                            normals.Add(tx / len);
                            normals.Add(ty / len);
                            normals.Add(tz / len);
                        }
                        else
                        {
                            normals.Add(0f); normals.Add(1f); normals.Add(0f);
                        }
                    }
                    else
                    {
                        normals.Add(0f); normals.Add(1f); normals.Add(0f);
                    }

                    if (uvOffset >= 0)
                    {
                        if (uvType == VertexComponentType.Float2)
                        {
                            float u = BitConverter.ToSingle(vbytes, baseOff + uvOffset);
                            float v = BitConverter.ToSingle(vbytes, baseOff + uvOffset + 4);
                            uvs.Add(u);
                            uvs.Add(1.0f - v);
                        }
                        else if (uvType == VertexComponentType.Half2)
                        {
                            ushort uh = BitConverter.ToUInt16(vbytes, baseOff + uvOffset);
                            ushort vh = BitConverter.ToUInt16(vbytes, baseOff + uvOffset + 2);
                            float u = (float)BitConverter.UInt16BitsToHalf(uh);
                            float v = (float)BitConverter.UInt16BitsToHalf(vh);
                            uvs.Add(u);
                            uvs.Add(1.0f - v);
                        }
                        else
                        {
                            uvs.Add(0f); uvs.Add(0f);
                        }
                    }
                    else
                    {
                        uvs.Add(0f); uvs.Add(0f);
                    }
                }

                // Indices
                for (int i = 0; i + 2 < ib.Indices.Length; i += 3)
                {
                    indices.Add(vertexBase + ib.Indices[i]);
                    indices.Add(vertexBase + ib.Indices[i + 1]);
                    indices.Add(vertexBase + ib.Indices[i + 2]);
                }

                vertexBase += vcount;
            }
        }

        return new MeshPart
        {
            Name = name,
            PartType = partType,
            Positions = positions.ToArray(),
            Normals = hasAnyValidNormal ? normals.ToArray() : Array.Empty<float>(),
            Uvs = uvs.ToArray(),
            Indices = indices.ToArray(),
            TexturePath = texturePath,
            TextureDataUrl = textureDataUrl,
            NormalDataUrl = normalDataUrl,
            SpecularDataUrl = specularDataUrl
        };
    }
}
