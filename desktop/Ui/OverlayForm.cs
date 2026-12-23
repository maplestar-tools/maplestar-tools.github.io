using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;

namespace MapleToolbox.Ui;

/// <summary>浮在遊戲上面的半透明視窗（打王計時、血條刻度共用）：永遠置頂，點它不會搶走遊戲的焦點</summary>
internal abstract class OverlayForm : Form
{
    protected OverlayForm()
    {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
    }

    protected override CreateParams CreateParams
    {
        get
        {
            var p = base.CreateParams;
            p.ExStyle |= 0x80000 | 0x80 | 0x08000000 | 0x8; // LAYERED | TOOLWINDOW | NOACTIVATE | TOPMOST
            return p;
        }
    }
    protected override bool ShowWithoutActivation => true;

    /// <summary>螢幕縮放比例（125% 的螢幕是 1.25）</summary>
    protected float Dpi => IsHandleCreated ? DeviceDpi / 96f : 1f;

    protected abstract void Draw(Graphics g);

    /// <summary>重畫整個視窗</summary>
    public void Render()
    {
        if (!IsHandleCreated || !Visible || Width < 1 || Height < 1) return;
        using var bmp = new Bitmap(Width, Height, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            // Windows 偶爾會畫圖失敗：這次不更新畫面，下次再畫，不要每 0.1 秒跳一次錯誤視窗
            try { Draw(g); }
            catch (System.Runtime.InteropServices.ExternalException ex) { System.Diagnostics.Debug.WriteLine(ex); return; }
        }
        Native.SetLayeredBitmap(Handle, bmp, Location);
    }

    protected override void OnShown(EventArgs e) { base.OnShown(e); Render(); }
    protected override void OnPaint(PaintEventArgs e) { }
    protected override void OnPaintBackground(PaintEventArgs e) { }

    protected void Popup(ContextMenuStrip m)
    {
        Native.SetForegroundWindow(Handle); // 讓點選單以外的地方時選單會關掉
        m.Closed += (_, _) => { if (IsHandleCreated) BeginInvoke(m.Dispose); };
        m.Show(Cursor.Position);
    }

    /// <summary>上次的位置還在某個螢幕上才沿用（例如拔掉第二個螢幕），否則放回主螢幕</summary>
    protected static Point KeepOnScreen(int? x, int? y, Size size, Func<Rectangle, Point> fallback)
    {
        if (x is { } px && y is { } py)
        {
            var r = new Rectangle(px, py, size.Width, size.Height);
            foreach (var s in Screen.AllScreens)
            {
                var hit = Rectangle.Intersect(s.WorkingArea, r);
                if (hit.Width >= 60 && hit.Height >= 20) return r.Location;
            }
        }
        return fallback((Screen.PrimaryScreen ?? Screen.AllScreens[0]).WorkingArea);
    }

    public static GraphicsPath Round(RectangleF r, float d)
    {
        d = Math.Min(d, Math.Min(r.Width, r.Height));
        var p = new GraphicsPath();
        if (d <= 0) { p.AddRectangle(r); return p; }
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    protected static readonly StringFormat Center = new(StringFormatFlags.NoWrap) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center, Trimming = StringTrimming.EllipsisCharacter };
    protected static Color A(int percent, Color c) => Color.FromArgb(Math.Clamp(percent * 255 / 100, 0, 255), c);
}
