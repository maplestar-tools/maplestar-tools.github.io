using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>管理所有視窗與設定檔。主視窗關掉後，計時或刻度還開著就繼續執行（省下網頁的記憶體）</summary>
internal sealed class App : ApplicationContext
{
    public static readonly string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MapleToolbox");
    public static readonly string LocalDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MapleToolbox");
    private static string ConfigPath => Path.Combine(DataDir, "config.json");

    public AppConfig Config { get; private set; }
    public Voice Voice { get; } = new();
    public Updater Updater { get; } = new();
    private MainForm? _main; private TimerForm? _timer; private RulerForm? _ruler; private SettingsForm? _settings; private GameWindowForm? _game;
    private readonly NotifyIcon _tray;
    private readonly System.Windows.Forms.Timer _save = new() { Interval = 600 };
    private bool _dirty, _saveFailed;

    public App(string[] args)
    {
        Config = LoadConfig();
        _save.Tick += (_, _) => SaveNow();
        var menu = new ContextMenuStrip();
        menu.Items.Add("開啟工具箱", null, (_, _) => ShowMain());
        menu.Items.Add("打王計時", null, (_, _) => ToggleTimer());
        menu.Items.Add("血條刻度", null, (_, _) => ToggleRuler());
        menu.Items.Add("調整遊戲視窗", null, (_, _) => ShowGameWindow());
        menu.Items.Add("計時設定", null, (_, _) => ShowSettings());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("結束", null, (_, _) => Quit());
        _tray = new NotifyIcon { Icon = Theme.TrayIcon, Text = "楓星工具箱", ContextMenuStrip = menu, Visible = true };
        _tray.DoubleClick += (_, _) => ShowMain();
        // MapleToolbox.exe --timer：只開打王計時，不載入網頁
        if (args.Contains("--timer")) ToggleTimer(); else ShowMain();
    }

    // ----- 視窗 -----
    private T Open<T>(T? cur, Func<T> make, Action onClosed) where T : Form
    {
        if (cur is { IsDisposed: false }) { if (cur.WindowState == FormWindowState.Minimized) cur.WindowState = FormWindowState.Normal; cur.Activate(); return cur; }
        var f = make();
        f.FormClosed += (_, _) => { onClosed(); ExitIfIdle(); };
        f.Show();
        return f;
    }

    public void ShowMain() => _main = Open(_main, () => new MainForm(this), () => _main = null);
    public void ShowSettings() => _settings = Open(_settings, () => new SettingsForm(this), () => _settings = null);
    public void ShowGameWindow() => _game = Open(_game, () => new GameWindowForm(this), () => _game = null);
    public void ToggleTimer() { if (_timer != null) _timer.Close(); else _timer = Open(_timer, () => new TimerForm(this), () => _timer = null); }
    public void ToggleRuler() { if (_ruler != null) _ruler.Close(); else _ruler = Open(_ruler, () => new RulerForm(this), () => _ruler = null); }

    /// <summary>把計時放到遊戲下方（還沒開就先開）</summary>
    public bool PlaceTimerBelow(Rc game, Rc work)
    {
        if (_timer == null) ToggleTimer();
        return _timer!.PlaceBelow(game, work);
    }

    private void ExitIfIdle()
    {
        if (_main == null && _timer == null && _ruler == null && _settings == null && _game == null) Quit();
    }

    private void Quit()
    {
        SaveNow();
        _tray.Visible = false; _tray.Dispose(); Voice.Dispose(); Updater.Dispose();
        ExitThread();
    }

    /// <summary>換成新版並重新開啟</summary>
    public void RestartToUpdate()
    {
        SaveNow(); // 新版一開就會讀設定，要先存好
        if (Updater.Restart()) Quit();
    }

    // ----- 設定檔 -----
    /// <summary>設定改變：更新畫面並存檔。from = 改設定的視窗，不用再叫它重新整理</summary>
    public void ConfigChanged(Form? from = null)
    {
        _timer?.Rebuild(); _ruler?.Render();
        if (_settings != null && _settings != from) _settings.Reload();
        SaveSoon();
    }

    /// <summary>稍後存檔，連續調整時只存最後一次</summary>
    public void SaveSoon() { _dirty = true; _save.Stop(); _save.Start(); }

    private void SaveNow()
    {
        _save.Stop();
        if (!_dirty) return;
        try
        {
            Directory.CreateDirectory(DataDir);
            // 先寫到暫存檔再換上去，存到一半斷電也不會弄壞原本的設定
            string tmp = ConfigPath + ".tmp";
            File.WriteAllText(tmp, Config.ToJson());
            File.Move(tmp, ConfigPath, true);
            _dirty = _saveFailed = false;
        }
        catch (Exception ex)
        {
            if (_saveFailed) return; // 同樣的錯誤只提醒一次
            _saveFailed = true;
            MessageBox.Show("設定沒有存成功：" + ex.Message, "楓星工具箱");
        }
    }

    private static AppConfig LoadConfig()
    {
        if (!File.Exists(ConfigPath)) return AppConfig.CreateDefault();
        try { return AppConfig.Parse(File.ReadAllText(ConfigPath)); }
        catch (Exception ex)
        {
            string bad = ConfigPath + $".壞掉-{DateTime.Now:yyyyMMdd-HHmmss}";
            try { File.Copy(ConfigPath, bad, true); } catch { }
            MessageBox.Show($"設定檔讀不出來，先用預設值。\n原本的檔案留在：\n{bad}\n\n原因：{ex.Message}", "楓星工具箱");
            return AppConfig.CreateDefault();
        }
    }
}
