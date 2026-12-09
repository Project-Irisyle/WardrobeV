using System.Text;
using System.Text.Json.Serialization;
using CodeWalker.GameFiles;

namespace RageBridge;

// ---------------------------------------------------------------------------
// Request / response contract with the Rust side (src-tauri/src/cloth/exporter.rs).
// Rust does all the planning (numbering, naming, splitting into addons);
// this file only turns that plan into game-readable files.
// ---------------------------------------------------------------------------

public class BuildPackRequest
{
    [JsonPropertyName("format")] public string Format { get; set; } = "fivem"; // fivem | altv | singleplayer
    [JsonPropertyName("output_dir")] public string OutputDir { get; set; } = "";
    [JsonPropertyName("resource_name")] public string ResourceName { get; set; } = "";
    [JsonPropertyName("addons")] public List<PackAddon> Addons { get; set; } = new();
    [JsonPropertyName("tattoos")] public List<PackTattoo> Tattoos { get; set; } = new();
    [JsonPropertyName("tattoo_collection")] public string TattooCollection { get; set; } = "";
    [JsonPropertyName("include_inspector")] public bool IncludeInspector { get; set; }
}

public class PackTattoo
{
    [JsonPropertyName("txd_name")] public string TxdName { get; set; } = "";
    [JsonPropertyName("label")] public string Label { get; set; } = "";
    [JsonPropertyName("image_path")] public string ImagePath { get; set; } = "";
    [JsonPropertyName("zone")] public string Zone { get; set; } = "ZONE_TORSO";
    [JsonPropertyName("genders")] public List<string> Genders { get; set; } = new();
    [JsonPropertyName("kind")] public string Kind { get; set; } = "tattoo";
    [JsonPropertyName("uv_pos")] public float[] UvPos { get; set; } = { 0.5f, 0.5f };
    [JsonPropertyName("scale")] public float[] Scale { get; set; } = { 0.3f, 0.3f };
    [JsonPropertyName("rotation")] public float Rotation { get; set; }
}

public class PackAddon
{
    [JsonPropertyName("dlc_name")] public string DlcName { get; set; } = "";
    [JsonPropertyName("drawables")] public List<PackDrawable> Drawables { get; set; } = new();
}

public class PackDrawable
{
    [JsonPropertyName("gender")] public string Gender { get; set; } = "male"; // male | female
    [JsonPropertyName("is_prop")] public bool IsProp { get; set; }
    [JsonPropertyName("type_id")] public int TypeId { get; set; }          // component id (0-11) or anchor id
    [JsonPropertyName("type_code")] public string TypeCode { get; set; } = ""; // jbib, p_head, ...
    [JsonPropertyName("number")] public int Number { get; set; }           // 0-based, contiguous per type
    [JsonPropertyName("has_skin")] public bool HasSkin { get; set; }
    [JsonPropertyName("name")] public string Name { get; set; } = "";      // jbib_000_u (no extension)
    [JsonPropertyName("ydd_path")] public string YddPath { get; set; } = "";
    [JsonPropertyName("textures")] public List<PackTexture> Textures { get; set; } = new();
    [JsonPropertyName("flags")] public uint Flags { get; set; }
    [JsonPropertyName("expression_mods")] public float[] ExpressionMods { get; set; } = new float[5];
    [JsonPropertyName("audio")] public string Audio { get; set; } = "none";
    [JsonPropertyName("render_flags")] public uint RenderFlags { get; set; }
    [JsonPropertyName("first_person_path")] public string? FirstPersonPath { get; set; }
}

public class PackTexture
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";      // jbib_diff_000_a_uni (no extension)
    [JsonPropertyName("path")] public string Path { get; set; } = "";
}

public class BuildPackResponse
{
    [JsonPropertyName("status")] public string Status { get; set; } = "ok";
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("output_path")] public string OutputPath { get; set; } = "";
    [JsonPropertyName("files_written")] public int FilesWritten { get; set; }
    [JsonPropertyName("warnings")] public List<string> Warnings { get; set; } = new();
}

public static class PackBuilder
{
    public static BuildPackResponse Build(BuildPackRequest req)
    {
        if (string.IsNullOrWhiteSpace(req.OutputDir))
            return Fail("output_dir is empty");
        if (req.Addons.All(a => a.Drawables.Count == 0) && req.Tattoos.Count == 0)
            return Fail("Nothing to export");
        foreach (var t in req.Tattoos)
            if (!File.Exists(t.ImagePath)) return Fail($"Tattoo image not found: {t.ImagePath}");

        foreach (var addon in req.Addons)
            foreach (var d in addon.Drawables)
            {
                if (!File.Exists(d.YddPath)) return Fail($"Drawable not found: {d.YddPath}");
                foreach (var t in d.Textures)
                    if (!File.Exists(t.Path)) return Fail($"Texture not found: {t.Path}");
                if (d.FirstPersonPath != null && !File.Exists(d.FirstPersonPath))
                    return Fail($"First-person model not found: {d.FirstPersonPath}");
            }

        var resp = new BuildPackResponse { OutputPath = req.OutputDir };
        Directory.CreateDirectory(req.OutputDir);

        switch (req.Format)
        {
            case "fivem": BuildFiveM(req, resp); break;
            case "altv": BuildAltV(req, resp); break;
            case "singleplayer": BuildSingleplayer(req, resp); break;
            default: return Fail($"Unknown format '{req.Format}'");
        }
        return resp;
    }

    private static BuildPackResponse Fail(string msg) => new() { Status = "error", Error = msg };

    private static readonly string[] Genders = { "male", "female" };

    private static string PedName(string gender) => gender == "female" ? "mp_f_freemode_01" : "mp_m_freemode_01";
    private static string GenderLetter(string gender) => gender == "female" ? "f" : "m";

    private static List<PackDrawable> ForGender(PackAddon addon, string gender) =>
        addon.Drawables.Where(d => d.Gender == gender).ToList();

    // ---------------------------------------------------------------- FiveM

    private static void BuildFiveM(BuildPackRequest req, BuildPackResponse resp)
    {
        var root = req.OutputDir;
        var stream = Path.Combine(root, "stream");
        if (Directory.Exists(stream)) Directory.Delete(stream, true);
        Directory.CreateDirectory(stream);
        var metaFiles = new List<string>();
        var firstPersonAssets = new List<string>();

        foreach (var addon in req.Addons)
        {
            foreach (var gender in Genders)
            {
                var drawables = ForGender(addon, gender);
                if (drawables.Count == 0) continue;
                var ped = PedName(gender);

                File.WriteAllBytes(Path.Combine(stream, $"{ped}_{addon.DlcName}.ymt"), BuildYmt(drawables, addon.DlcName));
                resp.FilesWritten++;

                var metaName = $"{ped}_{addon.DlcName}.meta";
                File.WriteAllText(Path.Combine(root, metaName), BuildShopMeta(gender, addon.DlcName), new UTF8Encoding(false));
                metaFiles.Add(metaName);
                resp.FilesWritten++;

                foreach (var d in drawables)
                {
                    var folder = Path.Combine(stream, $"[{gender}]", d.TypeCode);
                    Directory.CreateDirectory(folder);
                    var prefix = d.IsProp ? $"{ped}_p_{addon.DlcName}^" : $"{ped}_{addon.DlcName}^";
                    File.Copy(d.YddPath, Path.Combine(folder, $"{prefix}{d.Name}.ydd"), true);
                    resp.FilesWritten++;
                    if (d.FirstPersonPath != null)
                    {
                        File.Copy(d.FirstPersonPath, Path.Combine(folder, $"{prefix}{d.Name}_1.ydd"), true);
                        firstPersonAssets.Add($"{prefix}{d.Name}".Replace("^", "/"));
                        resp.FilesWritten++;
                    }
                    foreach (var t in d.Textures)
                    {
                        File.Copy(t.Path, Path.Combine(folder, $"{prefix}{t.Name}.ytd"), true);
                        resp.FilesWritten++;
                    }
                }
            }
        }

        var dataFiles = new List<(string type, string file)>();
        foreach (var f in metaFiles) dataFiles.Add(("SHOP_PED_APPAREL_META_FILE", f));

        if (firstPersonAssets.Count > 0)
        {
            var fpName = $"first_person_alternates_{req.ResourceName}.meta";
            File.WriteAllText(Path.Combine(root, fpName), BuildFirstPersonMeta(firstPersonAssets), new UTF8Encoding(false));
            dataFiles.Add(("PED_FIRST_PERSON_ALTERNATE_DATA", fpName));
            resp.FilesWritten++;
        }

        if (req.Tattoos.Count > 0)
        {
            var (overlay, shop) = WriteTattoos(req, stream, root, resp);
            dataFiles.Add(("PED_OVERLAY_FILE", overlay));
            dataFiles.Add(("TATTOO_SHOP_DLC_FILE", shop));
        }

        var clientScripts = new List<string>();
        if (req.IncludeInspector)
        {
            WriteInspector(req, root);
            clientScripts.Add("inspector/data.lua");
            clientScripts.Add("inspector/client.lua");
            resp.FilesWritten += 2;
        }

        var sb = new StringBuilder();
        sb.AppendLine("-- Generated by WardrobeV");
        sb.AppendLine();
        sb.AppendLine("fx_version 'cerulean'");
        sb.AppendLine("game 'gta5'");
        sb.AppendLine();
        sb.AppendLine("files {");
        sb.AppendLine(string.Join(",\n", dataFiles.Select(f => $"  '{f.file}'")));
        sb.AppendLine("}");
        sb.AppendLine();
        foreach (var (type, file) in dataFiles)
            sb.AppendLine($"data_file '{type}' '{file}'");
        if (clientScripts.Count > 0)
        {
            sb.AppendLine();
            sb.AppendLine("client_scripts {");
            sb.AppendLine(string.Join(",\n", clientScripts.Select(f => $"  '{f}'")));
            sb.AppendLine("}");
        }
        File.WriteAllText(Path.Combine(root, "fxmanifest.lua"), sb.ToString(), new UTF8Encoding(false));
        resp.FilesWritten++;
    }

    // ---------------------------------------------------------------- alt:V

    private static void BuildAltV(BuildPackRequest req, BuildPackResponse resp)
    {
        var root = req.OutputDir;
        var stream = Path.Combine(root, "stream");
        if (Directory.Exists(stream)) Directory.Delete(stream, true);
        Directory.CreateDirectory(stream);
        var metaFiles = new List<string>();

        foreach (var addon in req.Addons)
        {
            foreach (var gender in Genders)
            {
                var drawables = ForGender(addon, gender);
                if (drawables.Count == 0) continue;
                var ped = PedName(gender);

                // alt:V mounts folders named *.rpf as archives.
                var compRpf = Path.Combine(stream, $"{addon.DlcName}_{gender}.rpf");
                var compFolder = Path.Combine(compRpf, $"{ped}_{addon.DlcName}");
                var propFolder = Path.Combine(stream, $"{addon.DlcName}_{gender}_p.rpf", $"{ped}_p_{addon.DlcName}");
                Directory.CreateDirectory(compFolder);
                if (drawables.Any(d => d.IsProp)) Directory.CreateDirectory(propFolder);

                File.WriteAllBytes(Path.Combine(compRpf, $"{ped}_{addon.DlcName}.ymt"), BuildYmt(drawables, addon.DlcName));
                resp.FilesWritten++;

                var metaName = $"{ped}_{addon.DlcName}.meta";
                File.WriteAllText(Path.Combine(stream, metaName), BuildShopMeta(gender, addon.DlcName), new UTF8Encoding(false));
                metaFiles.Add(metaName);
                resp.FilesWritten++;

                foreach (var d in drawables)
                {
                    var folder = d.IsProp ? propFolder : compFolder;
                    File.Copy(d.YddPath, Path.Combine(folder, $"{d.Name}.ydd"), true);
                    resp.FilesWritten++;
                    if (d.FirstPersonPath != null)
                    {
                        File.Copy(d.FirstPersonPath, Path.Combine(folder, $"{d.Name}_1.ydd"), true);
                        resp.FilesWritten++;
                    }
                    foreach (var t in d.Textures)
                    {
                        File.Copy(t.Path, Path.Combine(folder, $"{t.Name}.ytd"), true);
                        resp.FilesWritten++;
                    }
                }
            }
        }

        File.WriteAllText(Path.Combine(root, "resource.toml"),
            "# Generated by WardrobeV\ntype = 'dlc'\nmain = 'stream.toml'\nclient-files = [ 'stream/*' ]\n",
            new UTF8Encoding(false));

        var st = new StringBuilder();
        st.AppendLine("# Generated by WardrobeV");
        st.AppendLine("files = [");
        st.AppendLine("  'stream/*',");
        st.AppendLine("]");
        st.AppendLine();
        st.AppendLine("[meta]");
        foreach (var f in metaFiles)
            st.AppendLine($"'stream/{f}' = 'SHOP_PED_APPAREL_META_FILE'");
        if (req.Tattoos.Count > 0)
        {
            var (overlay, shop) = WriteTattoos(req, stream, stream, resp);
            st.AppendLine($"'stream/{overlay}' = 'PED_OVERLAY_FILE'");
            st.AppendLine($"'stream/{shop}' = 'TATTOO_SHOP_DLC_FILE'");
        }
        File.WriteAllText(Path.Combine(root, "stream.toml"), st.ToString(), new UTF8Encoding(false));
        resp.FilesWritten += 2;
    }

    // ---------------------------------------------------------- Singleplayer

    private static void BuildSingleplayer(BuildPackRequest req, BuildPackResponse resp)
    {
        var root = req.OutputDir;
        var device = req.ResourceName;
        var rpfPath = Path.Combine(root, "dlc.rpf");
        if (File.Exists(rpfPath)) File.Delete(rpfPath);

        var dlc = RpfFile.CreateNew(root, "dlc.rpf", RpfEncryption.OPEN);
        var common = RpfFile.CreateDirectory(dlc.Root, "common");
        var data = RpfFile.CreateDirectory(common, "data");
        var x64 = RpfFile.CreateDirectory(dlc.Root, "x64");
        var models = RpfFile.CreateDirectory(x64, "models");
        var cdimages = RpfFile.CreateDirectory(models, "cdimages");

        var filesToEnable = new List<string>();
        var dataFiles = new StringBuilder();

        void AddDataFile(string filename, string type, bool persistent)
        {
            dataFiles.AppendLine("    <Item>");
            dataFiles.AppendLine($"      <filename>{filename}</filename>");
            dataFiles.AppendLine($"      <fileType>{type}</fileType>");
            dataFiles.AppendLine("      <overlay value=\"false\" />");
            dataFiles.AppendLine("      <disabled value=\"true\" />");
            dataFiles.AppendLine($"      <persistent value=\"{(persistent ? "true" : "false")}\" />");
            dataFiles.AppendLine("    </Item>");
            filesToEnable.Add(filename);
        }

        foreach (var addon in req.Addons)
        {
            foreach (var gender in Genders)
            {
                var drawables = ForGender(addon, gender);
                if (drawables.Count == 0) continue;
                var ped = PedName(gender);
                var dn = addon.DlcName;

                var metaName = $"{ped}_{dn}.meta";
                RpfFile.CreateFile(data, metaName, Encoding.UTF8.GetBytes(BuildShopMeta(gender, dn)));
                AddDataFile($"dlc_{device}:/common/data/{metaName}", "SHOP_PED_APPAREL_META_FILE", false);

                var compRpf = RpfFile.CreateNew(cdimages, $"{dn}_{gender}.rpf");
                RpfFile.CreateFile(compRpf.Root, $"{ped}_{dn}.ymt", BuildYmt(drawables, dn));
                var compFolder = RpfFile.CreateDirectory(compRpf.Root, $"{ped}_{dn}");
                AddDataFile($"dlc_{device}:/%PLATFORM%/models/cdimages/{dn}_{gender}.rpf", "RPF_FILE", true);

                RpfDirectoryEntry? propFolder = null;
                if (drawables.Any(d => d.IsProp))
                {
                    var propRpf = RpfFile.CreateNew(cdimages, $"{dn}_{gender}_p.rpf");
                    propFolder = RpfFile.CreateDirectory(propRpf.Root, $"{ped}_p_{dn}");
                    AddDataFile($"dlc_{device}:/%PLATFORM%/models/cdimages/{dn}_{gender}_p.rpf", "RPF_FILE", true);
                }

                foreach (var d in drawables)
                {
                    var folder = d.IsProp ? propFolder! : compFolder;
                    RpfFile.CreateFile(folder, $"{d.Name}.ydd", File.ReadAllBytes(d.YddPath));
                    resp.FilesWritten++;
                    if (d.FirstPersonPath != null)
                    {
                        RpfFile.CreateFile(folder, $"{d.Name}_1.ydd", File.ReadAllBytes(d.FirstPersonPath));
                        resp.FilesWritten++;
                    }
                    foreach (var t in d.Textures)
                    {
                        RpfFile.CreateFile(folder, $"{t.Name}.ytd", File.ReadAllBytes(t.Path));
                        resp.FilesWritten++;
                    }
                }
            }
        }

        var changeSet = $"{device.ToUpperInvariant()}_GEN";

        var content = new StringBuilder();
        content.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        content.AppendLine("<CDataFileMgr__ContentsOfDataFileXml>");
        content.AppendLine("  <disabledFiles />");
        content.AppendLine("  <includedXmlFiles />");
        content.AppendLine("  <includedDataFiles />");
        content.AppendLine("  <dataFiles>");
        content.Append(dataFiles);
        content.AppendLine("  </dataFiles>");
        content.AppendLine("  <contentChangeSets>");
        content.AppendLine("    <Item>");
        content.AppendLine($"      <changeSetName>{changeSet}</changeSetName>");
        content.AppendLine("      <mapChangeSetData />");
        content.AppendLine("      <filesToInvalidate />");
        content.AppendLine("      <filesToDisable />");
        content.AppendLine("      <filesToEnable>");
        foreach (var f in filesToEnable) content.AppendLine($"        <Item>{f}</Item>");
        content.AppendLine("      </filesToEnable>");
        content.AppendLine("      <txdToLoad />");
        content.AppendLine("      <txdToUnload />");
        content.AppendLine("      <residentResources />");
        content.AppendLine("      <unregisterResources />");
        content.AppendLine("      <requiresLoadingScreen value=\"false\" />");
        content.AppendLine("    </Item>");
        content.AppendLine("  </contentChangeSets>");
        content.AppendLine("  <patchFiles />");
        content.AppendLine("</CDataFileMgr__ContentsOfDataFileXml>");
        RpfFile.CreateFile(dlc.Root, "content.xml", Encoding.UTF8.GetBytes(content.ToString()));

        var setup = new StringBuilder();
        setup.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        setup.AppendLine("<SSetupData>");
        setup.AppendLine($"  <deviceName>dlc_{device}</deviceName>");
        setup.AppendLine("  <datFile>content.xml</datFile>");
        setup.AppendLine($"  <timeStamp>{DateTimeOffset.UtcNow:dd/MM/yyyy HH:mm:ss}</timeStamp>");
        setup.AppendLine($"  <nameHash>{device}</nameHash>");
        setup.AppendLine("  <contentChangeSets />");
        setup.AppendLine("  <contentChangeSetGroups>");
        setup.AppendLine("    <Item>");
        setup.AppendLine("      <NameHash>GROUP_STARTUP</NameHash>");
        setup.AppendLine("      <ContentChangeSets>");
        setup.AppendLine($"        <Item>{changeSet}</Item>");
        setup.AppendLine("      </ContentChangeSets>");
        setup.AppendLine("    </Item>");
        setup.AppendLine("  </contentChangeSetGroups>");
        setup.AppendLine("  <startupScript />");
        setup.AppendLine("  <scriptCallstackSize value=\"0\" />");
        setup.AppendLine("  <type>EXTRACONTENT_COMPAT_PACK</type>");
        setup.AppendLine("  <order value=\"999\" />");
        setup.AppendLine("  <minorOrder value=\"0\" />");
        setup.AppendLine("  <isLevelPack value=\"false\" />");
        setup.AppendLine("  <dependencyPackHash />");
        setup.AppendLine("  <requiredVersion />");
        setup.AppendLine("  <subPackCount value=\"0\" />");
        setup.AppendLine("</SSetupData>");
        RpfFile.CreateFile(dlc.Root, "setup2.xml", Encoding.UTF8.GetBytes(setup.ToString()));

        resp.OutputPath = rpfPath;
        resp.FilesWritten += 3;
        resp.Warnings.Add($"Copy dlc.rpf to mods/update/x64/dlcpacks/{device}/ and add 'dlcpacks:/{device}/' to dlclist.xml.");
    }

    // ------------------------------------------------------------ Metadata

    private static float[] Mods(float[]? m)
    {
        var r = new float[5];
        if (m != null) Array.Copy(m, r, Math.Min(5, m.Length));
        return r;
    }

    private static MetaHash AudioHash(string? audio) =>
        JenkHash.GenHash(string.IsNullOrWhiteSpace(audio) ? "none" : audio.Trim().ToLowerInvariant());

    /// <summary>
    /// CPedPropMetaData.expressionMods is really float[5] at byte offset 4 (CodeWalker's
    /// structure info says so), but its C# struct exposes 5 bytes followed by padding fields.
    /// Spread the 20 float bytes over those fields so the binary layout is correct.
    /// </summary>
    private static void SetPropExpressionMods(ref CPedPropMetaData p, float[] mods)
    {
        var b = new byte[20];
        for (int i = 0; i < 5; i++) BitConverter.GetBytes(mods[i]).CopyTo(b, i * 4);
        p.expressionMods = new ArrayOfBytes5 { b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3], b4 = b[4] };
        p.Unused0 = b[5];
        p.Unused1 = BitConverter.ToUInt16(b, 6);
        p.Unused2 = BitConverter.ToUInt32(b, 8);
        p.Unused3 = BitConverter.ToUInt32(b, 12);
        p.Unused4 = BitConverter.ToUInt32(b, 16);
    }

    private static string BuildFirstPersonMeta(List<string> assets)
    {
        var sb = new StringBuilder();
        sb.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        sb.AppendLine("<FirstPersonAlternateData>");
        sb.AppendLine("    <alternates>");
        foreach (var a in assets)
        {
            sb.AppendLine("        <Item>");
            sb.AppendLine($"            <assetName>{a}</assetName>");
            sb.AppendLine("            <alternate value=\"1\" />");
            sb.AppendLine("        </Item>");
        }
        sb.AppendLine("    </alternates>");
        sb.AppendLine("</FirstPersonAlternateData>");
        return sb.ToString();
    }

    private static string F(float v) => v.ToString("0.000000", System.Globalization.CultureInfo.InvariantCulture);

    private static string ShopZone(string zone) => zone switch
    {
        "ZONE_HEAD" => "PDZ_HEAD",
        "ZONE_LEFT_ARM" => "PDZ_LEFT_ARM",
        "ZONE_RIGHT_ARM" => "PDZ_RIGHT_ARM",
        "ZONE_LEFT_LEG" => "PDZ_LEFT_LEG",
        "ZONE_RIGHT_LEG" => "PDZ_RIGHT_LEG",
        _ => "PDZ_TORSO",
    };

    /// <summary>
    /// Tattoo textures (one .ytd per design, texture named like the dictionary), the
    /// `&lt;collection&gt;.xml` PedDecorationCollection and a matching shop_tattoo meta.
    /// Returns the overlay and shop file names (relative to metaDir).
    /// </summary>
    private static (string overlay, string shop) WriteTattoos(BuildPackRequest req, string streamDir, string metaDir, BuildPackResponse resp)
    {
        var collection = req.TattooCollection;
        var presets = new StringBuilder();
        var shopItems = new StringBuilder();
        int id = (int)(JenkHash.GenHash(collection) % 50000) + 100000;

        foreach (var t in req.Tattoos)
        {
            var ytdPath = Path.Combine(streamDir, $"{t.TxdName}.ytd");
            if (t.ImagePath.EndsWith(".ytd", StringComparison.OrdinalIgnoreCase))
            {
                var tmpPng = Path.Combine(Path.GetTempPath(), $"{t.TxdName}_{Guid.NewGuid():N}.png");
                try
                {
                    TextureTools.YtdToPng(t.ImagePath, tmpPng);
                    TextureTools.ImageToYtd(tmpPng, ytdPath, t.TxdName, "bc3", 1024);
                }
                finally
                {
                    if (File.Exists(tmpPng)) File.Delete(tmpPng);
                }
            }
            else
            {
                TextureTools.ImageToYtd(t.ImagePath, ytdPath, t.TxdName, "bc3", 1024);
            }
            resp.FilesWritten++;

            float uvX = t.UvPos.Length > 0 ? t.UvPos[0] : 0.5f;
            float uvY = t.UvPos.Length > 1 ? t.UvPos[1] : 0.5f;
            float scX = t.Scale.Length > 0 ? t.Scale[0] : 0.3f;
            float scY = t.Scale.Length > 1 ? t.Scale[1] : 0.3f;

            foreach (var g in t.Genders)
            {
                var preset = $"{t.TxdName}_{(g == "female" ? "F" : "M")}";
                presets.AppendLine("    <Item>");
                presets.AppendLine($"      <!-- {System.Security.SecurityElement.Escape(t.Label)} -->");
                presets.AppendLine($"      <uvPos x=\"{F(uvX)}\" y=\"{F(uvY)}\" />");
                presets.AppendLine($"      <scale x=\"{F(scX)}\" y=\"{F(scY)}\" />");
                presets.AppendLine($"      <rotation value=\"{F(t.Rotation)}\" />");
                presets.AppendLine($"      <nameHash>{preset}</nameHash>");
                presets.AppendLine($"      <txdHash>{t.TxdName}</txdHash>");
                presets.AppendLine($"      <txtHash>{t.TxdName}</txtHash>");
                presets.AppendLine($"      <zone>{t.Zone}</zone>");
                presets.AppendLine($"      <type>{(t.Kind == "badge" ? "TYPE_BADGE" : "TYPE_TATTOO")}</type>");
                presets.AppendLine("      <faction>FM</faction>");
                presets.AppendLine("      <garment>All</garment>");
                presets.AppendLine($"      <gender>{(g == "female" ? "GENDER_FEMALE" : "GENDER_MALE")}</gender>");
                presets.AppendLine("      <award />");
                presets.AppendLine("      <awardLevel />");
                presets.AppendLine("    </Item>");

                shopItems.AppendLine("    <Item>");
                shopItems.AppendLine($"      <id value=\"{id++}\" />");
                shopItems.AppendLine("      <cost value=\"0\" />");
                shopItems.AppendLine($"      <textLabel>{preset}</textLabel>");
                shopItems.AppendLine($"      <collection>{collection}</collection>");
                shopItems.AppendLine($"      <preset>{preset}</preset>");
                shopItems.AppendLine($"      <zone>{ShopZone(t.Zone)}</zone>");
                shopItems.AppendLine("      <eFacing>TATTOO_FRONT</eFacing>");
                shopItems.AppendLine("      <updateGroup />");
                shopItems.AppendLine($"      <eFaction>{(g == "female" ? "TATTOO_MP_FM_F" : "TATTOO_MP_FM")}</eFaction>");
                shopItems.AppendLine("      <lockHash />");
                shopItems.AppendLine("    </Item>");
            }
        }

        var overlayName = $"{collection}.xml";
        var ov = new StringBuilder();
        ov.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        ov.AppendLine("<PedDecorationCollection>");
        ov.AppendLine("  <bRequiredForSync value=\"true\" />");
        ov.AppendLine("  <presets>");
        ov.Append(presets);
        ov.AppendLine("  </presets>");
        ov.AppendLine($"  <nameHash>{collection}</nameHash>");
        ov.AppendLine("</PedDecorationCollection>");
        File.WriteAllText(Path.Combine(metaDir, overlayName), ov.ToString(), new UTF8Encoding(false));

        var shopName = $"shop_tattoo_{req.ResourceName}.meta";
        var sh = new StringBuilder();
        sh.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        sh.AppendLine("<TattooShopItemArray>");
        sh.AppendLine("  <TattooShopItems>");
        sh.Append(shopItems);
        sh.AppendLine("  </TattooShopItems>");
        sh.AppendLine("</TattooShopItemArray>");
        File.WriteAllText(Path.Combine(metaDir, shopName), sh.ToString(), new UTF8Encoding(false));
        resp.FilesWritten += 2;
        return (overlayName, shopName);
    }

    private static string Lua(string s) => "'" + s.Replace("\\", "\\\\").Replace("'", "\\'") + "'";

    /// <summary>In-game Clothing Inspector: data table + the menu script (inspector/client.lua).</summary>
    private static void WriteInspector(BuildPackRequest req, string root)
    {
        var dir = Path.Combine(root, "inspector");
        Directory.CreateDirectory(dir);
        var sb = new StringBuilder();
        sb.AppendLine("-- Generated by WardrobeV: everything this resource streams.");
        sb.AppendLine($"InspectorData = {{ resource = {Lua(req.ResourceName)}, clothes = {{");
        foreach (var addon in req.Addons)
            foreach (var d in addon.Drawables.OrderBy(d => d.Gender).ThenBy(d => d.IsProp).ThenBy(d => d.TypeId).ThenBy(d => d.Number))
                sb.AppendLine($"  {{ gender = {Lua(d.Gender)}, collection = {Lua(addon.DlcName)}, prop = {(d.IsProp ? "true" : "false")}, slot = {d.TypeId}, index = {d.Number}, textures = {d.Textures.Count}, name = {Lua(d.Name)} }},");
        sb.AppendLine("}, tattoos = {");
        foreach (var t in req.Tattoos)
            foreach (var g in t.Genders)
                sb.AppendLine($"  {{ gender = {Lua(g)}, collection = {Lua(req.TattooCollection)}, preset = {Lua($"{t.TxdName}_{(g == "female" ? "F" : "M")}")}, zone = {Lua(t.Zone)}, name = {Lua(t.Label)} }},");
        sb.AppendLine("} }");
        File.WriteAllText(Path.Combine(dir, "data.lua"), sb.ToString(), new UTF8Encoding(false));

        var script = Path.Combine(AppContext.BaseDirectory, "inspector", "client.lua");
        if (!File.Exists(script)) throw new FileNotFoundException("Inspector script missing from rage_bridge", script);
        File.Copy(script, Path.Combine(dir, "client.lua"), true);
    }

    private static string BuildShopMeta(string gender, string dlcName)
    {
        var ped = PedName(gender);
        var character = gender == "female" ? "SCR_CHAR_MULTIPLAYER_F" : "SCR_CHAR_MULTIPLAYER";
        var sb = new StringBuilder();
        sb.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
        sb.AppendLine("<ShopPedApparel>");
        sb.AppendLine($"    <pedName>{ped}</pedName>");
        sb.AppendLine($"    <dlcName>{dlcName}</dlcName>");
        sb.AppendLine($"    <fullDlcName>{ped}_{dlcName}</fullDlcName>");
        sb.AppendLine($"    <eCharacter>{character}</eCharacter>");
        sb.AppendLine($"    <creatureMetaData>mp_creaturemetadata_{GenderLetter(gender)}_{dlcName}</creatureMetaData>");
        sb.AppendLine("    <pedOutfits />");
        sb.AppendLine("    <pedComponents />");
        sb.AppendLine("    <pedProps />");
        sb.AppendLine("</ShopPedApparel>");
        return sb.ToString();
    }

    /// <summary>
    /// Builds the binary (RSC7/PSO) CPedVariationInfo .ymt for one gender of one addon.
    /// Drawable numbers must be contiguous from 0 per component / anchor: the game
    /// indexes the drawable arrays positionally.
    /// </summary>
    private static byte[] BuildYmt(List<PackDrawable> drawables, string dlcName)
    {
        var comps = drawables.Where(d => !d.IsProp).OrderBy(d => d.TypeId).ThenBy(d => d.Number).ToList();
        var props = drawables.Where(d => d.IsProp).OrderBy(d => d.TypeId).ThenBy(d => d.Number).ToList();

        var mb = new MetaBuilder();
        mb.EnsureBlock(MetaName.CPedVariationInfo);

        var info = new CPedVariationInfo
        {
            bHasDrawblVariations = 1,
            bHasTexVariations = 1,
            bHasLowLODs = 0,
            bIsSuperLOD = 0,
        };

        // availComp[i] = index into aComponentData3 for component i, or 255 if unused.
        var availComp = Enumerable.Repeat((byte)255, 12).ToArray();
        byte next = 0;
        for (int i = 0; i < 12; i++)
            if (comps.Any(c => c.TypeId == i)) availComp[i] = next++;
        info.availComp = new ArrayOfBytes12
        {
            b00 = availComp[0], b01 = availComp[1], b02 = availComp[2], b03 = availComp[3],
            b04 = availComp[4], b05 = availComp[5], b06 = availComp[6], b07 = availComp[7],
            b08 = availComp[8], b09 = availComp[9], b10 = availComp[10], b11 = availComp[11],
        };

        var compData = new List<CPVComponentData>();
        for (int i = 0; i < 12; i++)
        {
            if (availComp[i] == 255) continue;
            var ofType = comps.Where(c => c.TypeId == i).ToArray();
            var drawData = new CPVDrawblData[ofType.Length];
            for (int d = 0; d < ofType.Length; d++)
            {
                var tex = new CPVTextureData[ofType[d].Textures.Count];
                for (int t = 0; t < tex.Length; t++)
                {
                    tex[t].texId = (byte)(ofType[d].HasSkin ? 1 : 0);
                    tex[t].distribution = 255;
                }
                drawData[d].propMask = (byte)(ofType[d].HasSkin ? 17 : 1);
                drawData[d].numAlternatives = (byte)(ofType[d].FirstPersonPath != null ? 1 : 0);
                drawData[d].clothData = new CPVDrawblData__CPVClothComponentData { ownsCloth = 0 };
                drawData[d].aTexData = mb.AddItemArrayPtr(MetaName.CPVTextureData, tex);
            }
            compData.Add(new CPVComponentData
            {
                numAvailTex = (byte)Math.Min(255, ofType.Sum(x => x.Textures.Count)),
                aDrawblData3 = mb.AddItemArrayPtr(MetaName.CPVDrawblData, drawData),
            });
        }
        info.aComponentData3 = mb.AddItemArrayPtr(MetaName.CPVComponentData, compData.ToArray());

        var compInfos = new CComponentInfo[comps.Count];
        for (int i = 0; i < comps.Count; i++)
        {
            var em = Mods(comps[i].ExpressionMods);
            compInfos[i].pedXml_audioID = AudioHash(comps[i].Audio);
            compInfos[i].pedXml_audioID2 = 0;
            compInfos[i].pedXml_expressionMods = new ArrayOfFloats5 { f0 = em[0], f1 = em[1], f2 = em[2], f3 = em[3], f4 = em[4] };
            compInfos[i].flags = comps[i].Flags;
            compInfos[i].inclusions = 0;
            compInfos[i].exclusions = 0;
            compInfos[i].pedXml_vfxComps = ePedVarComp.PV_COMP_HEAD;
            compInfos[i].pedXml_flags = 0;
            compInfos[i].pedXml_compIdx = (byte)comps[i].TypeId;
            compInfos[i].pedXml_drawblIdx = (byte)comps[i].Number;
        }
        info.compInfos = mb.AddItemArrayPtr(MetaName.CComponentInfo, compInfos);

        var propInfo = new CPedPropInfo { numAvailProps = (byte)Math.Min(255, props.Count) };
        var propMeta = new CPedPropMetaData[props.Count];
        for (int i = 0; i < props.Count; i++)
        {
            var tex = new CPedPropTexData[props[i].Textures.Count];
            for (int t = 0; t < tex.Length; t++)
            {
                tex[t].texId = (byte)t;
                tex[t].distribution = 255;
            }
            propMeta[i].audioId = AudioHash(props[i].Audio);
            SetPropExpressionMods(ref propMeta[i], Mods(props[i].ExpressionMods));
            propMeta[i].texData = mb.AddItemArrayPtr(MetaName.CPedPropTexData, tex);
            // IntFlags1: stored as a bitmask (bit 0 = PRF_ALPHA, 1 = PRF_DECAL, 2 = PRF_CUTOUT).
            propMeta[i].renderFlags = (ePropRenderFlags)(props[i].RenderFlags & 0b111);
            propMeta[i].propFlags = props[i].Flags;
            propMeta[i].flags = 0;
            propMeta[i].anchorId = (byte)props[i].TypeId;
            propMeta[i].propId = (byte)props[i].Number;
            propMeta[i].stickyness = 0;
        }
        propInfo.aPropMetaData = mb.AddItemArrayPtr(MetaName.CPedPropMetaData, propMeta);

        var anchorGroups = props.GroupBy(p => p.TypeId).OrderBy(g => g.Key).ToArray();
        var anchors = new CAnchorProps[anchorGroups.Length];
        for (int i = 0; i < anchorGroups.Length; i++)
        {
            anchors[i].props = mb.AddByteArrayPtr(anchorGroups[i].Select(p => (byte)p.Textures.Count).ToArray());
            anchors[i].anchor = (eAnchorPoints)anchorGroups[i].Key;
        }
        propInfo.aAnchors = mb.AddItemArrayPtr(MetaName.CAnchorProps, anchors);
        info.propInfo = propInfo;
        info.dlcName = JenkHash.GenHash(dlcName);

        mb.AddItem(MetaName.CPedVariationInfo, info);

        mb.AddStructureInfo(MetaName.CPedVariationInfo);
        mb.AddStructureInfo(MetaName.CPedPropInfo);
        mb.AddStructureInfo(MetaName.CPedPropTexData);
        mb.AddStructureInfo(MetaName.CAnchorProps);
        mb.AddStructureInfo(MetaName.CComponentInfo);
        mb.AddStructureInfo(MetaName.CPVComponentData);
        mb.AddStructureInfo(MetaName.CPVDrawblData);
        mb.AddStructureInfo(MetaName.CPVDrawblData__CPVClothComponentData);
        mb.AddStructureInfo(MetaName.CPVTextureData);
        mb.AddStructureInfo(MetaName.CPedPropMetaData);
        mb.AddEnumInfo(MetaName.ePedVarComp);
        mb.AddEnumInfo(MetaName.eAnchorPoints);
        mb.AddEnumInfo(MetaName.ePropRenderFlags);

        var meta = mb.GetMeta();
        meta.Name = dlcName;
        return ResourceBuilder.Build(meta, 2);
    }
}
