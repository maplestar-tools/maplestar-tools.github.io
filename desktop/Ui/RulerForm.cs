using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>血條刻度：疊在王的血條上的透明尺，每 2.5% 一格。拖曳移動、拖兩端改長度、點刻度標記、右鍵開選單</summary>
internal sealed class RulerForm : OverlayForm
{
    private const float Side = 16; // 左右留白
    private readonly App _app;
    private enum Drag { None, Pending, Move, Left, Right }
    private Drag _drag;
    private Point _downAt; private Rectangle _origin;

    private RulerConfig Cfg => _app.Config.Ruler;
    private List<int> Marks => _app.RulerMarks; // 有開打王計時就是目前這隻王的，沒開是預設那組

    public RulerForm(App app)
    {
        _app = app;
        Text = "血條刻度";
        Size = new Size(Cfg.Width, (int)(Cfg.Height * Dpi));
        Location = KeepOnScreen(Cfg.X, Cfg.Y, Size, wa => new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + 60));
    }

    protected override void OnShown(EventArgs e) { Height = (int)(Cfg.Height * Dpi); base.OnShown(e); }

    /// <summary>設定裡改了高度：上緣不動，往下變高</summary>
    public void ApplyHeight() { Height = (int)(Cfg.Height * Dpi); Render(); }

    private float TickX(int i) => Side * Dpi + (Width - 2 * Side * Dpi) * i / 40f;

    protected override void Draw(Graphics g)
    {
        float d = Dpi, H = Height / d; // H = 100% 縮放時的高度
        using (var b = new SolidBrush(A(Cfg.BaseAlpha, Color.FromArgb(20, 22, 28)))) using (var p = Round(new(0, 0, Width, Height), 12 * d)) g.FillPath(b, p);

        // 左右兩端：拖曳調整長度
        using (var end = new SolidBrush(Color.FromArgb(150, 255, 255, 255)))
            foreach (float x in new[] { 4 * d, Width - 7 * d }) g.FillRectangle(end, x, Height * 0.25f, 3 * d, Height * 0.5f);

        Color mark = Theme.Html(Cfg.Color, Color.Gold), line = Theme.Html(Cfg.LineColor, Color.White);
        // 數字固定大小，剩下的高度都給刻度線；高度太小時數字跟著縮
        float fs = Math.Clamp(H * 0.3f, 8, 11), textH = fs * 1.3f, tick = H - textH - 1;
        using var font = new Font("Arial", fs * d, FontStyle.Bold, GraphicsUnit.Pixel);
        using var halo = new SolidBrush(Color.FromArgb(200, 0, 0, 0));
        var marks = Marks;
        for (int i = 0; i <= 40; i++)
        {
            bool on = marks.Contains(i);
            float len = tick * (i % 4 == 0 ? 1 : i % 2 == 0 ? 0.66f : 0.38f) * d, x = TickX(i), tw = (on ? 3.4f : 1.4f) * d;
            if (on) len = tick * d;
            g.FillRectangle(halo, x - tw / 2 - d, 0, tw + 2 * d, len + d);
            using var br = new SolidBrush(on ? mark : line);
            g.FillRectangle(br, x - tw / 2, 0, tw, len);
            if (i % 4 != 0) continue;
            var r = new RectangleF(x - 20 * d, (H - textH) * d, 40 * d, textH * d);
            foreach (var (ox, oy) in new[] { (-1, 0), (1, 0), (0, -1), (0, 1) }) g.DrawString((i * 2.5).ToString("0"), font, halo, new RectangleF(r.X + ox * d, r.Y + oy * d, r.Width, r.Height), Center);
            g.DrawString((i * 2.5).ToString("0"), font, br, r, Center);
        }
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        _downAt = Cursor.Position; _origin = Bounds; Capture = true;
        _drag = e.X < Side * Dpi * 0.75 ? Drag.Left : e.X > Width - Side * Dpi * 0.75 ? Drag.Right : Drag.Pending;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        int dx = Cursor.Position.X - _downAt.X, dy = Cursor.Position.Y - _downAt.Y;
        if (_drag == Drag.Pending && Math.Abs(dx) + Math.Abs(dy) > 5 * Dpi) _drag = Drag.Move;
        int min = (int)(200 * Dpi);
        switch (_drag)
        {
            case Drag.Move: Location = new Point(_origin.X + dx, _origin.Y + dy); break;
            case Drag.Left: int w = Math.Max(min, _origin.Width - dx); SetBounds(_origin.Right - w, _origin.Y, w, Height); break;
            case Drag.Right: Width = Math.Max(min, _origin.Width + dx); break;
            default:
                Cursor = e.X < Side * Dpi * 0.75 || e.X > Width - Side * Dpi * 0.75 ? Cursors.SizeWE : Cursors.SizeAll;
                return;
        }
        Render();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Right) { ShowMenu(); return; }
        if (e.Button != MouseButtons.Left) return;
        var drag = _drag; _drag = Drag.None; Capture = false;
        if (drag == Drag.Pending)
        {
            // 點刻度：切換標記
            int i = (int)Math.Round((e.X - TickX(0)) / (TickX(40) - TickX(0)) * 40);
            if (i is >= 0 and <= 40) { if (!Marks.Remove(i)) Marks.Add(i); Render(); _app.SaveSoon(); }
            return;
        }
        Cfg.X = Left; Cfg.Y = Top; Cfg.Width = Width; _app.SaveSoon();
    }

    private void ShowMenu()
    {
        var m = new ContextMenuStrip();
        m.Items.Add("關閉刻度", null, (_, _) => Close());
        m.Items.Add(_app.ClearMarksText, null, (_, _) => { Marks.Clear(); Render(); _app.SaveSoon(); });
        m.Items.Add("刻度設定（顏色、深淺）", null, (_, _) => _app.ShowSettings("血條刻度"));
        Popup(m);
    }
}
