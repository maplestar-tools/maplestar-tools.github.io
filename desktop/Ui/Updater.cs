using System.Diagnostics;
using System.Net.Http;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

internal enum UpdateState { None, Found, Downloading, Ready, Failed, Updated }

/// <summary>一鍵更新：檢查 → 下載 → 檢查檔案 → 換檔重開。每一步失敗都繼續用目前的版本</summary>
internal sealed class Updater : IDisposable
{
    public static readonly Version Current = Release.Trim(typeof(Updater).Assembly.GetName().Version!);
    public const string DownloadPage = "https://github.com/" + Release.Repo + "/releases/latest";
#if UPDATE_TEST
    // 只有測試用的編譯才會讀這個，正式版固定連 GitHub
    private static readonly string Api = Environment.GetEnvironmentVariable("UPDATE_API")!;
    private static readonly string UrlPrefix = "http://127.0.0.1";
#else
    private const string Api = "https://api.github.com/repos/" + Release.Repo + "/releases/latest";
    private const string UrlPrefix = "https://github.com/" + Release.Repo + "/releases/download/";
#endif
    private static readonly TimeSpan Stall = TimeSpan.FromSeconds(30); // 這麼久沒收到資料就算斷線

    private readonly HttpClient _http = new() { Timeout = Timeout.InfiniteTimeSpan };
    private readonly ExeSwap _swap = new(Environment.ProcessPath!);
    private CancellationTokenSource? _cancel;
    private Release? _release;
    private bool _checked, _disposed;

    public UpdateState State { get; private set; }
    public int Percent { get; private set; }
    public string Error { get; private set; } = "";
    public string Notes => _release?.Notes ?? "";
    public string NewVersion => _release == null ? "" : Release.Show(_release.Version);
    public event Action? Changed;

    public Updater()
    {
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("MapleToolbox"); // GitHub 規定要有名稱，不帶任何個人資料
        if (_swap.CleanUp()) State = UpdateState.Updated;
    }

    private void Set(UpdateState s) { if (_disposed) return; State = s; Changed?.Invoke(); }
    public void Hide() => Set(UpdateState.None);

    /// <summary>每次開程式只檢查一次；連不上就當作沒有新版</summary>
    public async Task Check()
    {
        if (_checked) return;
        _checked = true;
        if (State == UpdateState.Updated) return; // 剛更新完，不用再查
        await Look();
    }

    /// <summary>使用者按「檢查更新」：每次都查，回傳要顯示的結果；有新版時回傳空白，由狀態顯示</summary>
    public async Task<string> CheckNow() => await Look() switch { true => "", false => "已經是最新版", null => "查不到，請確認網路後再試一次" };

    /// <summary>查一次 GitHub：true = 有新版，false = 已經是最新，null = 查不到</summary>
    private async Task<bool?> Look()
    {
        try
        {
            using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            var r = Release.Parse(await _http.GetStringAsync(Api, limit.Token), UrlPrefix);
            if (State is UpdateState.Downloading or UpdateState.Ready) return true; // 查的時候已經開始更新，不要改掉狀態
            if (r == null) return null;
            if (r.Version <= Current) return false;
            _release = r; Set(UpdateState.Found);
            return true;
        }
        catch (Exception ex) { Debug.WriteLine(ex); return null; }
    }

    public async Task Download()
    {
        if (_release == null || State == UpdateState.Downloading) return;
        var r = _release;
        using var cancel = _cancel = new CancellationTokenSource();
        Percent = 0; Set(UpdateState.Downloading);
        try
        {
            // using 結束後檔案才會關閉，之後才能檢查和改名
            await using (var to = File.Create(_swap.Part)) await Fetch(r, to, cancel);
            if (!await Task.Run(() => ExeSwap.Verify(_swap.Part, r.Size, r.Sha256))) throw new IOException("下載的檔案不完整");
            File.Move(_swap.Part, _swap.New, true);
            Set(UpdateState.Ready);
        }
        catch (Exception ex)
        {
            try { File.Delete(_swap.Part); } catch { }
            if (cancel.IsCancellationRequested) { Set(UpdateState.Found); return; } // 使用者按取消
            Error = ex is UnauthorizedAccessException ? "這個資料夾不能修改檔案" : ex is OperationCanceledException or HttpRequestException ? "連線中斷" : ex.Message;
            Set(UpdateState.Failed);
        }
        finally { _cancel = null; }
    }

    private async Task Fetch(Release r, Stream to, CancellationTokenSource cancel)
    {
        using var stall = CancellationTokenSource.CreateLinkedTokenSource(cancel.Token);
        stall.CancelAfter(Stall);
        using var res = await _http.GetAsync(r.Url, HttpCompletionOption.ResponseHeadersRead, stall.Token);
        res.EnsureSuccessStatusCode();
        await using var from = await res.Content.ReadAsStreamAsync(stall.Token);
        var buf = new byte[81920]; long got = 0; int n;
        while ((n = await from.ReadAsync(buf, stall.Token)) > 0)
        {
            stall.CancelAfter(Stall);
            await to.WriteAsync(buf.AsMemory(0, n), stall.Token);
            if ((got += n) > r.Size) throw new IOException("下載的檔案大小不對");
            int p = (int)(got * 100 / r.Size);
            if (p != Percent) { Percent = p; Changed?.Invoke(); }
        }
    }

    public void Cancel() => _cancel?.Cancel();

    /// <summary>換成新版並開啟，成功回傳 true（呼叫的人接著結束程式）</summary>
    public bool Restart()
    {
        if (State != UpdateState.Ready) return false;
        try { _swap.Apply(); }
        catch (Exception ex) { Error = ex.Message; Set(UpdateState.Failed); return false; }
        try
        {
            // --wait：等舊的這份完全結束再開
            Process.Start(new ProcessStartInfo(_swap.Exe, "--wait") { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(_swap.Exe)! });
            State = UpdateState.None;
            return true;
        }
        catch (Exception ex)
        {
            try { _swap.Undo(); } catch { }
            Error = "新版打不開（" + ex.Message + "）"; Set(UpdateState.Failed); return false;
        }
    }

    /// <summary>程式結束時：選過「等一下」的話先換好，下次打開就是新版</summary>
    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        Cancel(); _http.Dispose();
        if (State == UpdateState.Ready) try { _swap.Apply(); } catch { }
    }
}
