namespace MapleToolbox.Core;

/// <summary>
/// 技能測速：連續看 MP 數字那一小塊，每次改變就是放了一次技能，不用認出數字是多少。
/// 看的是「每次改變隔多久」，所以 MP 自動回復（偶爾多變一次）不影響結果；不規律時回傳原因，不硬給數字
/// </summary>
public static class CastRate
{
    /// <summary>PerSecond = 每秒幾次；Fps = 每秒看幾張；Events = MP 改變的時間（秒）；Error = 測不出來的原因，成功是 null</summary>
    public record Result(double PerSecond, int Casts, double Fps, List<double> Events, string? Error);

    /// <summary>T = 秒，Changed = 和前一張相比，有幾個像素變了</summary>
    public static Result Analyze(IReadOnlyList<(double T, int Changed)> frames)
    {
        if (frames.Count < 10) return new(0, 0, 0, [], "看到的畫面太少，請再測一次。");
        double fps = (frames.Count - 1) / (frames[^1].T - frames[0].T);

        // 先把所有變化都算進去：每次扣的 MP 少的時候，常常只有最後一位數字變幾個點（使用者實測 8 點，同時有的變 300 多點）。
        // 不規律時，再把差太多的當成雜訊（例如 MP 條慢慢縮短），換一次標準重算
        var top = frames.Select(f => f.Changed).OrderDescending().Take(5).ToList();
        double big = top[top.Count / 2];
        var first = Try(frames, fps, 3);
        foreach (double part in new[] { 0.1, 0.25 })
        {
            if (first.Error == null || big * part <= 3) break;
            if (Try(frames, fps, big * part) is { Error: null } r) return r;
        }
        return first;
    }

    /// <summary>至少要變 min 個點才算一次改變</summary>
    private static Result Try(IReadOnlyList<(double T, int Changed)> frames, double fps, double min)
    {
        double gap = 1 / fps;
        var ev = new List<double>();
        double lastHit = double.NegativeInfinity;
        for (int i = 1; i < frames.Count; i++)
        {
            if (frames[i].Changed < min) continue;
            // 連續兩張都在變，是同一次改變只畫到一半；遊戲每秒畫 60 張，所以 0.025 秒內也算同一次
            if (frames[i].T - lastHit > Math.Max(gap * 1.5, 0.025)) ev.Add(frames[i].T);
            lastHit = frames[i].T;
        }
        Result Fail(string why) => new(0, 0, fps, ev, why);
        if (ev.Count == 0) return Fail("MP 數字沒有變化。請確認框的位置，並在測速時按住技能。");
        if (ev.Count < 5) return Fail("放的次數太少（至少要 5 次），請一直按住技能再測一次。");

        var d = ev.Zip(ev.Skip(1), (a, b) => b - a).Order().ToList();
        double mid = d[d.Count / 2];
        if (mid < gap * 2) return Fail($"技能太快，或 MP 旁邊有東西一直在動，看不清楚（每秒只看到 {fps:0} 張）。請把框縮小一點，只留 MP，再測一次。");

        // 從前面幾次各試一遍，一次接一次往後找，留下接得最長的
        int casts = 0, hits = 0; double from = 0, to = 0;
        for (int s = 0; s < Math.Min(5, ev.Count); s++)
        {
            double last = ev[s], step = mid; int c = 0, h = 0;
            while (true)
            {
                double tol = Math.Min(step * 0.45, Math.Max(step * 0.25, gap * 1.2)), next = -1; int k = 1;
                for (; k <= 2; k++) // 2 = 中間漏看一次
                {
                    double want = last + step * k;
                    var near = ev.Where(t => t > last && Math.Abs(t - want) <= tol).ToList();
                    if (near.Count == 0) continue;
                    next = near.MinBy(t => Math.Abs(t - want)); break;
                }
                if (next < 0) break;
                last = next; c += k; h++;
                if (c >= 4) step = (last - ev[s]) / c;
            }
            if (c > casts) (casts, hits, from, to) = (c, h, ev[s], last);
        }
        // 對得上的太少，或漏看太多，就不採用
        bool bad = casts < 4 || hits < (ev.Count - 1) * 0.7 || casts - hits > casts * 0.2;
        // 很快的技能（例如每秒 16 次）每次只隔三四張畫面，一次一次接容易接錯，改看整段時間的節奏
        if (mid < 0.2 && Rhythm(ev, mid) is { } f) return new(f, (int)Math.Round(f * (ev[^1] - ev[0])), fps, ev, null);
        if (bad) return Fail("間隔忽長忽短，不能確定。請站著不動、一直按住技能，也不要喝水，再測一次。");
        return new(casts / (to - from), casts, fps, ev, null);
    }

    /// <summary>找出最符合整段改變時間的固定節奏（每秒幾次）；不夠規律回傳 null。多一兩次（回復）、少一兩次（漏看）都不影響</summary>
    private static double? Rhythm(List<double> ev, double mid)
    {
        double span = ev[^1] - ev[0], best = 0, at = 0;
        for (double f = 0.7 / mid; f <= 1.4 / mid; f += 0.05 / span)
        {
            double x = 0, y = 0;
            foreach (double t in ev) { double a = 2 * Math.PI * f * t; x += Math.Cos(a); y += Math.Sin(a); }
            double r = Math.Sqrt(x * x + y * y) / ev.Count; // 1 = 完全規律，0 = 亂的
            if (r > best) (best, at) = (r, f);
        }
        // 門檻：Windows 上實測每秒 16 次、每秒看 46 張時是 0.59；次數少時亂變也可能碰巧很規律，所以門檻跟著提高（用 2000 組亂數試過）
        return best >= Math.Max(0.5, 3 / Math.Sqrt(ev.Count)) && ev.Count >= 20 && ev.Count >= at * span * 0.75 ? at : null;
    }
}
