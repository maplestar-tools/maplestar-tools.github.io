using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>技能測速：按快捷鍵後，連續看遊戲的 MP 數字 最多 10 秒。只看框起來的那一小塊，畫面不存檔也不送出</summary>
internal sealed class SpeedTest(App app)
{
    /// <summary>true = 測「放一下的技能要多久」，false = 測每秒幾次</summary>
    public bool CastMode { get; private set; }
    public double? LastCast { get; private set; }          // 施放時間（秒），已對齊 0.03 秒
    private readonly List<double> _casts = [];             // 最近幾次量到的，還沒對齊，新的在前
    public bool SameAsMain { get; private set; }           // 和主要技能差不多久：也可能是冷卻技能沒放出來
    /// <summary>換成測哪一種；clear = 換一招測，之前的結果不要混在一起</summary>
    public void SetMode(bool cast, bool clear = false) { if (_running || (CastMode == cast && !clear)) return; CastMode = cast; Last = null; LastCast = null; Message = ""; History.Clear(); _casts.Clear(); Changed?.Invoke(); }
    private bool _running;
    private volatile bool _stop; // 測到一半再按一次快捷鍵：停止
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
        if (_running) { _stop = true; return; }
        _stop = false;
        bool cast = CastMode; double step = 0; var check = new SpeedCheck(cast);
        _running = true; Last = null; LastCast = null; Message = cast ? "等 1 秒，放一次冷卻技能，馬上按住主要技能，聽到第二聲再放開" : "請一直按住技能，聽到第二聲再放開"; Changed?.Invoke();
        string? error; Bitmap? pic = null; CastRate.Result? r = null; List<(double T, int Changed)> frames = []; List<int> blue = [];
        try
        {
            var (where, why) = Locate();
            error = why;
            if (where is { } w)
            {
                app.Voice.Say("", "beep:ding", 0);
                if (!cast) await Task.Delay(500); // 測施放時間時，使用者一聽到聲音就會放，不能等。其他時候 等提示音響完，也讓技能先穩定下來
                (frames, blue, pic, error) = await Task.Run(() => Watch(w.Handle, w.Area, check, () => _stop));
                if (error == null)
                {
                    error = check.Error; r = check.Rate;
                    if (check.Cast is { } c) { (LastCast, step) = c; SameAsMain = Math.Abs(c.Seconds / step - 1) < 0.3; }
                }
            }
        }
        catch (Exception ex) { error = "測速失敗：" + ex.Message; }
        _running = false;
        Last = error == null ? r : null; Message = error ?? "";
        if (Last is { } ok) { History.Insert(0, $"每秒 {ok.Rate:0.00} 次"); if (History.Count > 5) History.RemoveAt(5); }
        double raw = LastCast ?? 0;
        if (LastCast != null)
        {
            _casts.Insert(0, raw); if (_casts.Count > 5) _casts.RemoveAt(5);
            LastCast = CastRate.CastShown(_casts);
            History.Insert(0, $"{CastRate.CastShown([raw]):0.00} 秒"); if (History.Count > 5) History.RemoveAt(5);
        }
        if (pic != null) { var old = Picture; Picture = pic; Changed?.Invoke(); old?.Dispose(); } else Changed?.Invoke();
        Details = $"結果：{(LastCast is { } y ? $"施放 {raw:0.000} 秒（顯示 {y:0.00}），主要技能 {step:0.000} 秒一次" : Last is { } x ? $"{x.PerSecond:0.000} 次／秒（顯示 {x.Rate:0.00}），共 {x.Casts} 次" : error)}\n範圍：{pic?.Width}×{pic?.Height}，每秒 {r?.Fps:0.0} 張，共 {frames.Count} 張\n"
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
    private static (List<(double, int)> Frames, List<int> Blue, Bitmap Picture, string? Error) Watch(IntPtr game, Rc a, SpeedCheck check, Func<bool> stop)
    {
        var bmp = new Bitmap(a.W, a.H, PixelFormat.Format32bppRgb);
        var frames = new List<(double T, int Changed)>(); Task<bool>? look = null; double again = check.First; bool done = false; int edge = -1; var blue = new List<int>();
        int[] now = new int[a.W * a.H], old = new int[a.W * a.H];
        string? error = null;
        using (var g = Graphics.FromImage(bmp))
        {
            // Windows 平常最短只能等 15 毫秒，測速時改成 1 毫秒，結束就還原
            Native.FineTimer(true);
            var sw = Stopwatch.StartNew();
            try
            {
                for (double next = 0; sw.Elapsed.TotalSeconds < check.Max;)
                {
                    // 每 0.5 秒算一次，連續兩次一樣就結束，不用等滿。在另一個執行緒算，才不會漏看
                    if (look is { IsCompleted: true }) { if (done = look.GetAwaiter().GetResult()) break; look = null; again += SpeedCheck.Every; }
                    if (look == null && sw.Elapsed.TotalSeconds >= again) { var copy = frames.ToList(); var width = blue.ToList(); look = Task.Run(() => check.Look(copy, width)); }
                    if (stop()) { error = "已停止。要重新測，再按一次快捷鍵。"; break; }
                    if (!Native.IsForeground(game)) { error = "測到一半離開了遊戲，請再測一次。"; break; }
                    g.CopyFromScreen(a.L, a.T, 0, 0, bmp.Size);
                    double t = sw.Elapsed.TotalSeconds;
                    var data = bmp.LockBits(new Rectangle(0, 0, a.W, a.H), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
                    Marshal.Copy(data.Scan0, now, 0, now.Length); // 每個像素 4 個位元組，列與列之間沒有空隙
                    bmp.UnlockBits(data);
                    var (count, right) = CastRate.Blue(now, a.W);
                    frames.Add((t, frames.Count == 0 ? 0 : CastRate.Changes(now, old, a.W, right, edge)));
                    blue.Add(count); edge = right;
                    (now, old) = (old, now);
                    // 最快的技能每秒 16 次，看到每秒 100 張左右就夠，不要讓遊戲變慢
                    next = Math.Max(next + 0.01, t);
                    while (sw.Elapsed.TotalSeconds < next) Thread.Sleep(1);
                }
            }
            finally { Native.FineTimer(false); }
        }
        if (!done && error == null) { look?.Wait(); check.Look(frames, blue); } // 看到最後都沒有兩次一樣，用全部的畫面再算一次
        return (frames, blue, bmp, error);
    }
}
