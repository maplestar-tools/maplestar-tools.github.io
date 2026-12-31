using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>管理所有視窗與設定檔。關掉主視窗就全部結束；用 --timer 只開計時的話，最後一個視窗關掉才結束</summary>
internal sealed class App : ApplicationContext
{
    public static readonly string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MapleToolbox");
    public static readonly string LocalDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MapleToolbox");
    private static string ConfigPath => Path.Combine(DataDir, "config.json");

    public AppConfig Config { get; private set; }
    public Voice Voice { get; } = new();
    public Updater Updater { get; } = new();
    public SpeedTest Speed { get; }
    private MainForm? _main; private TimerForm? _timer; private RulerForm? _ruler; private SettingsForm? _settings; private GameWindowForm? _game; private SpeedForm? _speed;
    private readonly NotifyIcon _tray;
    private readonly System.Windows.Forms.Timer _save = new() { Interval = 600 };
    private readonly System.Windows.Forms.Timer _keys = new() { Interval = 30 };
    private readonly HashSet<int> _keyDown = [];
    private bool _dirty, _saveFailed, _quitting;

    public App(string[] args)
    {
        Config = LoadConfig();
        Speed = new SpeedTest(this);
        _save.Tick += (_, _) => SaveNow();
        _keys.Tick += (_, _) => PollKeys(); _keys.Start();
        var menu = new ContextMenuStrip();
        menu.Items.Add("開啟工具箱", null, (_, _) => ShowMain());
        menu.Items.Add("打王計時", null, (_, _) => ToggleTimer());
        menu.Items.Add("血條刻度", null, (_, _) => ToggleRuler());
        menu.Items.Add("調整遊戲視窗", null, (_, _) => ShowGameWindow());
        menu.Items.Add("技能測速", null, (_, _) => ShowSpeed());
        menu.Items.Add("設定", null, (_, _) => ShowSettings());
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

    public void ShowMain() => _main = Open(_main, () => new MainForm(this), () => { _main = null; Quit(); });
    /// <summary>tab = 直接切到哪個分頁，不填就停在目前的</summary>
    public void ShowSettings(string? tab = null) { _settings = Open(_settings, () => new SettingsForm(this), () => _settings = null); if (tab != null) _settings.SelectTab(tab); }
    public void ShowGameWindow() => _game = Open(_game, () => new GameWindowForm(this), () => _game = null);
    public void ShowSpeed() => _speed = Open(_speed, () => new SpeedForm(this), () => _speed = null);
    public void ToggleTimer() { if (_timer != null) _timer.Close(); else _timer = Open(_timer, () => new TimerForm(this), () => { _timer = null; RefreshRuler(); }); RefreshRuler(); }
    public void ToggleRuler() { if (_ruler != null) _ruler.Close(); else _ruler = Open(_ruler, () => new RulerForm(this), () => _ruler = null); }

    // ----- 技能以外的快捷鍵（技能的在打王計時裡） -----
    /// <summary>功能目前設定的按鍵名稱；沒設定或快捷鍵關掉時是空白</summary>
    public string KeyText(string action) => Config.HotkeysOn ? KeyNames.Of(Config.KeyOf(action)) : "";
    /// <summary>名稱後面加上按鍵，例如「血條刻度（F6）」</summary>
    public string WithKey(string text, string action) => KeyText(action) is { Length: > 0 } k ? $"{text}（{k}）" : text;

    private void PollKeys()
    {
        foreach (var a in AppConfig.Actions)
        {
            int vk = Config.KeyOf(a.Id);
            if (vk == 0) continue;
            if (!Native.KeyPressed(vk)) { _keyDown.Remove(vk); continue; }
            if (!_keyDown.Add(vk) || !Config.HotkeysOn) continue; // 按著不放只算一次
            if (Native.ForegroundIsMe() || !Config.HotkeyAllowed(Native.ForegroundExe())) continue; // 在工具箱或別的程式打字時不觸發
            switch (a.Id)
            {
                case "tool": _ = ToolKey(); break;
                case "timer": ToggleTimer(); break;
                case "ruler": ToggleRuler(); break;
                case "window": if (!GameWindow.ApplyLast(this)) Voice.Shot(false); break;
                case "restore": if (!GameWindow.Undo().Ok) Voice.Shot(false); break;
                case "reset": _timer?.ResetAll(); break;
            }
        }
    }

    /// <summary>截販售、截測量器、測速共用一個快捷鍵：測速視窗開著就測速，沒開時看網頁停在哪一頁</summary>
    private async Task ToolKey()
    {
        // 正在測時再按一次是停止
        if (Speed.Running || _speed is { IsDisposed: false }) { await Speed.Start(); return; }
        // 網頁在主視窗裡，只開計時的時候不能用
        string page = _main != null ? await _main.CurrentPage() : "";
        switch (page)
        {
            case "money-split": case "exp-calc": if (_main != null) await _main.ShotByKey(page == "exp-calc"); break;
            case "equip-calc": await Speed.Start(); break;
            default: Voice.Shot(false); break;
        }
    }

    // ----- 血條刻度的標記：每隻王各一組，跟著打王計時；沒開計時用預設那組 -----
    public List<int> RulerMarks => Config.MarksFor(_timer != null);
    /// <summary>清除標記的按鈕文字，寫出會清掉哪一組（&& 才會顯示成 &）</summary>
    public string ClearMarksText => Config.MarkBoss(_timer != null) is { } b ? $"清除「{b.Name.Replace("&", "&&")}」的標記" : "清除預設標記";
    /// <summary>換王、開關計時或改設定後，刻度和清除按鈕換成對應的那一組</summary>
    private void RefreshRuler() { _ruler?.ApplyHeight(); _settings?.ShowMarkTarget(); }

    /// <summary>把計時放到遊戲下方（還沒開就先開）</summary>
    public bool PlaceTimerBelow(Rc game, Rc work)
    {
        if (_timer == null) ToggleTimer();
        return _timer!.PlaceBelow(game, work);
    }

    private void ExitIfIdle()
    {
        if (!_quitting && _main == null && _timer == null && _ruler == null && _settings == null && _game == null && _speed == null) Quit();
    }

    private void Quit()
    {
        if (_quitting) return;
        _quitting = true;
        // 設定視窗關閉時會收下還在輸入的內容，要在存檔前關
        foreach (var f in new Form?[] { _settings, _game, _speed, _timer, _ruler, _main }) f?.Close();
        _keys.Dispose();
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
        _timer?.Rebuild();
        if (_settings != null && _settings != from) _settings.Reload();
        RefreshRuler();
        _main?.ShowKeys();
        _speed?.ShowState();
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
