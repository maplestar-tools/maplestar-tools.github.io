using System.Text.RegularExpressions;

namespace MapleToolbox.Core;

/// <summary>練功計時的計算，規則和網站的經驗計算一致（main.js 的 extractOcrNumber、calculateExpResult）</summary>
public static partial class Farm
{
    public static readonly int[] MinuteChoices = [1, 3, 5, 10, 15, 30, 0]; // 0 = 不限時間

    [GeneratedRegex(@"^[0-9,]+")] private static partial Regex Head();
    [GeneratedRegex(@"([0-9][0-9,]*)\s*[\[［【]")] private static partial Regex BeforeBracket();
    [GeneratedRegex(@"[0-9][0-9,]*")] private static partial Regex Any();

    /// <summary>從辨識文字取出經驗或楓幣；不確定是哪個數字時回傳 null，不要猜</summary>
    public static long? Number(string? text)
    {
        text ??= "";
        string s;
        if (Head().Match(text) is { Success: true } h) s = h.Value;                       // 開頭就是數字
        else if (BeforeBracket().Match(text) is { Success: true } b) s = b.Groups[1].Value; // 經驗值取緊鄰「[」前面的
        else { var all = Any().Matches(text); s = all.Count == 1 ? all[0].Value : ""; }     // 整段剛好一個數字才採用
        return long.TryParse(s.Replace(",", ""), out long v) ? v : null;
    }

    /// <summary>換算成幾秒會獲得多少（四捨五入）</summary>
    public static long Per(long gain, int seconds, int want) => seconds <= 0 ? 0 : (long)Math.Floor((double)gain / seconds * want + 0.5);

    /// <summary>不能計算的原因；可以計算回傳 null</summary>
    public static string? Problem(long? start, long? end) =>
        start == null || end == null ? "讀不到" + string.Join("、", new[] { start == null ? "起始經驗" : null, end == null ? "結束經驗" : null }.Where(x => x != null))
        : end == start ? "經驗沒有增加" : end < start ? "結束經驗比較少，可能是升級或讀錯" : null;

    public static string Clock(double seconds) { int s = Math.Max(0, (int)seconds); return $"{s / 60:00}:{s % 60:00}"; }
}
