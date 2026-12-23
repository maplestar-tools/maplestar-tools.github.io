using System.Diagnostics;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>練功計時：開始和結束各截一次經驗，直接算出獲得多少</summary>
internal sealed class FarmForm : OverlayForm
{
    private const float W = 280, Hd = 28, Pad = 12;
    private static readonly Color Bg = Color.FromArgb(28, 31, 40), Dim = Color.FromArgb(165, 172, 188), Gold = Color.FromArgb(255, 200, 74), Green = Color.FromArgb(46, 230, 166), Orange = Color.FromArgb(214, 96, 48), Pill = Color.FromArgb(58, 64, 80);

    private enum Phase { Idle, Running, Done }
    private sealed class Shot { public byte[]? Png; public long? Value; public string? Error; } // 一張截圖和讀到的數字

    private readonly App _app;
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 200 };
    private readonly List<(RectangleF Box, Action Click)> _hits = [];
    private Phase _phase;
    private Shot _s = new(), _e = new(), _sm = new(), _em = new(); // 起始、結束經驗；起始、結束楓幣
    private long _t0;               // 開始的時間
    private int _seconds, _minutes; // 這次計時的秒數、開始當下選的分鐘
    private bool _meso, _autoTried, _busy, _askClose;
    private int _run;               // 每次開始或取消加 1，讓還沒回來的辨識作廢
    private long _askAt;            // 什麼時候問的，過幾秒就取消
    private string _msg = "";
    private CaptureForm? _pick;
    private Point _downAt, _origin;
    private bool _down, _moved;

    private FarmConfig Cfg => _app.Config.Farm;
    private double Elapsed => Stopwatch.GetElapsedTime(_t0).TotalSeconds;

    public FarmForm(App app)
    {
        _app = app;
        Text = "練功計時";
        if (Cfg.ExpBox == null) _msg = "第一次使用：按「開始」後先框選經驗的位置";
        _timer.Tick += (_, _) => OnTick();
        Fit();
        Location = KeepOnScreen(Cfg.X, Cfg.Y, Size, wa => new Point(wa.Right - Width - 24, wa.Top + 60));
    }

    protected override void OnShown(EventArgs e) { Fit(); base.OnShown(e); _timer.Start(); }
    protected override void OnFormClosed(FormClosedEventArgs e) { _run++; _timer.Dispose(); _pick?.Close(); base.OnFormClosed(e); }

    private void OnTick()
    {
        if (_phase != Phase.Running) return;
        if (_minutes > 0 && Elapsed >= _minutes * 60 && !_autoTried && !_busy) { _autoTried = true; _ = Stop(); return; }
        if (_askClose && Environment.TickCount64 - _askAt > 4000) { _askClose = false; Show(""); }
        Render();
    }

    private void Show(string msg) { if (IsDisposed) return; _msg = msg; Fit(); }

    // ----- 開始、停止 -----
    private async Task Start(int wait = 0)
    {
        if (_busy) return;
        if (wait > 0) { await Task.Delay(wait); if (IsDisposed || _busy) return; } // 剛關掉框選視窗，等遊戲畫面重新露出來
        if (Cfg.ExpBox == null) { Pick(false, () => _ = Start(400)); return; }
        if (Cfg.Meso && Cfg.MesoBox == null) { Pick(true, () => _ = Start(400)); return; }
        _busy = true; Show("截圖中…");
        var (exp, meso, error, repick) = await Snap(Cfg.Meso);
        _busy = false;
        if (IsDisposed) return;
        if (exp == null)
        {
            Show(error!);
            if (repick) Pick(false);
            return;
        }
        _t0 = Stopwatch.GetTimestamp();
        int run = ++_run;
        _minutes = Cfg.Minutes; _meso = Cfg.Meso; _autoTried = false; _askClose = false;
        _s = new() { Png = exp }; _sm = new() { Png = meso }; _e = new(); _em = new();
        _phase = Phase.Running; Show("");
        // 開始時就先辨識，框錯位置可以馬上發現，不用等時間到
        await Read(_s, _sm);
        if (run != _run || IsDisposed || _phase != Phase.Running) return;
        Show(_s.Value != null ? "" : _s.Error != null ? _s.Error + "，結束時會再試一次" : "讀不到起始經驗，請停止後檢查框選的位置");
    }

    private async Task Stop()
    {
        if (_busy || _phase != Phase.Running) return;
        _busy = true; Show("截圖中…");
        var (exp, meso, error, _) = await Snap(_meso);
        if (IsDisposed) return;
        _seconds = Math.Max(1, (int)Elapsed); // 以截到圖的時間為準
        // 截不到就繼續計時，處理好再按停止，時間仍然是準的
        if (exp == null) { _busy = false; Show(error + "計時還在繼續，處理好再按「停止」。"); return; }
        int run = _run;
        _e = new() { Png = exp }; _em = new() { Png = meso };
        _phase = Phase.Done; Show("辨識中…");
        if (_app.Config.VoiceOn) _app.Voice.Say("練功時間到", _app.Config.VoiceId, _app.Config.VoiceRate);
        await Read(_s, _e, _sm, _em);
        _busy = false;
        if (run == _run && !IsDisposed) ShowResult();
    }

    private async Task Retry()
    {
        if (_busy) return;
        _busy = true; Show("辨識中…");
        await Read(_s, _e, _sm, _em);
        _busy = false;
        ShowResult();
    }

    private void ShowResult()
    {
        string? why = Farm.Problem(_s.Value, _e.Value), err = Array.Find([_s, _e], x => x.Value == null)?.Error;
        Show(why == null ? "" : $"{(err == null ? "" : err + "，")}{why}。可以按「填到網頁」看截圖並修改");
    }

    private void Reset() { _run++; _phase = Phase.Idle; _askClose = false; Show(""); }

    /// <summary>還沒讀到數字的圖才送去辨識，同時送出</summary>
    private static Task Read(params Shot[] shots) => Task.WhenAll(shots.Where(x => x.Png != null && x.Value == null).Select(async x =>
    {
        var (text, error) = await Ocr.Read(x.Png!);
        x.Value = Farm.Number(text); x.Error = error;
    }));

    /// <summary>截一次遊戲，剪出經驗和楓幣。repick = 要重新框選</summary>
    private async Task<(byte[]? Exp, byte[]? Meso, string? Error, bool Repick)> Snap(bool meso)
    {
        try
        {
            if (CaptureForm.FindGame(_app.Config.Game) is not { } t) return (null, null, "找不到遊戲視窗。", true);
            if (Native.IsMinimized(t.Handle)) return (null, null, "遊戲縮到最小了，請先打開。", false);
            var c = Native.Geometry(t.Handle).Client;
            if (!Crop.SameShape(Cfg.ExpAspect, c.W, c.H) || meso && !Crop.SameShape(Cfg.MesoAspect, c.W, c.H)) return (null, null, "遊戲畫面的比例變了，請重新框選。", true);
            using var img = await CaptureForm.Grab(t.Handle);
            if (img == null) return (null, null, "截不到遊戲畫面。", false);
            return (CaptureForm.Cut(img, Cfg.ExpBox!), meso ? CaptureForm.Cut(img, Cfg.MesoBox!) : null, "截不到遊戲畫面。", false);
        }
        catch (Exception ex) { return (null, null, "截圖失敗：" + ex.Message + "。", false); }
    }

    // ----- 框選 -----
    private void Pick(bool meso, Action? then = null)
    {
        if (_pick is { IsDisposed: false }) { _pick.Activate(); return; }
        string what = meso ? "楓幣" : "經驗";
        _pick = new CaptureForm(_app, new($"框選{what}", meso ? "用滑鼠框住楓幣的數字，不要框到旁邊的文字。" : "用滑鼠框住經驗值，要包含數字和後面的 [%]，不要框到旁邊的文字。", "確定", meso ? Cfg.MesoBox : Cfg.ExpBox, (_, box, aspect) =>
        {
            if (meso) (Cfg.MesoBox, Cfg.MesoAspect) = (box, aspect); else (Cfg.ExpBox, Cfg.ExpAspect) = (box, aspect);
            _app.SaveSoon();
            if (IsDisposed) return;
            if (_phase != Phase.Running) Show(then == null ? $"{what}的位置記住了" : "");
            then?.Invoke();
        }));
        _pick.StartPosition = FormStartPosition.CenterScreen;
        _pick.Show();
        _pick.Activate();
    }

    // ----- 填到網頁 -----
    private void Send()
    {
        static string? B(Shot s) => s.Png == null ? null : Convert.ToBase64String(s.Png);
        _app.SendToSite(new
        {
            type = "exp-result", seconds = _seconds, minutes = _minutes, meso = _meso,
            start = _s.Value, end = _e.Value, startMeso = _sm.Value, endMeso = _em.Value,
            images = new { start = B(_s), end = B(_e), startMeso = B(_sm), endMeso = B(_em) },
        });
    }

    // ----- 滑鼠 -----
    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        _downAt = Cursor.Position; _origin = Location; _down = true; _moved = false; Capture = true;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        if (!_down) { Cursor = Hit(e.Location) != null ? Cursors.Hand : Cursors.SizeAll; return; }
        int dx = Cursor.Position.X - _downAt.X, dy = Cursor.Position.Y - _downAt.Y;
        if (!_moved && Math.Abs(dx) + Math.Abs(dy) <= 5 * Dpi) return;
        _moved = true; Location = new Point(_origin.X + dx, _origin.Y + dy); Render();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Right) { ShowMenu(); return; }
        if (e.Button != MouseButtons.Left || !_down) return;
        _down = false; Capture = false;
        if (_moved) { (Cfg.X, Cfg.Y) = (Left, Top); _app.SaveSoon(); }
        else Hit(e.Location)?.Invoke();
    }

    private Action? Hit(Point p) => _hits.LastOrDefault(h => h.Box.Contains(p.X / Dpi, p.Y / Dpi)).Click;

    private void TryClose()
    {
        // 計時中不小心點到 × 不要整個不見
        if (_phase == Phase.Running && !_askClose) { _askClose = true; _askAt = Environment.TickCount64; Show("還在計時，再按一次 × 就會放棄並關閉"); return; }
        Close();
    }

    /// <summary>主視窗的按鈕再按一次：沒在計時就關掉，計時中不動作</summary>
    public void TryCloseFromMenu() { if (_phase != Phase.Running && !_busy) Close(); else Render(); }

    private void ShowMenu()
    {
        var m = new ContextMenuStrip();
        if (_phase == Phase.Running) { m.Items.Add("放棄這次計時", null, (_, _) => { if (!_busy) Reset(); }); m.Items.Add(new ToolStripSeparator()); }
        bool idle = _phase != Phase.Running; // 計時中換位置，前後兩張會對不起來
        m.Items.Add(new ToolStripMenuItem("重新框選經驗", null, (_, _) => Pick(false)) { Enabled = idle });
        m.Items.Add(new ToolStripMenuItem("同時計算楓幣", null, (_, _) => { Cfg.Meso = !Cfg.Meso; _app.SaveSoon(); Render(); }) { Checked = Cfg.Meso, Enabled = idle });
        if (Cfg.Meso) m.Items.Add(new ToolStripMenuItem("重新框選楓幣", null, (_, _) => Pick(true)) { Enabled = idle });
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add("開啟工具箱網頁", null, (_, _) => _app.ShowMain());
        Popup(m);
    }

    // ----- 畫面 -----
    private static Font F(float px, FontStyle st = FontStyle.Bold) => new("Microsoft JhengHei UI", px, st, GraphicsUnit.Pixel);
    private static readonly StringFormat Left_ = new(StringFormatFlags.NoWrap) { LineAlignment = StringAlignment.Center }, Right_ = new(StringFormatFlags.NoWrap) { LineAlignment = StringAlignment.Center, Alignment = StringAlignment.Far };

    /// <summary>依內容決定高度後重畫</summary>
    private void Fit()
    {
        float h;
        using (var bmp = new Bitmap(1, 1)) using (var g = Graphics.FromImage(bmp)) h = Compose(g, false);
        Size = new Size((int)(W * Dpi), (int)Math.Ceiling(h * Dpi));
        Render();
    }

    protected override void Draw(Graphics g)
    {
        g.ScaleTransform(Dpi, Dpi);
        using (var b = new SolidBrush(A(90, Bg))) using (var p = Round(new(0, 0, Width / Dpi, Height / Dpi), 16)) g.FillPath(b, p);
        Compose(g, true);
    }

    /// <summary>由上往下排；draw = false 只算高度</summary>
    private float Compose(Graphics g, bool draw)
    {
        if (draw) _hits.Clear();
        void Str(string s, float px, Color c, RectangleF r, StringFormat f, FontStyle st = FontStyle.Bold)
        {
            if (!draw) return;
            using var font = F(px, st); using var br = new SolidBrush(c); g.DrawString(s, font, br, r, f);
        }
        void Btn(string s, RectangleF r, Color bg, Action click, bool on = true, float px = 13)
        {
            if (!draw) return;
            using (var b = new SolidBrush(on ? bg : A(45, bg))) using (var p = Round(r, 10)) g.FillPath(b, p);
            Str(s, px, on ? Color.White : Dim, RectangleF.Inflate(r, 6, 0), Center); // 文字框放寬一點，窄的按鈕才不會被切字
            if (on) _hits.Add((r, click));
        }
        float y = 2, iw = W - Pad * 2;
        Str("練功計時", 13, Dim, new(Pad, y, 100, Hd - 2), Left_);
        Btn("×", new(W - 30, y + 3, 24, 20), Color.Transparent, TryClose);
        y += Hd;

        if (_phase == Phase.Done)
        {
            void Row(string label, string value, Color c, float px = 15) { Str(label, 13, Dim, new(Pad, y, iw, 22), Left_, FontStyle.Regular); Str(value, px, c, new(Pad, y, iw, 22), Right_); y += 23; }
            Row("計時", Farm.Clock(_seconds), Color.White);
            if (Farm.Problem(_s.Value, _e.Value) == null)
            {
                long gain = _e.Value!.Value - _s.Value!.Value;
                Row("獲得經驗", gain.ToString("N0"), Green, 18);
                // 選 1 分是量桑拿：固定每分鐘給一次，直接用總經驗換算
                if (_minutes == 1) foreach (int h in new[] { 8, 16, 20 }) Row($"{h} 小時（桑拿）", (gain * 60 * h).ToString("N0"), Gold);
                else foreach (int m in new[] { 10, 30 }) Row($"每 {m} 分鐘", Farm.Per(gain, _seconds, m * 60).ToString("N0"), Gold);
            }
            else if (!_busy) { Row("起始經驗", _s.Value?.ToString("N0") ?? "—", Color.White); Row("結束經驗", _e.Value?.ToString("N0") ?? "—", Color.White); }
            if (_meso && !_busy)
            {
                if (_sm.Value is { } a && _em.Value is { } b) { Row("獲得楓幣", (b - a).ToString("N0"), Color.White); if (_minutes != 1) Row("每 10 分鐘", Farm.Per(b - a, _seconds, 600).ToString("N0"), Color.White); }
                else Row("獲得楓幣", "讀不到", Dim);
            }
        }
        else
        {
            double left = _phase == Phase.Running ? _minutes > 0 ? _minutes * 60 - Elapsed : Elapsed : Cfg.Minutes * 60;
            // 倒數時無條件進位，才會從 10:00 開始、到 00:00 剛好結束
            Str(Farm.Clock(_phase == Phase.Running && _minutes > 0 ? Math.Ceiling(Math.Max(0, left)) : left), 38, _phase == Phase.Running ? Gold : Color.White, new(0, y - 2, W, 46), Center);
            y += 46;
            if (_phase == Phase.Idle)
            {
                float n = Farm.MinuteChoices.Length, bw = (iw - (n - 1) * 4) / n;
                for (int i = 0; i < n; i++)
                {
                    int m = Farm.MinuteChoices[i];
                    Btn(m == 0 ? "不限" : $"{m}分", new(Pad + i * (bw + 4), y, bw, 24), m == Cfg.Minutes ? Orange : Pill, () => { Cfg.Minutes = m; _app.SaveSoon(); Show(_msg); }, px: 12);
                }
                y += 30;
                if (Cfg.Minutes == 1) { Str("選 1 分可以算桑拿經驗", 12, Dim, new(Pad, y, iw, 18), Center, FontStyle.Regular); y += 20; }
            }
            else { Str("起始經驗", 13, Dim, new(Pad, y, iw, 22), Left_, FontStyle.Regular); Str(_s.Value?.ToString("N0") ?? "—", 15, Color.White, new(Pad, y, iw, 22), Right_); y += 25; }
        }

        if (_msg != "")
        {
            using var f = F(12, FontStyle.Regular);
            float mh = g.MeasureString(_msg, f, (int)iw).Height + 2;
            if (draw) { using var br = new SolidBrush(Color.FromArgb(255, 190, 110)); g.DrawString(_msg, f, br, new RectangleF(Pad, y, iw, mh)); }
            y += mh + 2;
        }

        y += 6;
        float half = (iw - 8) / 2;
        switch (_phase)
        {
            case Phase.Idle: Btn("開始", new(Pad, y, iw, 30), Orange, () => _ = Start(), !_busy); break;
            case Phase.Running: Btn("停止", new(Pad, y, iw, 30), Pill, () => _ = Stop(), !_busy); break;
            case Phase.Done:
                // 辨識服務出錯時可以用同一張圖再試；其他情況就是再來一次
                bool failed = new[] { _s, _e }.Any(x => x.Value == null && x.Error != null);
                if (failed) { Btn("重新辨識", new(Pad, y, iw, 30), Orange, () => _ = Retry(), !_busy); y += 36; }
                Btn("再來一次", new(Pad, y, half, 30), failed ? Pill : Orange, Reset, !_busy);
                Btn("填到網頁", new(Pad + half + 8, y, half, 30), Pill, Send, !_busy);
                break;
        }
        return y + 30 + Pad;
    }
}
