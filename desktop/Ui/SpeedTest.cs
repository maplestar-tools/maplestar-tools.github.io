using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>技能測速：按快捷鍵後，連續看遊戲的 MP 數字 5～10 秒。只看框起來的那一小塊，畫面不存檔也不送出</summary>
internal sealed class SpeedTest(App app)
{
    /// <summary>true = 測「放一下的技能要多久」，false = 測每秒幾次</summary>
    public bool CastMode { get; private set; }
    public double Seconds => CastMode ? 8 : 5;
    /// <summary>慢的技能（例如 0.8 秒一次）看 5 秒次數不夠，還看不出來時最多看到這麼久</summary>
    public double MaxSeconds => CastMode ? 13 : 10;
    public double? LastCast { get; private set; }          // 施放時間（秒）
    public bool SameAsMain { get; private set; }           // 和主要技能差不多久：也可能是冷卻技能沒放出來
    public void SetMode(bool cast) { if (_running || CastMode == cast) return; CastMode = cast; Last = null; LastCast = null; Message = ""; History.Clear(); Changed?.Invoke(); }
    private bool _running;
    public bool Running => _running;
    public string Message { get; private set; } = "";      // 還沒測到數字時要顯示的原因
    public CastRate.Result? Last { get; private set; }
    public List<string> History { get; } = [];             // 最近幾次的結果，新的在前
    public string Details { get; private set; } = "";      // 給開發者看的紀錄
    public Bitmap? Picture { get; private set; }           // 最後看到的那一小塊，讓使用者確認有沒有框對
    public event Action? Changed;

    /// <summary>在遊戲裡按快捷鍵：響一聲開始，結束時用提示音說有沒有測到</summary>
    public async Task Start()
    {
        if (_running) return;
        bool cast = CastMode; double secs = Seconds, max = MaxSeconds, step = 0;
        _running = true; Last = null; LastCast = null; Message = cast ? "測速中…先放一次冷卻技能，馬上按住主要技能" : "測速中…請一直按住技能"; Changed?.Invoke();
        string? error; Bitmap? pic = null; CastRate.Result? r = null; List<(double T, int Changed)> frames = []; List<int> blue = [];
        try
        {
            var (where, why) = Locate();
            error = why;
            if (where is { } w)
            {
                app.Voice.Say("", "beep:ding", 0);
                if (!cast) await Task.Delay(500); // 測施放時間時，使用者一聽到聲音就會放，不能等。其他時候 等提示音響完，也讓技能先穩定下來
                (frames, blue, pic, error) = await Task.Run(() => Watch(w.Handle, w.Area, secs, max, f => (cast ? CastRate.CastTime(f).Error : CastRate.Analyze(f).Error) == null));
                if (error == null && cast) { double sec; (sec, step, error) = CastRate.CastTime(frames); if (error == null) { LastCast = sec; SameAsMain = Math.Abs(sec / step - 1) < 0.3; } }
                else if (error == null) { r = CastRate.Analyze(frames); error = r.Error; }
            }
        }
        catch (Exception ex) { error = "測速失敗：" + ex.Message; }
        _running = false;
        Last = error == null ? r : null; Message = error ?? "";
        if (Last is { } ok) { History.Insert(0, $"每秒 {ok.Rate:0.00} 次"); if (History.Count > 5) History.RemoveAt(5); }
        if (LastCast is { } took) { History.Insert(0, $"{took:0.00} 秒"); if (History.Count > 5) History.RemoveAt(5); }
        if (pic != null) { var old = Picture; Picture = pic; Changed?.Invoke(); old?.Dispose(); } else Changed?.Invoke();
        Details = $"結果：{(LastCast is { } y ? $"施放 {y:0.000} 秒，主要技能 {step:0.000} 秒一次" : Last is { } x ? $"{x.PerSecond:0.000} 次／秒（顯示 {x.Rate:0.00}），共 {x.Casts} 次" : error)}\n範圍：{pic?.Width}×{pic?.Height}，每秒 {r?.Fps:0.0} 張，共 {frames.Count} 張\n"
            + $"改變的時間：{string.Join(" ", (r?.Events ?? []).Select(t => t.ToString("0.000")))}\n"
            + $"每張變了幾點：{string.Join(" ", frames.Where(f => f.Changed > 0).Select(f => $"{f.T:0.000}:{f.Changed}"))}\n"
            // 藍色寬度只列有變的那幾張，看得出是一次變長還是慢慢變長
            + $"藍色寬度：{string.Join(" ", blue.Select((w, i) => (w, i)).Where(x => x.i == 0 || x.w != blue[x.i - 1]).Select(x => $"{frames[x.i].T:0.000}:{x.w}"))}";
        app.Voice.Shot(Last != null || LastCast != null);
    }

    /// <summary>遊戲視窗和 MP 數字在螢幕上的位置；不能測時回傳原因</summary>
    private ((IntPtr Handle, Rc Area)? Where, string? Error) Locate()
    {
        var g = app.Config.Game;
        var (box, aspect) = g.ShotBox(ShotKind.Mp);
        if (!Crop.Valid(box)) return (null, "還沒框選 MP。請先按「框選 MP」。");
        if (Native.FindGame(Native.ListWindows(), g) is not { } t || !Native.IsForeground(t.Handle)) return (null, "要在遊戲裡按快捷鍵才能測。");
        var c = Native.Geometry(t.Handle).Client;
        if (!Crop.SameShape(aspect, c.W, c.H)) return (null, "遊戲視窗的比例變了，請重新框選 MP。");
        var r = Crop.ToPixels(box!, c.W, c.H);
        return ((t.Handle, new Rc(c.L + r.L, c.T + r.T, c.L + r.R, c.T + r.B)), null);
    }

    /// <summary>連續截那一小塊，記下每張和前一張差多少。在背景執行，不會卡住畫面</summary>
    private static (List<(double, int)> Frames, List<int> Blue, Bitmap Picture, string? Error) Watch(IntPtr game, Rc a, double seconds, double max, Func<List<(double T, int Changed)>, bool> clear)
    {
        var bmp = new Bitmap(a.W, a.H, PixelFormat.Format32bppRgb);
        var frames = new List<(double T, int Changed)>(); Task<bool>? check = null; double again = seconds; var blue = new List<int>();
        int[] now = new int[a.W * a.H], old = new int[a.W * a.H];
        string? error = null;
        using (var g = Graphics.FromImage(bmp))
        {
            // Windows 平常最短只能等 15 毫秒，測速時改成 1 毫秒，結束就還原
            Native.FineTimer(true);
            var sw = Stopwatch.StartNew();
            try
            {
                for (double next = 0; sw.Elapsed.TotalSeconds < max;)
                {
                    // 時間到了先算算看，算得出來就結束，不然繼續看，2.5 秒後再算。在另一個執行緒算，才不會漏看
                    if (check is { IsCompleted: true }) { if (check.IsFaulted || check.Result) break; check = null; again = sw.Elapsed.TotalSeconds + 2.5; }
                    if (check == null && sw.Elapsed.TotalSeconds >= again) { var copy = frames.ToList(); check = Task.Run(() => clear(copy)); }
                    if (!Native.IsForeground(game)) { error = "測到一半離開了遊戲，請再測一次。"; break; }
                    g.CopyFromScreen(a.L, a.T, 0, 0, bmp.Size);
                    double t = sw.Elapsed.TotalSeconds;
                    var data = bmp.LockBits(new Rectangle(0, 0, a.W, a.H), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                    Marshal.Copy(data.Scan0, now, 0, now.Length); // 每個像素 4 個位元組，列與列之間沒有空隙
                    bmp.UnlockBits(data);
                    frames.Add((t, frames.Count == 0 ? 0 : Diff(now, old)));
                    blue.Add(CastRate.BlueWidth(now, a.W)); // MP 變多還是變少，先記下來看能不能分辨
                    (now, old) = (old, now);
                    // 最快的技能每秒 16 次，看到每秒 100 張左右就夠，不要讓遊戲變慢
                    next = Math.Max(next + 0.01, t);
                    while (sw.Elapsed.TotalSeconds < next) Thread.Sleep(1);
                }
            }
            finally { Native.FineTimer(false); }
        }
        return (frames, blue, bmp, error);
    }

    /// <summary>顏色明顯不同的像素有幾個</summary>
    private static int Diff(int[] a, int[] b)
    {
        int n = 0;
        for (int i = 0; i < a.Length; i++)
        {
            int x = a[i], y = b[i];
            if (Math.Abs((x >> 16 & 255) - (y >> 16 & 255)) + Math.Abs((x >> 8 & 255) - (y >> 8 & 255)) + Math.Abs((x & 255) - (y & 255)) > 90) n++;
        }
        return n;
    }
}
