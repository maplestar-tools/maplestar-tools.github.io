namespace MapleToolbox.Core;

public readonly record struct Box(double X, double Y, double W, double H)
{
    public double Right => X + W;
    public double Bottom => Y + H;
    public bool Contains(double x, double y) => x >= X && x < Right && y >= Y && y < Bottom;
}

/// <summary>計時視窗的排版（單位：縮放 100% 的像素）。寬度不夠就換行，每一行置中</summary>
public static class CardLayout
{
    public const double CardW = 100, CardH = 122, Gap = 8, Pad = 8, Header = 28;
    public const double MinWidth = CardW + Pad * 2;

    public static (List<Box> Cards, double Height) Arrange(int count, double width)
    {
        int perRow = Math.Max(1, (int)((width - Pad * 2 + Gap) / (CardW + Gap)));
        var cards = new List<Box>(count);
        for (int i = 0; i < count; i++)
        {
            int row = i / perRow, inRow = Math.Min(perRow, count - row * perRow);
            double left = (width - (inRow * (CardW + Gap) - Gap)) / 2;
            cards.Add(new Box(left + i % perRow * (CardW + Gap), Header + Pad + row * (CardH + Gap), CardW, CardH));
        }
        int rows = Math.Max(1, (count + perRow - 1) / perRow);
        return (cards, Header + Pad * 2 + rows * (CardH + Gap) - Gap);
    }
}

public readonly record struct Rc(int L, int T, int R, int B)
{
    public int W => R - L;
    public int H => B - T;
}

/// <summary>計算遊戲視窗要放的位置與大小</summary>
public static class WindowPlan
{
    public static readonly (string Key, string Label, double Ratio)[] Ratios =
    [
        ("21:9", "21:9（推薦）", 21 / 9.0), ("24:9", "24:9 超寬", 24 / 9.0), ("32:9", "32:9 全視野", 32 / 9.0), ("16:9", "16:9 標準", 16 / 9.0),
    ];
    public static double RatioOf(string key) => Ratios.FirstOrDefault(r => r.Key == key) is { Ratio: > 0 } r ? r.Ratio : 21 / 9.0;

    /// <summary>這個比例在螢幕上能放的最大遊戲畫面（不含標題列與邊框）</summary>
    public static (int W, int H) MaxClient(Rc vis, Rc client, Rc work, double ratio)
    {
        int maxW = work.W - (vis.W - client.W), maxH = work.H - (vis.H - client.H);
        int w = maxW, h = (int)Math.Round(w / ratio);
        if (h > maxH) { h = maxH; w = (int)Math.Round(h * ratio); }
        return (w, h);
    }

    /// <summary>
    /// win = 視窗外框（Windows 10/11 含看不見的邊），vis = 看得到的外框，client = 遊戲畫面。
    /// 回傳要交給 SetWindowPos 的外框；水平一律置中
    /// </summary>
    public static Rc Place(Rc win, Rc vis, Rc client, Rc work, int clientW, int clientH, string position)
    {
        int visW = clientW + (vis.W - client.W), visH = clientH + (vis.H - client.H);
        int x = work.L + (work.W - visW) / 2;
        int y = position switch { "bottom" => work.B - visH, "center" => work.T + (work.H - visH) / 2, _ => work.T };
        y = Math.Max(y, work.T); // 標題列不能跑到螢幕外，否則抓不到
        int l = x - (vis.L - win.L), t = y - (vis.T - win.T);
        return new Rc(l, t, l + visW + (win.W - vis.W), t + visH + (win.H - vis.H));
    }
}
