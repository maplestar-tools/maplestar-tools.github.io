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

    // 圖示檔有各種大小（16～256），小尺寸另外畫過，不能只拿一張縮放
    public static readonly Icon AppIcon = LoadIcon(null);
    /// <summary>右下角的小圖示</summary>
    public static readonly Icon TrayIcon = LoadIcon(SystemInformation.SmallIconSize);
    private static Icon LoadIcon(Size? size)
    {
        using var s = typeof(Theme).Assembly.GetManifestResourceStream("app.ico")!;
        return size is { } z ? new Icon(s, z) : new Icon(s);
    }

    public static Button Button(string text, Action click, bool primary = false)
    {
        var b = new Button { Text = text, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(8, 3, 8, 3), FlatStyle = FlatStyle.Flat, BackColor = primary ? Color.FromArgb(214, 96, 48) : Panel, ForeColor = Color.White };
        b.FlatAppearance.BorderColor = Border;
        b.Click += (_, _) => click();
        return b;
    }
    public static Color Html(string s, Color fallback) { try { return ColorTranslator.FromHtml(s); } catch { return fallback; } }
    public static Label Label(string t) => new() { Text = t, AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(3, 7, 6, 7) };
    public static CheckBox Check(string t) => new() { Text = t, AutoSize = true, Margin = new Padding(3, 6, 3, 6) };
    public static ComboBox Combo() => new() { DropDownStyle = ComboBoxStyle.DropDownList, FlatStyle = FlatStyle.Flat, BackColor = Panel, ForeColor = Fore, Margin = new Padding(3, 5, 3, 5) };
    public static NumericUpDown Number(int min, int max) => new() { Minimum = min, Maximum = max, Width = 78, BackColor = Panel, ForeColor = Fore, BorderStyle = BorderStyle.FixedSingle, Margin = new Padding(3, 5, 3, 5) };
    public static FlowLayoutPanel Flow() => new() { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = true, Margin = Padding.Empty };
}
