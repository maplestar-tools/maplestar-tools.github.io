using System.Security.Cryptography;
using System.Text.Json;

namespace MapleToolbox.Core;

/// <summary>下載頁上的一個版本</summary>
public sealed record Release(Version Version, string Notes, string Url, long Size, string Sha256)
{
    public const string Repo = "maplestar-tools/maplestar-tools.github.io";
    public const string TagPrefix = "desktop-v";
    public const string FileName = "MapleToolbox.exe";

    /// <summary>讀 GitHub 的版本資料；不是桌面版、沒有檢查碼或網址不對，一律不採用（回傳 null）</summary>
    public static Release? Parse(string json, string urlPrefix = "https://github.com/" + Repo + "/releases/download/")
    {
        using var doc = JsonDocument.Parse(json);
        var r = doc.RootElement;
        string tag = Text(r, "tag_name");
        if (!tag.StartsWith(TagPrefix) || !Version.TryParse(tag[TagPrefix.Length..], out var v)) return null;
        if (!r.TryGetProperty("assets", out var assets) || assets.ValueKind != JsonValueKind.Array) return null;
        foreach (var a in assets.EnumerateArray())
        {
            if (Text(a, "name") != FileName) continue;
            string url = Text(a, "browser_download_url"), digest = Text(a, "digest");
            if (!url.StartsWith(urlPrefix, StringComparison.Ordinal) || !digest.StartsWith("sha256:") || digest.Length != 71) return null;
            if (!a.TryGetProperty("size", out var s) || !s.TryGetInt64(out long size) || size <= 0) return null;
            // 說明只取第一行，太長就截斷
            string notes = Text(r, "body").Split('\n')[0].Trim();
            return new Release(Trim(v), notes.Length > 60 ? notes[..60] + "…" : notes, url, size, digest[7..].ToLowerInvariant());
        }
        return null;
    }

    private static string Text(JsonElement e, string name) => e.TryGetProperty(name, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString()! : "";

    /// <summary>1.1 和 1.1.0 視為同一版</summary>
    public static Version Trim(Version v) => new(v.Major, v.Minor, Math.Max(0, v.Build));
    /// <summary>顯示用：1.1.0 → 1.1</summary>
    public static string Show(Version v) => v.Build > 0 ? v.ToString(3) : v.ToString(2);
}

/// <summary>換檔：exe 執行中不能覆蓋，但可以改名，所以先把舊的改名再放新的</summary>
public sealed class ExeSwap(string exe)
{
    public string Exe => exe;
    public string Part => exe + ".part";   // 下載中
    public string New => exe + ".new";     // 下載完、檢查過
    public string Old => exe + ".old";     // 換下來的舊版

    public static bool Verify(string path, long size, string sha256)
    {
        using var f = File.OpenRead(path);
        return f.Length == size && Convert.ToHexString(SHA256.HashData(f)).Equals(sha256, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>換成新版；中途失敗會把舊版放回去</summary>
    public void Apply()
    {
        File.Move(Exe, Old, true);
        try { File.Move(New, Exe); }
        catch { File.Move(Old, Exe); throw; }
    }

    /// <summary>新版打不開時換回舊版</summary>
    public void Undo() { File.Move(Exe, New, true); File.Move(Old, Exe); }

    /// <summary>開程式時清掉用不到的檔案，回傳是不是剛更新完</summary>
    public bool CleanUp()
    {
        bool updated = File.Exists(Old);
        foreach (var f in new[] { Part, New, Old }) try { File.Delete(f); } catch { }
        return updated;
    }
}
