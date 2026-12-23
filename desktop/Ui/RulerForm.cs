using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>血條刻度：疊在王的血條上的透明尺，每 2.5% 一格</summary>
internal sealed class RulerForm : OverlayForm
{
    private const float Head = 18, Band = 40, Side = 16; // 上方握把列、刻度區高度、左右留白
    private readonly App _app;
    private enum Drag { None, Pending, Move, Left, Right }
    private Drag _drag;
    private Point _downAt; private Rectangle _origin;

    private RulerConfig Cfg => _app.Config.Ruler;

    public RulerForm(App app)
    {
        _app = app;
        Text = "血條刻度";
        Size = new Size(Cfg.Width, (int)((Head + Band) * Dpi));
        Location = KeepOnScreen(Cfg.X, Cfg.Y, Size, wa => new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + 60));
    }

    protected override void OnShown(EventArgs e) { Height = (int)((Head + Band) * Dpi); base.OnShown(e); }

    private float TickX(int i) => Side * Dpi + (Width - 2 * Side * Dpi) * i / 40f;
    private RectangleF CloseBox => new(Width - Side * Dpi - 18 * Dpi, 0, 18 * Dpi, 16 * Dpi);

    protected override void Draw(Graphics g)
    {
        float d = Dpi, top = Head * d;
        using (var b = new SolidBrush(A(Cfg.BaseAlpha, Color.FromArgb(20, 22, 28)))) using (var p = Round(new(0, top, Width, Band * d), 12 * d)) g.FillPath(b, p);

        // 左右兩端：拖曳調整長度
        using (var end = new SolidBrush(Color.FromArgb(150, 255, 255, 255)))
            foreach (float x in new[] { 4 * d, Width - 7 * d }) g.FillRectangle(end, x, top + 9 * d, 3 * d, 22 * d);

        // 握把與關閉
        using (var b = new SolidBrush(Color.FromArgb(200, 40, 44, 56)))
        {
            using var p1 = Round(new(Side * d, 0, 62 * d, 16 * d), 8 * d); g.FillPath(b, p1);
            using var p2 = Round(CloseBox, 8 * d); g.FillPath(b, p2);
        }
        using (var f = new Font("Microsoft JhengHei UI", 11 * d, GraphicsUnit.Pixel)) using (var w = new SolidBrush(Color.White))
        {
            g.DrawString("拖曳移動", f, w, new RectangleF(Side * d - 4 * d, 0, 70 * d, 17 * d), Center);
            g.DrawString("×", f, w, RectangleF.Inflate(CloseBox, 4 * d, 1), Center);
        }

        Color mark = Theme.Html(Cfg.Color, Color.Gold), line = Theme.Html(Cfg.LineColor, Color.White);
        using var font = new Font("Arial", 11 * d, FontStyle.Bold, GraphicsUnit.Pixel);
        using var halo = new SolidBrush(Color.FromArgb(200, 0, 0, 0));
        for (int i = 0; i <= 40; i++)
        {
            bool on = Cfg.Marks.Contains(i);
            float len = (i % 4 == 0 ? 24 : i % 2 == 0 ? 16 : 9) * d, x = TickX(i), tw = (on ? 3.4f : 1.4f) * d;
            if (on) len = Math.Max(len, 24 * d);
            g.FillRectangle(halo, x - tw / 2 - d, top, tw + 2 * d, len + d);
            using var br = new SolidBrush(on ? mark : line);
            g.FillRectangle(br, x - tw / 2, top, tw, len);
            if (i % 4 != 0) continue;
            var r = new RectangleF(x - 20 * d, top + 25 * d, 40 * d, 14 * d);
            foreach (var (ox, oy) in new[] { (-1, 0), (1, 0), (0, -1), (0, 1) }) g.DrawString((i * 2.5).ToString("0"), font, halo, new RectangleF(r.X + ox * d, r.Y + oy * d, r.Width, r.Height), Center);
            g.DrawString((i * 2.5).ToString("0"), font, br, r, Center);
        }
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        _downAt = Cursor.Position; _origin = Bounds; Capture = true;
        bool band = e.Y >= Head * Dpi;
        _drag = band && e.X < Side * Dpi * 0.75 ? Drag.Left : band && e.X > Width - Side * Dpi * 0.75 ? Drag.Right : Drag.Pending;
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
                bool band = e.Y >= Head * Dpi;
                Cursor = band && (e.X < Side * Dpi * 0.75 || e.X > Width - Side * Dpi * 0.75) ? Cursors.SizeWE : CloseBox.Contains(e.Location) || band ? Cursors.Hand : Cursors.SizeAll;
                return;
        }
        Render();
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Right) { _app.ShowSettings("血條刻度"); return; }
        if (e.Button != MouseButtons.Left) return;
        var drag = _drag; _drag = Drag.None; Capture = false;
        if (drag == Drag.Pending)
        {
            if (CloseBox.Contains(e.Location)) { Close(); return; }
            // 點刻度：切換標記
            if (e.Y >= Head * Dpi)
            {
                int i = (int)Math.Round((e.X - TickX(0)) / (TickX(40) - TickX(0)) * 40);
                if (i is >= 0 and <= 40) { if (!Cfg.Marks.Remove(i)) Cfg.Marks.Add(i); Render(); _app.SaveSoon(); }
            }
            return;
        }
        Cfg.X = Left; Cfg.Y = Top; Cfg.Width = Width; _app.SaveSoon();
    }
}
