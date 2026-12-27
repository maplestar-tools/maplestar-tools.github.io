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
    public const double TimerMin = 290; // 計時視窗最窄的寬度：標題列的按鈕都放得下，還留得下王的名稱

    /// <summary>大小取到 1%，只會變小不會變大。加上極小的數是因為 1.15 × 100 會算成 114.99…，每套用一次就會多縮 1%</summary>
    public static double FloorZoom(double zoom) => Math.Floor(zoom * 100 + 1e-6) / 100;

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
    public const string Custom = "custom"; // 自訂：寬和高各填各的，不照比例
    public static double RatioOf(string key) => Ratios.FirstOrDefault(r => r.Key == key) is { Ratio: > 0 } r ? r.Ratio : 21 / 9.0;

    /// <summary>
    /// 這個比例在螢幕上能放的最大遊戲畫面（不含標題列與邊框）。
    /// 寬度用滿整個螢幕，左右邊框由 PlaceFullWidth 放到螢幕外；少幾個像素的話，遊戲會把畫面縮小一點點，變得模糊
    /// </summary>
    public static (int W, int H) MaxClient(Rc win, Rc client, Rc work, double ratio)
    {
        // 標題列用外框量：最大化時有 8 像素藏在螢幕外，用看得到的外框量會和一般視窗差 8，算出來的大小就不同。2 = 下面的細邊框
        var (maxW, maxH) = MaxFree(win, client, work);
        int w = maxW, h = (int)Math.Round(w / ratio);
        if (h > maxH) { h = maxH; w = (int)Math.Round(h * ratio); }
        return (w, h);
    }

    /// <summary>自訂大小最多能填多少：不管比例，螢幕放得下的寬和高</summary>
    public static (int W, int H) MaxFree(Rc win, Rc client, Rc work) => (work.W, work.H - (client.T - win.T) - 2);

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

    /// <summary>
    /// 遊戲畫面和螢幕一樣寬時用：視窗先最大化，再只改高度和上下位置，左右不動。
    /// 和 Windows + ↑ 一樣，超出螢幕的邊框由 Windows 裁掉，不會跑到隔壁的螢幕。win、client = 最大化狀態的外框和遊戲畫面，改過高度也可以
    /// </summary>
    public static Rc PlaceFullWidth(Rc win, Rc client, Rc work, int clientH, string position)
    {
        int hidden = win.B - client.B;                     // 藏在螢幕外的邊
        int visH = client.T - win.T - hidden + clientH;    // 看得到的高度：標題列＋遊戲畫面
        int top = work.T - hidden;
        int free = Math.Max(0, work.H - visH), down = position switch { "bottom" => free, "center" => free / 2, _ => 0 };
        return new Rc(win.L, top + down, win.R, top + down + win.H - client.H + clientH);
    }

    /// <summary>改過高度的最大化視窗，恢復成一般最大化的樣子</summary>
    public static Rc FullMaximized(Rc win, Rc client, Rc work) => new(win.L, work.T - (win.B - client.B), win.R, work.B + (win.B - client.B));
}
