using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>這次框選要做什麼。Done 收到：框起來的圖（PNG）、範圍（比例）、遊戲畫面的寬高比</summary>
internal sealed record CaptureJob(string Title, string Hint, string Ok, double[]? Box, Action<byte[], double[], double> Done);

/// <summary>截遊戲畫面並框選（販售截圖、練功計時共用），只會用到框起來的部分</summary>
internal sealed class CaptureForm : Form
{
    private readonly App _app;
    private readonly CaptureJob _job;
    private readonly ComboBox _win = Theme.Combo();
    private readonly Label _msg = Theme.Label("");
    private readonly Button _ok, _again;
    private readonly Canvas _view = new() { Dock = DockStyle.Fill, BackColor = Color.Black, Cursor = Cursors.Cross };
    private Bitmap? _img;
    private double[]? _box;
    private PointF? _from;
    private bool _busy, _loading;

    private sealed class Canvas : Panel { public Canvas() { DoubleBuffered = ResizeRedraw = true; } }

    public CaptureForm(App app, CaptureJob job)
    {
        _app = app; _job = job;
        Theme.Apply(this, job.Title, new Size(1000, 680));
        MinimumSize = new Size(520, 360); MinimizeBox = false; ShowInTaskbar = false; StartPosition = FormStartPosition.CenterParent;
        _box = Crop.Valid(job.Box) ? job.Box : null;

        var bar = Theme.Flow(); bar.Dock = DockStyle.Top; bar.Padding = new Padding(8, 4, 8, 4); bar.BackColor = Theme.Panel;
        _win.Width = 300;
        _ok = Theme.Button(job.Ok, Send, true); _again = Theme.Button("重新截圖", () => _ = Shoot());
        bar.Controls.AddRange([Theme.Label("遊戲視窗"), _win, _again, _ok]);
        _msg.ForeColor = Theme.Accent; _msg.UseMnemonic = false;
        var note = Theme.Flow(); note.Dock = DockStyle.Top; note.Padding = new Padding(8, 0, 8, 0); note.Controls.Add(_msg);
        Controls.Add(_view); Controls.Add(note); Controls.Add(bar);
        AcceptButton = _ok;
        KeyPreview = true;
        KeyDown += (_, e) => { if (e.KeyCode == Keys.Escape && !_win.DroppedDown) Close(); };

        _win.DropDown += (_, _) => LoadWindows();
        _win.SelectedIndexChanged += (_, _) => { if (!_loading) _ = Shoot(); };
        _view.Paint += (_, e) => Draw(e.Graphics);
        _view.MouseDown += (_, e) => { if (e.Button == MouseButtons.Left && _img != null && !_busy) { _from = ToImage(e.Location); _box = null; ShowState(); } };
        _view.MouseMove += (_, e) => { if (_from is { } a && _img != null) { var b = ToImage(e.Location); _box = Crop.FromDrag(a.X, a.Y, b.X, b.Y, _img.Width, _img.Height); _view.Invalidate(); } };
        _view.MouseUp += (_, _) => { _from = null; ShowState(); if (_ok.Enabled) _ok.Focus(); }; // 框完按 Enter 就是確定
        ShowState();
    }

    private Native.WindowInfo? Target => _win.SelectedItem as Native.WindowInfo;

    protected override void OnShown(EventArgs e) { base.OnShown(e); LoadWindows(); _ = Shoot(); }
    protected override void Dispose(bool disposing) { if (disposing) _img?.Dispose(); base.Dispose(disposing); }

    private void LoadWindows()
    {
        var old = Target;
        var list = Native.ListWindows();
        _loading = true;
        _win.Items.Clear(); _win.Items.AddRange([.. list]);
        _win.SelectedItem = list.FirstOrDefault(w => w.Handle == old?.Handle) ?? Native.FindGame(list, _app.Config.Game);
        _loading = false;
    }

    /// <summary>截一次選到的視窗</summary>
    private async Task Shoot()
    {
        if (_busy) return;
        _busy = true; _from = null;
        _img?.Dispose(); _img = null;
        ShowState("截圖中…");
        string? error = null;
        try
        {
            if (Target is not { } t) error = "請先開遊戲，再從「遊戲視窗」選擇。";
            else if (!Native.IsWindow(t.Handle)) { LoadWindows(); error = "剛才選的視窗已經關閉，請重新選擇。"; }
            else if (Native.IsMinimized(t.Handle)) error = "遊戲縮到最小了。請先打開遊戲視窗，再按「重新截圖」。";
            else
            {
                var bmp = await Grab(t.Handle);
                if (IsDisposed) { bmp?.Dispose(); return; }
                _img = bmp;
                if (bmp == null) error = "截不到遊戲畫面。請確認選到的是遊戲視窗，再按「重新截圖」。";
            }
        }
        catch (Exception ex) { error = "截圖失敗：" + ex.Message; }
        finally
        {
            _busy = false;
            // 焦點不要留在選單上，不然滾輪會不小心換掉視窗
            if (!IsDisposed) { ShowState(error); if (ContainsFocus) (_ok.Enabled ? _ok : _again).Focus(); }
        }
    }

    /// <summary>截一個視窗；截不到回傳 null。需要切換視窗時，截完會切回原本的</summary>
    public static async Task<Bitmap?> Grab(IntPtr h)
    {
        // 遊戲沒有回應時截圖會卡住，所以在背景截，最多等 3 秒
        var shot = Task.Run(() => Native.CaptureWindow(h));
        Bitmap? bmp = null;
        if (await Task.WhenAny(shot, Task.Delay(3000)) == shot) bmp = await shot;
        else _ = shot.ContinueWith(x => { if (x.Status == TaskStatus.RanToCompletion) x.Result?.Dispose(); });
        if (bmp != null && !Blank(bmp)) return bmp;
        bmp?.Dispose();
        // 有些電腦截不到被擋住的遊戲：先把遊戲切到最上層，從螢幕上截，再切回來
        var back = Native.Foreground();
        Native.SetForegroundWindow(h);
        await Task.Delay(400);
        bmp = Native.IsForeground(h) ? Native.CaptureScreen(h) : null;
        if (back != h && Native.IsWindow(back)) Native.SetForegroundWindow(back);
        if (bmp != null && Blank(bmp)) { bmp.Dispose(); bmp = null; }
        return bmp;
    }

    /// <summary>找上次框選時選的遊戲；要是同一個程式才算，避免截到別的視窗</summary>
    public static Native.WindowInfo? FindGame(GameWindowConfig g) =>
        Native.FindGame(Native.ListWindows(), g) is { } t && t.Exe == g.Exe && (t.Exe != "" || t.Title == g.Title) ? t : null;

    /// <summary>框過一次之後直接截，不開視窗；需要使用者處理時（找不到遊戲、縮到最小、比例變了、截不到）回傳 null</summary>
    public static async Task<byte[]?> Direct(GameWindowConfig g)
    {
        if (!Crop.Valid(g.SaleBox)) return null;
        try
        {
            if (FindGame(g) is not { } t || Native.IsMinimized(t.Handle)) return null;
            var c = Native.Geometry(t.Handle).Client;
            if (!Crop.SameShape(g.SaleAspect, c.W, c.H)) return null;
            using var img = await Grab(t.Handle);
            return img == null ? null : Cut(img, g.SaleBox!);
        }
        catch (Exception) { return null; } // 改開框選視窗，由那邊顯示原因
    }

    /// <summary>剪下框起來的部分，存成 PNG</summary>
    public static byte[]? Cut(Bitmap img, double[] box)
    {
        var r = Crop.ToPixels(box, img.Width, img.Height);
        if (r.W < 1 || r.H < 1) return null;
        using var part = img.Clone(new Rectangle(r.L, r.T, r.W, r.H), PixelFormat.Format24bppRgb);
        using var ms = new MemoryStream();
        part.Save(ms, ImageFormat.Png);
        return ms.ToArray();
    }

    /// <summary>整張同一個顏色（多半是全黑），代表沒截到</summary>
    private static bool Blank(Bitmap b)
    {
        int first = b.GetPixel(b.Width / 2, b.Height / 2).ToArgb();
        for (int y = 0; y < 24; y++) for (int x = 0; x < 24; x++)
            if (b.GetPixel((b.Width - 1) * x / 23, (b.Height - 1) * y / 23).ToArgb() != first) return false;
        return true;
    }

    private void ShowState(string? text = null)
    {
        _ok.Enabled = !_busy && _img != null && _box != null; _again.Enabled = !_busy;
        _msg.Text = text ?? (_box == null ? _job.Hint : $"範圍正確就按「{_job.Ok}」（Enter）；不對的話直接重新框選。範圍會記住，之後不會再跳出這個視窗。");
        _view.Invalidate();
    }

    // ----- 畫面 -----
    private RectangleF Area()
    {
        if (_img == null) return default;
        float s = Math.Min((float)_view.Width / _img.Width, (float)_view.Height / _img.Height);
        return new((_view.Width - _img.Width * s) / 2, (_view.Height - _img.Height * s) / 2, _img.Width * s, _img.Height * s);
    }

    private PointF ToImage(Point p) { var a = Area(); return new((p.X - a.X) * _img!.Width / a.Width, (p.Y - a.Y) * _img.Height / a.Height); }

    private void Draw(Graphics g)
    {
        if (_img == null || _view.Width < 1 || _view.Height < 1) return;
        var a = Area();
        g.InterpolationMode = InterpolationMode.HighQualityBilinear;
        g.DrawImage(_img, a);
        if (_box is not { } b) return;
        var r = new RectangleF(a.X + (float)b[0] * a.Width, a.Y + (float)b[1] * a.Height, (float)b[2] * a.Width, (float)b[3] * a.Height);
        // 框外變暗，看得出來會送出哪一塊
        using (var dark = new SolidBrush(Color.FromArgb(140, 0, 0, 0))) using (var region = new Region(a)) { region.Exclude(r); g.FillRegion(dark, region); }
        using var pen = new Pen(Theme.Accent, 2 * DeviceDpi / 96f);
        g.DrawRectangle(pen, r.X, r.Y, r.Width, r.Height);
    }

    private void Send()
    {
        if (_busy || _img == null || _box == null || Target is not { } t) return;
        if (Cut(_img, _box) is not { } png) return;
        var g = _app.Config.Game;
        (g.Exe, g.Title) = (t.Exe, t.Title);
        double aspect = (double)_img.Width / _img.Height;
        _app.SaveSoon();
        Close();
        _job.Done(png, _box, aspect);
    }
}
