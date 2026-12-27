using System.Diagnostics;
using System.Text.Json;
using MapleToolbox.Core;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MapleToolbox.Ui;

/// <summary>主視窗：上面一排按鈕，下面是現有的網站</summary>
internal sealed class MainForm : Form
{
    public const string SiteUrl = "https://maplestar-tools.github.io/";
    private readonly App _app;
    private readonly WebView2 _web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(18, 18, 18) };
    private readonly Label _msg = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Text = "載入中…" };
    private bool _ready;
    private CaptureForm? _capture;
    private bool _shooting; // 正在直接截圖，避免連按
    // 截測量器的快捷鍵
    private readonly System.Windows.Forms.Timer _keys = new() { Interval = 30 };
    private bool _keyDown;
    private int _waiting, _shotId; // 按快捷鍵後在等哪一次的結果，0 = 沒有在等
    // 更新提示列：平常不顯示
    private readonly FlowLayoutPanel _upBar = Theme.Flow();
    private readonly Label _upText = Theme.Label("");
    private UpdateState? _upShown;

    public MainForm(App app)
    {
        _app = app;
        Theme.Apply(this, "楓星工具箱", new Size(1180, 820));
        MinimumSize = new Size(480, 400);
        var bar = Theme.Flow(); bar.Dock = DockStyle.Top; bar.Padding = new Padding(6, 4, 6, 4); bar.BackColor = Theme.Panel;
        bar.Controls.AddRange([
            Theme.Button("打王計時", app.ToggleTimer, true), Theme.Button("血條刻度", app.ToggleRuler), Theme.Button("調整遊戲視窗", app.ShowGameWindow),
            Theme.Button("設定", () => app.ShowSettings()), Theme.Button("重新整理", Reload)]);
        _web.Visible = false;
        _upBar.Dock = DockStyle.Top; _upBar.Padding = new Padding(8, 3, 6, 3); _upBar.BackColor = Color.FromArgb(58, 48, 34); _upBar.Visible = false;
        _upText.UseMnemonic = false; _upText.ForeColor = Theme.Accent;
        Controls.Add(_web); Controls.Add(_msg); Controls.Add(_upBar); Controls.Add(bar);
        _keys.Tick += (_, _) => PollMeterKey(); _keys.Start();
        FormClosed += (_, _) => _keys.Dispose();
        app.Updater.Changed += ShowUpdate;
        FormClosed += (_, _) => app.Updater.Changed -= ShowUpdate;
        ShowUpdate();
    }

    /// <summary>依更新進度換提示列的文字和按鈕</summary>
    private void ShowUpdate()
    {
        var u = _app.Updater;
        _upText.Text = u.State switch
        {
            UpdateState.Found => $"有新版 {u.NewVersion}" + (u.Notes == "" ? "" : "：" + u.Notes),
            UpdateState.Downloading => u.Percent < 100 ? $"正在下載新版… {u.Percent}%" : "正在檢查檔案…",
            UpdateState.Ready => "新版準備好了，重新開啟就會更新（計時會中斷）",
            UpdateState.Failed => $"更新失敗：{u.Error}。目前的版本可以繼續用",
            UpdateState.Updated => $"已更新到 {Release.Show(Updater.Current)}",
            _ => "",
        };
        if (_upShown == u.State) return; // 只有百分比在變，按鈕不用重做
        _upShown = u.State;
        foreach (var b in _upBar.Controls.OfType<Button>().ToList()) { _upBar.Controls.Remove(b); b.Dispose(); }
        _upBar.Controls.Add(_upText);
        Button[] buttons = u.State switch
        {
            UpdateState.Found => [Theme.Button("更新", () => _ = u.Download(), true), Theme.Button("這次先不要", u.Hide)],
            UpdateState.Downloading => [Theme.Button("取消", u.Cancel)],
            // 「等一下」只是收起提示，結束程式時會換好新版
            UpdateState.Ready => [Theme.Button("重新開啟", _app.RestartToUpdate, true), Theme.Button("等一下", () => _upBar.Visible = false)],
            UpdateState.Failed => [Theme.Button("再試一次", () => _ = u.Download(), true), Theme.Button("手動下載", () => OpenOutside(Updater.DownloadPage)), Theme.Button("關閉", u.Hide)],
            UpdateState.Updated => [Theme.Button("知道了", u.Hide)],
            _ => [],
        };
        _upBar.Controls.AddRange(buttons);
        _upBar.Visible = u.State != UpdateState.None;
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        _ = _app.Updater.Check();
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(App.LocalDir, "WebView2"));
            await _web.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var core = _web.CoreWebView2;
            // 工具箱以外的網址用平常的瀏覽器開，不在程式裡開
            core.NavigationStarting += (_, a) => { if (!IsSite(a.Uri)) { a.Cancel = true; OpenOutside(a.Uri); } };
            core.NewWindowRequested += (_, a) => { a.Handled = true; if (IsSite(a.Uri)) core.Navigate(a.Uri); else OpenOutside(a.Uri); };
            // 「貼上販售截圖」要讀剪貼簿，只有工具箱網站可以直接用
            core.PermissionRequested += (_, a) => { if (a.PermissionKind == CoreWebView2PermissionKind.ClipboardRead && IsSite(a.Uri)) a.State = CoreWebView2PermissionState.Allow; };
            core.NavigationCompleted += (_, a) =>
            {
                if (!a.IsSuccess && a.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                _web.Visible = a.IsSuccess;
                _msg.Text = "網站連不上，請確認網路後按「重新整理」。\n打王計時、血條刻度和調整遊戲視窗不用網路，可以照常使用。";
            };
            // 團隊分紅和經驗計算的「截遊戲畫面」按鈕
            using (var js = new StreamReader(typeof(MainForm).Assembly.GetManifestResourceStream("site.js")!)) await core.AddScriptToExecuteOnDocumentCreatedAsync(await js.ReadToEndAsync());
            core.WebMessageReceived += (_, a) =>
            {
                if (!IsSite(a.Source)) return;
                string msg; try { msg = a.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
                if (msg is "capture-sale" or "capture-sale-pick" or "capture-meter" or "capture-meter-pick") BeginInvoke(() => _ = CaptureGame(msg.StartsWith("capture-meter"), msg.EndsWith("-pick"))); // 等網頁的事件處理完再開視窗
                if (msg is "meter-ok" or "meter-fail") MeterDone(msg == "meter-ok");
            };
            _ready = true;
            core.Navigate(SiteUrl);
        }
        catch (ObjectDisposedException) { }
        catch (WebView2RuntimeNotFoundException)
        {
            _msg.Text = "這台電腦缺少 WebView2，請到微軟網站下載「Evergreen Bootstrapper」安裝後再開一次。\n打王計時等其他功能可以照常使用。";
            if (MessageBox.Show(this, "顯示網站需要安裝微軟的 WebView2，要開啟下載頁面嗎？", Text, MessageBoxButtons.YesNo) == DialogResult.Yes)
                OpenOutside("https://developer.microsoft.com/microsoft-edge/webview2/");
        }
        catch (Exception ex) { _msg.Text = "網站無法顯示：" + ex.Message + "\n打王計時等其他功能可以照常使用。"; }
    }

    /// <summary>截販售畫面（meter = 狩獵測量器）交給網頁。框過一次就直接截；pick = 使用者要重新框選</summary>
    private async Task CaptureGame(bool meter, bool pick)
    {
        if (_shooting) return;
        if (_capture is { IsDisposed: false })
        {
            if (_capture.Meter == meter) { _capture.Activate(); return; }
            _capture.Close(); // 正在框另一種，換成現在要的
        }
        if (!pick)
        {
            _shooting = true;
            byte[]? png;
            try { png = await CaptureForm.Direct(_app.Config.Game, meter, this); } finally { _shooting = false; }
            if (IsDisposed) return;
            if (png != null) { SendImage(meter, png); return; }
        }
        _capture = new CaptureForm(_app, meter, png => { SendImage(meter, png); if (!IsDisposed) Activate(); });
        _capture.Show(this);
    }

    // ----- 在遊戲裡按快捷鍵截測量器 -----
    private void PollMeterKey()
    {
        var c = _app.Config;
        if (c.MeterKey == 0 || !c.HotkeysOn || !Native.KeyPressed(c.MeterKey)) { _keyDown = false; return; }
        if (_keyDown) return; // 按著不放只算一次
        _keyDown = true;
        if (Native.ForegroundIsMe() || !c.HotkeyAllowed(Native.ForegroundExe())) return; // 在工具箱或別的程式打字時不觸發
        _ = MeterByKey();
    }

    /// <summary>直接截，不開視窗（會打斷遊戲）；結果用提示音通知</summary>
    private async Task MeterByKey()
    {
        if (_shooting || _waiting != 0) return; // 上一次還沒好
        int id = _waiting = ++_shotId;
        _shooting = true;
        byte[]? png;
        try { png = _ready ? await CaptureForm.Direct(_app.Config.Game, true, this) : null; } finally { _shooting = false; }
        if (IsDisposed) return;
        if (png == null)
        {
            Post(new { type = "meter-notice", text = Crop.Valid(_app.Config.Game.MeterBox) ? "快捷鍵截不到測量器。請確認遊戲沒有縮到最小；改過遊戲視窗大小的話，請按「重新框選」。" : "還沒框選過測量器。請先按一次「截遊戲畫面」框選，之後就能用快捷鍵。" });
            MeterDone(false); return;
        }
        if (!SendImage(true, png)) { MeterDone(false); return; }
        await Task.Delay(40000); // 網頁一直沒有回報，當成失敗
        if (!IsDisposed && _waiting == id) MeterDone(false);
    }

    /// <summary>網頁辨識完了。只有按快捷鍵截的才發出聲音，按按鈕的人看得到畫面</summary>
    private void MeterDone(bool ok)
    {
        if (_waiting == 0) return;
        _waiting = 0;
        MeterSound(_app, ok);
    }

    public static void MeterSound(App app, bool ok) => app.Voice.Say("", ok ? "beep:dingdong" : "beep:beep", 0);

    private bool Post(object data)
    {
        if (IsDisposed || !_ready || !IsSite(_web.CoreWebView2.Source)) return false;
        _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(data));
        return true;
    }

    private bool SendImage(bool meter, byte[] png)
    {
        return Post(new { type = meter ? "meter-image" : "sale-image", png = Convert.ToBase64String(png) });
    }

    private void Reload()
    {
        if (!_ready) return;
        // 連線失敗時停在錯誤頁，要重新前往網站
        if (_web.Visible) _web.CoreWebView2.Reload(); else _web.CoreWebView2.Navigate(SiteUrl);
    }

    private static bool IsSite(string uri) => Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.Scheme == "https" && u.Host == new Uri(SiteUrl).Host;

    private static void OpenOutside(string uri)
    {
        if (Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.Scheme is "https" or "http")
            try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); } catch { }
    }
}
