using System.Diagnostics;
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

    public MainForm(App app)
    {
        _app = app;
        Theme.Apply(this, "楓星工具箱", new Size(1180, 820));
        MinimumSize = new Size(480, 400);
        var bar = Theme.Flow(); bar.Dock = DockStyle.Top; bar.Padding = new Padding(6, 4, 6, 4); bar.BackColor = Theme.Panel;
        bar.Controls.AddRange([
            Theme.Button("打王計時", app.ToggleTimer, true), Theme.Button("血條刻度", app.ToggleRuler), Theme.Button("調整遊戲視窗", app.ShowGameWindow),
            Theme.Button("計時設定", app.ShowSettings), Theme.Button("重新整理", Reload)]);
        _web.Visible = false;
        Controls.Add(_web); Controls.Add(_msg); Controls.Add(bar);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(App.LocalDir, "WebView2"));
            await _web.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var core = _web.CoreWebView2;
            // 工具箱以外的網址用平常的瀏覽器開，不在程式裡開
            core.NavigationStarting += (_, a) => { if (!IsSite(a.Uri)) { a.Cancel = true; OpenOutside(a.Uri); } };
            core.NewWindowRequested += (_, a) => { a.Handled = true; if (IsSite(a.Uri)) core.Navigate(a.Uri); else OpenOutside(a.Uri); };
            // 「貼上銷售截圖」要讀剪貼簿，只有工具箱網站可以直接用
            core.PermissionRequested += (_, a) => { if (a.PermissionKind == CoreWebView2PermissionKind.ClipboardRead && IsSite(a.Uri)) a.State = CoreWebView2PermissionState.Allow; };
            core.NavigationCompleted += (_, a) =>
            {
                if (!a.IsSuccess && a.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                _web.Visible = a.IsSuccess;
                _msg.Text = "網站連不上，請確認網路後按「重新整理」。\n打王計時、血條刻度和調整遊戲視窗不用網路，可以照常使用。";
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
