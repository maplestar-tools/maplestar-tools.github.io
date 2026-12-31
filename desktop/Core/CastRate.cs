namespace MapleToolbox.Core;

/// <summary>
/// 技能測速：連續看 MP 數字那一小塊，每次改變就是放了一次技能，不用認出數字是多少。
/// 看的是「每次改變隔多久」，所以 MP 自動回復（偶爾多變一次）不影響結果；不規律時回傳原因，不硬給數字
/// </summary>
public static class CastRate
{
    /// <summary>PerSecond = 每秒幾次；Fps = 每秒看幾張；Events = MP 改變的時間（秒）；Error = 測不出來的原因，成功是 null</summary>
    public record Result(double PerSecond, int Casts, double Fps, List<double> Events, string? Error)
    {
        /// <summary>
        /// 顯示用的每秒幾次。遊戲的動作時間以 0.03 秒為單位（實測 0.12、0.18、0.54 秒），差不到 1.5% 就對齊，讓每次測的結果一樣；
        /// 差比較多，或 1 秒以上（相鄰兩格太近，分不出來）就照實顯示
        /// </summary>
        public double Rate
        {
            get
            {
                if (PerSecond <= 1) return PerSecond;
                double step = 1 / PerSecond, near = Math.Round(step / 0.03) * 0.03;
                return near > 0 && Math.Abs(step / near - 1) <= 0.015 ? 1 / near : PerSecond;
            }
        }
    }

    /// <summary>
    /// 顯示用的施放時間：對齊 0.03 秒的倍數，和每秒幾次一樣。施放時間只量一次，會差一兩個畫面（使用者實測 2.70、2.72、2.73），
    /// 而且只會多不會少：主要技能要等動作做完才接得上。
    /// 所以和前幾次差不到 0.05 秒時視為同一招，取最短的再對齊（使用者也覺得 2.70 才對）。recent = 每次量到的秒數，新的在前
    /// </summary>
    public static double CastShown(IReadOnlyList<double> recent) =>
        Math.Round(recent.TakeWhile(x => Math.Abs(x - recent[0]) <= 0.05).Min() / 0.03) * 0.03;

    /// <summary>MP 條的藍色有幾格寬（像素是 0xRRGGBB，一列 width 個）。數字蓋在藍色上，所以一直行裡有一部分是藍的就算</summary>
    public static int BlueWidth(int[] pixels, int width) => Blue(pixels, width).Count;

    /// <summary>Edge = 藍色最右邊在第幾格，沒有藍色是 -1</summary>
    public static (int Count, int Edge) Blue(int[] pixels, int width)
    {
        var cols = new int[width];
        for (int i = 0; i < pixels.Length; i++) { int p = pixels[i], b = p & 255; if (b > 120 && b - (p >> 16 & 255) > 60) cols[i % width]++; }
        int most = cols.Max();
        return most < 3 ? (0, -1) : (cols.Count(c => c * 3 >= most), Array.FindLastIndex(cols, c => c * 3 >= most));
    }

    /// <summary>
    /// 顏色明顯不同的像素有幾個。藍條扣 MP 後會慢慢縮短，邊緣每動一格就變十幾個點，和數字只變一位時差不多（使用者實測），
    /// 所以藍條邊緣附近不算，只看數字
    /// </summary>
    public static int Changes(int[] a, int[] b, int width, int edgeA, int edgeB)
    {
        int lo = Math.Min(edgeA, edgeB) - 2, hi = Math.Max(edgeA, edgeB) + 2, n = 0;
        if (edgeA < 0 || edgeB < 0 || hi - lo > 12) lo = hi = -9; // 一次跳很多格就不是慢慢縮短，照常全部算
        for (int i = 0; i < a.Length; i++)
        {
            int x = a[i], y = b[i];
            if (x == y || i % width >= lo && i % width <= hi) continue;
            if (Math.Abs((x >> 16 & 255) - (y >> 16 & 255)) + Math.Abs((x >> 8 & 255) - (y >> 8 & 255)) + Math.Abs((x & 255) - (y & 255)) > 90) n++;
        }
        return n;
    }

    /// <summary>T = 秒，Changed = 和前一張相比，有幾個像素變了</summary>
    public static Result Analyze(IReadOnlyList<(double T, int Changed)> frames)
    {
        if (frames.Count < 10) return new(0, 0, 0, [], "看到的畫面太少，請再測一次。");
        double fps = (frames.Count - 1) / (frames[^1].T - frames[0].T);

        // 先從節奏找：MP 條的藍色邊緣慢慢縮短時會多出很多小變化，逐次算間隔會算錯
        if (Beat(frames, fps) is { } b) return new(1 / b.Step, b.Slots - 1, fps, b.Hits, null);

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

    /// <summary>
    /// 放一下的技能要多久：先放一次，馬上按住主要技能。動作做完主要技能才接得上，所以兩次扣 MP 的間隔就是施放時間。
    /// blue = 每張的藍條寬度，主要技能開始前 MP 變了不只一次時，用來分辨哪一次是冷卻技能、哪一次是自動回復。
    /// Step = 主要技能多久一次（秒）；分不清楚是哪一次時回傳原因，不猜
    /// </summary>
    public static (double Seconds, double Step, string? Error) CastTime(IReadOnlyList<(double T, int Changed)> frames, IReadOnlyList<int>? blue = null)
    {
        // 先量主要技能多久一次。冷卻技能長短不一定，所以從不同的時間開始看，前面混到冷卻技能就換晚一點的
        List<(double T, int Changed)> tail = []; Result? main = null;
        foreach (double from0 in new[] { 3.5, 2.5, 1.5 })
        {
            tail = frames.Count == 0 ? [] : frames.Where(f => f.T > frames[0].T + from0).ToList();
            main = Analyze(tail);
            if (main.Error == null) break;
        }
        if (main?.Error != null || main == null || tail.Count == 0) return (0, 0, "主要技能的節奏量不出來。請放完冷卻技能馬上按住主要技能，一直按到再響一聲。");
        double step = 1 / main.PerSecond, tol = Math.Min(step * 0.3, Math.Max(0.045, 1.2 / main.Fps)); // Windows 上實測，同一招前後可以差 0.04 秒

        // 0.04 秒內的變化是同一次，只是分成兩張畫面
        var ev = new List<(double T, int Size)>();
        foreach (var (t, c) in frames.Skip(1).Where(f => f.Changed >= 3))
        {
            if (ev.Count > 0 && t - ev[^1].T <= 0.04) { if (c > ev[^1].Size) ev[^1] = (c > ev[^1].Size * 3 ? t : ev[^1].T, c); } else ev.Add((t, c));
        }
        // 主要技能平常變幾個點；比它小很多的可能是 MP 條的邊緣在動，不是放技能
        var usual = ev.Where(x => x.T >= tail[0].T).Select(x => x.Size).OrderDescending().Take(Math.Max(3, main.Casts)).ToList();
        double small = usual[usual.Count / 2] * 0.2;
        if (blue != null) small = Math.Min(small, 6); // 有藍條可以看時，邊緣的變化已經去掉了，小變化就是數字在變
        // 主要技能從哪一次開始：後面連續 4 次都照節奏，而且大多不是小變化（小變化很多時，會碰巧排得像節奏）
        bool Starts((double T, int Size) e)
        {
            var next = Enumerable.Range(1, 4).Select(k => ev.Where(x => Math.Abs(x.T - e.T - k * step) <= tol).Select(x => x.Size).DefaultIfEmpty(0).Max()).ToList();
            return next.All(x => x > 0) && next.Count(x => x >= small) >= 3;
        }
        int at = ev.FindIndex(e => e.T >= tail[0].T && e.Size >= small && Starts(e));
        if (at < 0) return (0, step, "找不到主要技能從哪裡開始，請再測一次。");
        // 從那一次開始一次一次往前接，接不到的地方就是主要技能的第一次；每次都和後一次比，前後差一點不會累積
        // 遊戲畫面顯示的時間會忽早忽晚（使用者實測 0.12 秒的技能，相鄰兩下是 0.08～0.15 秒），所以用後面幾下的平均節奏推算，不只看相鄰的
        int Back(List<double> run, int k) // run = 已經接上的時間，越後面越早；往前 k 步的是哪一次，沒有是 -1
        {
            int found = -1, n = Math.Min(run.Count, 8);
            double want = Enumerable.Range(0, n).Average(j => run[run.Count - 1 - j] - j * step) - k * step;
            double wide = Math.Min(step * 0.42, Math.Max(0.045, tol)); // 已經是平均的節奏，可以放寬一點
            for (int i = 0; i < ev.Count && ev[i].T <= want + wide; i++)
                if (ev[i].T >= want - wide && ev[i].T < run[^1] - 0.04 && (found < 0
                    // 有藍條時雜訊已經去掉，挑最近的；沒有時挑變化最大的
                    || (blue != null ? Math.Abs(ev[i].T - want) < Math.Abs(ev[found].T - want) : ev[i].Size > ev[found].Size))) found = i;
            return found;
        }
        // 用起點之後的每一下重新算準節奏：差 1% 時，往前接 8 下就會差到接不上
        for (int again = 0; again < 2; again++)
        {
            var pts = new List<(int N, double T)>(); int last = 0;
            foreach (var e in ev.Skip(at).Where(x => x.Size >= small))
            {
                int n = (int)Math.Round((e.T - ev[at].T) / step);
                if ((pts.Count == 0 || n > last) && n - last <= 3 && Math.Abs(e.T - ev[at].T - n * step) <= step * 0.3) { pts.Add((n, e.T)); last = n; }
            }
            if (pts.Count < 5) break;
            double mn = pts.Average(p => p.N), mt = pts.Average(p => p.T);
            double better = pts.Sum(p => (p.N - mn) * (p.T - mt)) / pts.Sum(p => (p.N - mn) * (p.N - mn));
            if (Math.Abs(better / step - 1) < 0.05) step = better;
        }
        // 起點那一下本身也可能忽早忽晚，先用它後面 8 下平均出來的節奏當開頭
        double head = Enumerable.Range(0, 8).Select(k => (K: k, T: ev.MinBy(x => Math.Abs(x.T - ev[at].T - k * step)).T))
            .Where(x => Math.Abs(x.T - ev[at].T - x.K * step) <= step * 0.45).Average(x => x.T - x.K * step);
        var line = Enumerable.Range(0, 8).Select(k => head + (7 - k) * step).ToList();
        double first = head; // 主要技能第一下的時間（照節奏推算的，比直接看那一下準）
        int from = at; double least = ev[at].Size; // from = 最前面一次夠大的變化，least = 接到的裡面最小的
        while (true)
        {
            int prev2 = Back(line, 1);
            // 中間偶爾有一下慢了或沒看到（使用者實測慢了 0.08 秒）：再往前還有連續三下照節奏，才當成同一段。單獨一下可能是自動回復，不接
            for (int k = 2; k <= 3 && prev2 < 0; k++)
            {
                var more = line.Select((x, j) => x - (k - 1) * step).ToList(); // 中間空了 k - 1 下
                int a = Back(more, 1), b, c;
                if (a < 0) continue;
                more.Add(ev[a].T); b = Back(more, 1); if (b < 0) continue;
                more.Add(ev[b].T); c = Back(more, 1); if (c < 0) continue;
                prev2 = a; line = line.Select(x => x - (k - 1) * step).ToList();
            }
            if (prev2 < 0) break;
            at = prev2; line.Add(ev[at].T);
            if (ev[at].Size >= small) (from, least, first) = (at, Math.Min(least, ev[at].Size), Enumerable.Range(0, 8).Average(j => line[line.Count - 1 - j] - j * step));
        }
        // 再往前只有小變化：後面從來沒有這麼小的才當成雜訊，不然就是分不清楚
        if (at != from && ev.Skip(at).Take(from - at).Any(x => ev[from].T - x.T >= step - tol && x.Size > least * 0.5)) return (0, step, "看不清楚主要技能是從哪一次開始，請再測一次。");
        at = from;
        var before = ev.Take(at).Where(x => x.Size >= small).ToList();
        // 施放時間剛好和主要技能的間隔差不多時，會全部接在一起：前面有一段時間都沒變，第一次就是冷卻技能
        if (before.Count == 0 && ev[at].T > step * 1.5 && at + 1 < ev.Count) return (ev.Skip(at + 1).First(x => x.Size >= small).T - ev[at].T, step, null);
        if (before.Count == 0) return (0, step, "沒看到冷卻技能扣 MP。請聽到聲音後等一下（約 1 秒），先放冷卻技能，再按住主要技能。");
        if (before.Count > 1 && blue != null)
        {
            // 放技能後藍條會慢慢縮短，自動回復不會。藍條開始縮短前的最後一次變化就是冷卻技能；靠太近的兩次分不出來就不猜
            int i0 = Enumerable.Range(1, frames.Count - 1).FirstOrDefault(i => frames[i].T >= before[0].T && frames[i].T < ev[at].T && blue[i] < blue[i - 1]
                && blue[i - 1] - Enumerable.Range(i, frames.Count - i).TakeWhile(j => frames[j].T < Math.Min(frames[i].T + 1, ev[at].T)).Min(j => blue[j]) >= 3);
            var near = i0 == 0 ? [] : before.Where(x => x.T <= frames[i0].T && x.T > frames[i0].T - 0.35).ToList();
            // 冷卻技能到主要技能之間還有的變化，只能是自動回復。如果有兩次以上靠得很近，或剛好在主要技能前一下，可能是主要技能沒接上，不給數字
            var rest = near.Count == 1 ? before.Where(x => x.T > near[0].T).ToList() : [];
            if (rest.Zip(rest.Skip(1), (x, y) => y.T - x.T).Any(x => x < 0.9) || rest.Any(x => Math.Abs(first - x.T - step) < step * 0.4)) near = [];
            if (near.Count == 1) return (first - near[0].T, step, null);
        }
        if (before.Count > 1) return (0, step, "主要技能開始前，MP 變了不只一次（可能剛好自動回復），請再測一次。");
        return (first - before[0].T, step, null);
    }

    /// <summary>
    /// 找一個固定的間隔（0.1～1 秒），讓每一格都有變化，而且格子外的都是小變化。
    /// 真正的施放有時也只變幾個點，所以不能只看大小（使用者實測）。找不到就回傳 null
    /// </summary>
    private static (double Step, int Slots, List<double> Hits)? Beat(IReadOnlyList<(double T, int Changed)> frames, double fps)
    {
        double gap = 1 / fps;
        var pts = frames.Skip(1).Where(f => f.Changed >= 3).ToList();
        if (pts.Count < 7) return null;
        double first = pts[0].T, last = pts[^1].T, span = last - first;
        // 每 1 毫秒離最近的變化多遠，先算好，下面試各種間隔時才快
        double start = first - 0.05; int size = (int)((span + 0.1) * 1000) + 2, p = 0;
        var far = new double[size];
        for (int i = 0; i < size; i++)
        {
            double t = start + i / 1000.0;
            while (p + 1 < pts.Count && Math.Abs(pts[p + 1].T - t) <= Math.Abs(pts[p].T - t)) p++;
            far[i] = Math.Abs(pts[p].T - t);
        }

        var sorted = far.Order().ToArray();

        (double Step, int Slots, List<double> Hits)? best = null; double bestErr = 0;
        for (double step = Math.Min(1, span / 6); step >= 0.1; step -= step * 0.0015)
        {
            // 間隔的一半、三分之一也常常說得通，所以從長的開始找，找到後只在附近挑最準的
            if (best is { } found && step < found.Step * 0.95) break;
            double tol = Math.Min(step * 0.16, Math.Max(0.03, gap * 1.2));
            int c0 = Array.BinarySearch(sorted, tol); double cover = Math.Max(1, c0 < 0 ? ~c0 : c0) / (double)size;   // 隨便一個時間剛好碰到變化的機會
            for (double phase = first - tol; phase < first - tol + step; phase += tol / 4)
            {
                double err = 0; int n = 0; bool ok = true;
                for (double t = phase; t <= last + tol && ok; t += step, n++)
                {
                    double x = far[Math.Clamp((int)Math.Round((t - start) * 1000), 0, size - 1)];
                    ok = x <= tol; err += x;
                }
                // 變化越多，越容易碰巧對上，所以需要更多格
                if (!ok || n < 7 || n * -Math.Log(cover) < 8) continue;
                err /= n;
                if (best != null && err >= bestErr) continue;
                // 格子外的變化都要比格子上的小很多，不然就是真的放了，只是節奏不對。同一次改變可能分成兩張畫面，多留 0.025 秒
                var sizes = new int[n]; int outside = 0;
                foreach (var (t, c) in pts)
                {
                    int k = Math.Clamp((int)Math.Round((t - phase) / step), 0, n - 1);
                    if (Math.Abs(t - phase - k * step) <= tol + 0.025) sizes[k] = Math.Max(sizes[k], c); else outside = Math.Max(outside, c);
                }
                if (outside > sizes.Order().ElementAt(n / 2) * 0.5) continue;
                (best, bestErr) = ((step, n, Enumerable.Range(0, n).Select(k => phase + k * step).ToList()), err);
            }
        }
        return best;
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
        int casts = 0, hits = 0; double from = 0, to = 0, worst = 0;
        for (int s = 0; s < Math.Min(5, ev.Count); s++)
        {
            double last = ev[s], step = mid; int c = 0, h = 0; var line = new List<(int K, double T)> { (0, last) };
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
                last = next; c += k; h++; line.Add((c, last));
                if (c >= 4) step = (last - ev[s]) / c;
            }
            if (c > casts) (casts, hits, from, to, worst) = (c, h, ev[s], last, line.Select(x => Math.Abs(x.T - ev[s] - (last - ev[s]) * x.K / c)).OrderDescending().ElementAt(line.Count / 8)); // 接到一兩次自動回復沒關係
        }
        // 對得上的太少，或漏看太多，就不採用
        bool bad = casts < 4 || hits < (ev.Count - 1) * 0.7 || casts - hits > casts * 0.2
            || worst > Math.Max(0.05, gap * 3); // 一次接一次時每次都可以差一點，亂變的也可能接得起來，所以再看整段是不是等距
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

/// <summary>邊看邊算，連續兩次算出一樣的結果就可以停，不用每次都等滿。cast = 測施放時間</summary>
public sealed class SpeedCheck(bool cast)
{
    /// <summary>第幾秒開始算、每隔幾秒再算一次、最多看幾秒</summary>
    public double First => cast ? 4 : 2.5;
    public const double Every = 0.5;
    public double Max => cast ? 13 : 10;

    public CastRate.Result? Rate { get; private set; }
    public (double Seconds, double Step)? Cast { get; private set; }
    public string? Error { get; private set; }
    private double _last;

    /// <summary>用目前看到的畫面算一次；true = 可以停了</summary>
    public bool Look(IReadOnlyList<(double T, int Changed)> frames, IReadOnlyList<int> blue)
    {
        double now;
        if (cast)
        {
            var (sec, step, error) = CastRate.CastTime(frames, blue);
            Error = error; Cast = error == null ? (sec, step) : null; now = error == null ? sec : 0;
        }
        else { Rate = CastRate.Analyze(frames); Error = Rate.Error; now = Error == null ? 1 / Rate.PerSecond : 0; }
        bool same = now > 0 && _last > 0 && Math.Abs(now - _last) <= (cast ? 0.02 : _last * 0.015);
        _last = now;
        return same;
    }
}
