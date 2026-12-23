using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>截遊戲畫面：框住銷售畫面後交給網頁辨識，只會送出框起來的部分</summary>
internal sealed class CaptureForm : Form
{
    private readonly App _app;
    private readonly Action<byte[]> _send;
    private readonly ComboBox _win = Theme.Combo();
    private readonly Label _msg = Theme.Label("");
    private readonly Button _ok, _again;
    private readonly Canvas _view = new() { Dock = DockStyle.Fill, BackColor = Color.Black, Cursor = Cursors.Cross };
    private Bitmap? _img;
    private double[]? _box;
    private PointF? _from;
    private bool _busy, _loading;

    private sealed class Canvas : Panel { public Canvas() { DoubleBuffered = ResizeRedraw = true; } }

    public CaptureForm(App app, Action<byte[]> send)
    {
        _app = app; _send = send;
        Theme.Apply(this, "截遊戲畫面", new Size(1000, 680));
        MinimumSize = new Size(520, 360); MinimizeBox = false; ShowInTaskbar = false; StartPosition = FormStartPosition.CenterParent;
        _box = Crop.Valid(app.Config.Game.SaleBox) ? app.Config.Game.SaleBox : null;

        var bar = Theme.Flow(); bar.Dock = DockStyle.Top; bar.Padding = new Padding(8, 4, 8, 4); bar.BackColor = Theme.Panel;
        _win.Width = 300;
        _ok = Theme.Button("辨識", Send, true); _again = Theme.Button("重新截圖", () => _ = Shoot());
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
        _view.MouseUp += (_, _) => { _from = null; ShowState(); };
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
                // 遊戲沒有回應時截圖會卡住，所以在背景截，最多等 3 秒
                var shot = Task.Run(() => Native.CaptureWindow(t.Handle));
                Bitmap? bmp = null;
                if (await Task.WhenAny(shot, Task.Delay(3000)) == shot) bmp = await shot;
                else _ = shot.ContinueWith(x => { if (x.Status == TaskStatus.RanToCompletion) x.Result?.Dispose(); });
                if (IsDisposed) { bmp?.Dispose(); return; }
                if (bmp == null || Blank(bmp))
                {
                    // 有些電腦截不到被擋住的遊戲：先把遊戲切到最上層，從螢幕上截，再切回來
                    bmp?.Dispose(); bmp = null;
                    Native.SetForegroundWindow(t.Handle);
                    await Task.Delay(400);
                    if (IsDisposed) return;
                    if (Native.IsForeground(t.Handle)) bmp = Native.CaptureScreen(t.Handle);
                    Activate();
                    if (bmp != null && Blank(bmp)) { bmp.Dispose(); bmp = null; }
                }
                _img = bmp;
                if (bmp == null) error = "截不到遊戲畫面。請改用 Win + Shift + S 框選，再按「貼上銷售截圖」。";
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
        _msg.Text = text ?? (_box == null ? "用滑鼠框住銷售畫面，要包含物品名稱、銷售完畢和價格。" : "範圍正確就按「辨識」（Enter）；不對的話直接重新框選。範圍會記住。");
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
        var r = Crop.ToPixels(_box, _img.Width, _img.Height);
        if (r.W < 1 || r.H < 1) return;
        using var part = _img.Clone(new Rectangle(r.L, r.T, r.W, r.H), PixelFormat.Format24bppRgb);
        using var ms = new MemoryStream();
        part.Save(ms, ImageFormat.Png);
        var g = _app.Config.Game;
        (g.Exe, g.Title, g.SaleBox) = (t.Exe, t.Title, _box);
        _app.SaveSoon();
        Close();
        _send(ms.ToArray());
    }
}
