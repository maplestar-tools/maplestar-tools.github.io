namespace MapleToolbox.Ui;

/// <summary>一般視窗共用的深色樣式</summary>
internal static class Theme
{
    public static readonly Color Back = Color.FromArgb(24, 26, 32), Panel = Color.FromArgb(38, 41, 50), Border = Color.FromArgb(70, 75, 88);
    public static readonly Color Fore = Color.FromArgb(228, 230, 235), Accent = Color.FromArgb(255, 170, 80);

    public static void Apply(Form f, string title, Size size)
    {
        f.Text = title; f.Font = new Font("Microsoft JhengHei UI", 10f); f.BackColor = Back; f.ForeColor = Fore;
        f.AutoScaleDimensions = new SizeF(96, 96); f.AutoScaleMode = AutoScaleMode.Dpi;
        f.ClientSize = size; f.StartPosition = FormStartPosition.CenterScreen; f.Icon = AppIcon;
    }

    public static readonly Icon AppIcon = MakeIcon();
    private static Icon MakeIcon()
    {
        using var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using var b = new SolidBrush(Color.FromArgb(255, 110, 70)); g.FillEllipse(b, 1, 1, 30, 30);
            using var f = new Font("Microsoft JhengHei UI", 17, FontStyle.Bold, GraphicsUnit.Pixel);
            using var c = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
            g.DrawString("楓", f, Brushes.White, new RectangleF(0, 1, 32, 32), c);
        }
        return Icon.FromHandle(bmp.GetHicon());
    }

    public static Button Button(string text, Action click, bool primary = false)
    {
        var b = new Button { Text = text, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(8, 3, 8, 3), FlatStyle = FlatStyle.Flat, BackColor = primary ? Color.FromArgb(214, 96, 48) : Panel, ForeColor = Color.White };
        b.FlatAppearance.BorderColor = Border;
        b.Click += (_, _) => click();
        return b;
    }
    public static Label Label(string t) => new() { Text = t, AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(3, 7, 6, 7) };
    public static CheckBox Check(string t) => new() { Text = t, AutoSize = true, Margin = new Padding(3, 6, 3, 6) };
    public static ComboBox Combo() => new() { DropDownStyle = ComboBoxStyle.DropDownList, FlatStyle = FlatStyle.Flat, BackColor = Panel, ForeColor = Fore, Margin = new Padding(3, 5, 3, 5) };
    public static NumericUpDown Number(int min, int max) => new() { Minimum = min, Maximum = max, Width = 78, BackColor = Panel, ForeColor = Fore, BorderStyle = BorderStyle.FixedSingle, Margin = new Padding(3, 5, 3, 5) };
    public static FlowLayoutPanel Flow() => new() { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = true, Margin = Padding.Empty };
}
