using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Net.Http;
using System.Text;
using System.Text.Json;

namespace MapleToolbox.Ui;

/// <summary>文字辨識：和網站用同一個服務（main.js 的 requestOcr），只送框起來的小圖</summary>
internal static class Ocr
{
    private static readonly string Url =
#if UPDATE_TEST
        Environment.GetEnvironmentVariable("OCR_API") ??
#endif
        "https://paddle-ocr.jack19950130.workers.dev";
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(40) };

    /// <summary>回傳辨識文字；Error = 服務出錯的原因（給使用者看的說明）</summary>
    public static async Task<(string? Text, string? Error)> Read(byte[] png)
    {
        try
        {
            using var body = new StringContent(JsonSerializer.Serialize(new { image = Convert.ToBase64String(Enlarge(png)) }), Encoding.UTF8, "application/json");
            using var res = await Http.PostAsync(Url, body);
            using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
            string? Get(string k) => doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
            return Get("text") is { } t ? (t, null) : (null, Get("error") switch { "quota exceeded" => "辨識次數已用完", "OCR timeout" => "辨識逾時", _ => "辨識服務暫時無法使用" });
        }
        catch (TaskCanceledException) { return (null, "辨識逾時"); }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or IOException) { return (null, "辨識服務暫時無法使用"); }
    }

    /// <summary>高度不足 60 的圖等比放大，比較讀得準（和網站相同）</summary>
    private static byte[] Enlarge(byte[] png)
    {
        using var src = new Bitmap(new MemoryStream(png));
        if (src.Height >= 60) return png;
        using var dst = new Bitmap(Math.Max(1, src.Width * 60 / src.Height), 60, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(dst)) { g.InterpolationMode = InterpolationMode.HighQualityBilinear; g.PixelOffsetMode = PixelOffsetMode.Half; g.DrawImage(src, new Rectangle(Point.Empty, dst.Size)); }
        using var ms = new MemoryStream();
        dst.Save(ms, ImageFormat.Png);
        return ms.ToArray();
    }
}
