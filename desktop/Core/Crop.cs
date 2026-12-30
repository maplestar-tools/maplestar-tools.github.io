namespace MapleToolbox.Core;

/// <summary>要框選哪一種：販售畫面、狩獵測量器、MP 數字（技能測速）。範圍各自分開記</summary>
public enum ShotKind { Sale, Meter, Mp }

/// <summary>截圖要框選的範圍，用比例（0～1）記住，遊戲視窗大小改變後位置仍大致相同</summary>
public static class Crop
{
    public const int Min = 20; // 太小的框當成不小心點到（像素）

    public const int MinMp = 6;  // MP 數字本來就很小

    /// <summary>設定檔讀進來的框是否可用</summary>
    public static bool Valid(double[]? r) =>
        r is { Length: 4 } && r.All(double.IsFinite) && r[0] >= 0 && r[1] >= 0 && r[2] > 0 && r[3] > 0 && r[0] + r[2] <= 1.0001 && r[1] + r[3] <= 1.0001;

    /// <summary>畫面的寬高比和框選時差不多，框的位置才準</summary>
    public static bool SameShape(double aspect, int w, int h) => w > 0 && h > 0 && aspect > 0 && Math.Abs((double)w / h / aspect - 1) < 0.02;

    /// <summary>比例 → 圖上的像素</summary>
    public static Rc ToPixels(double[] r, int w, int h)
    {
        int l = Math.Clamp((int)Math.Round(r[0] * w), 0, w), t = Math.Clamp((int)Math.Round(r[1] * h), 0, h);
        return new Rc(l, t, Math.Clamp((int)Math.Round((r[0] + r[2]) * w), l, w), Math.Clamp((int)Math.Round((r[1] + r[3]) * h), t, h));
    }

    /// <summary>拖曳的兩個角（圖上的像素，可以超出圖外）→ 比例；太小回傳 null</summary>
    public static double[]? FromDrag(double x1, double y1, double x2, double y2, int w, int h, int min = Min)
    {
        double l = Math.Clamp(Math.Min(x1, x2), 0, w), r = Math.Clamp(Math.Max(x1, x2), 0, w), t = Math.Clamp(Math.Min(y1, y2), 0, h), b = Math.Clamp(Math.Max(y1, y2), 0, h);
        return r - l < min || b - t < min ? null : [l / w, t / h, (r - l) / w, (b - t) / h];
    }
}
