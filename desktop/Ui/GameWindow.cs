using System.ComponentModel;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>實際調整遊戲視窗的大小和位置（「調整遊戲視窗」和快捷鍵共用）</summary>
internal static class GameWindow
{
    private static (IntPtr Handle, Rc Win, bool Max)? _before; // 第一次套用前的樣子，給「還原」用

    public static Rc WorkArea(IntPtr h) { var a = Screen.FromHandle(h).WorkingArea; return new Rc(a.Left, a.Top, a.Right, a.Bottom); }

    /// <summary>快捷鍵：套用上次的設定，不開視窗；回傳有沒有成功</summary>
    public static bool ApplyLast(App app)
    {
        var g = app.Config.Game;
        // 要是上次套用的那個程式才調整，避免動到別的視窗
        if (!g.Applied || Native.FindGame(Native.ListWindows(), g) is not { } t || t.Exe != g.Exe || (t.Exe == "" && t.Title != g.Title)) return false;
        var (w, h) = (g.Width, g.Height);
        if (w == 0 || h == 0)
        {
            var (win, _, client) = Native.Geometry(t.Handle);
            (w, h) = WindowPlan.MaxClient(win, client, WorkArea(t.Handle), (WindowPlan.Ratios.FirstOrDefault(r => r.Key == g.Ratio) is { Key: not null } r ? r : WindowPlan.Ratios[0]).Ratio);
        }
        return Apply(app, t, w, h, g.Width != 0 && g.Height != 0, g.Ratio, g.Position, g.PlaceTimer).Ok;
    }

    /// <summary>套用並記住設定。w、h = 遊戲畫面的大小；custom = 使用者自己填的大小，否則每次都用螢幕放得下的最大</summary>
    public static (bool Ok, string Message) Apply(App app, Native.WindowInfo t, int w, int h, bool custom, string ratio, string pos, bool placeTimer)
    {
        try
        {
            bool max = Native.IsMaximized(t.Handle);
            var work = WorkArea(t.Handle);
            bool wantFull = w == work.W;
            if (_before?.Handle != t.Handle) _before = (t.Handle, max ? Native.NormalRect(t.Handle) : Native.Geometry(t.Handle).Win, max);
            // 已經最大化時直接改高度，不要先還原再最大化：遊戲會跳一下，而且來不及反應時會變成一般視窗
            bool full = wantFull && FullWidth(t.Handle, work, h, pos);
            if (!full) Native.RestoreWindow(t.Handle);
            var (win, vis, client) = Native.Geometry(t.Handle);
            if (!full)
            {
                Rc Goal() => WindowPlan.Place(win, vis, client, work, w, h, pos);
                bool Done() => Native.Geometry(t.Handle) is var now && now.Client.W == w && now.Client.H == h && now.Win == Goal();
                Native.MoveWindow(t.Handle, Goal());
                // 剛從最大化變回來時，遊戲可能慢一步又改了大小，重新量再放一次
                if (!Wait(Done)) { (win, vis, client) = Native.Geometry(t.Handle); Native.MoveWindow(t.Handle, Goal()); Wait(Done); }
            }

            var g = app.Config.Game;
            (g.Exe, g.Title, g.Ratio, g.Position, g.PlaceTimer) = (t.Exe, t.Title, ratio, pos, placeTimer);
            (g.Applied, g.Width, g.Height) = (true, custom ? w : 0, custom ? h : 0);
            app.ConfigChanged();

            var after = Native.Geometry(t.Handle);
            if (full) after.Vis = after.Client; // 最大化的外框有一部分在螢幕外，計時改成接在遊戲畫面下面
            bool ok = Math.Abs(after.Client.W - w) <= 2 && Math.Abs(after.Client.H - h) <= 2;
            string msg = ok
                ? "已套用。" : $"遊戲沒有照這個大小改變，目前是 {after.Client.W}×{after.Client.H}。";
            if (placeTimer)
                msg += pos != "top" ? " 位置選「靠上」才能把計時放到下方。" : app.PlaceTimerBelow(after.Vis, work) ? " 計時已放到遊戲下方。" : " 遊戲下方空間不夠，計時的位置沒有變。";
            return (ok, msg);
        }
        catch (Win32Exception ex) { return (false, Error(ex)); }
    }

    /// <summary>和螢幕一樣寬：最大化後再改高度。遊戲不接受時變回一般視窗並回傳 false，改用原本的方式</summary>
    private static bool FullWidth(IntPtr h, Rc work, int clientH, string pos)
    {
        Native.RestoreIfMinimized(h);
        if (!Native.IsMaximized(h)) Native.MaximizeWindow(h);
        if (Wait(() => Native.IsMaximized(h) && Native.Geometry(h).Client.W == work.W))
        {
            var (win, _, client) = Native.Geometry(h);
            var to = WindowPlan.PlaceFullWidth(win, client, work, clientH, pos);
            if (to == win) return true; // 已經是這個樣子，不用動
            Native.MoveWindow(h, to);
            if (Wait(() => Native.IsMaximized(h) && Native.Geometry(h).Client is var now && now.W == work.W && now.H == clientH)) return true;
        }
        Native.RestoreWindow(h);
        return false;
    }

    /// <summary>遊戲可能慢一點才反應，最多等半秒</summary>
    private static bool Wait(Func<bool> ok)
    {
        // 連續幾次都對才算，避免遊戲慢一步又改掉
        for (int i = 0, good = 0; i < 25; i++) { good = ok() ? good + 1 : 0; if (good == 4) return true; Thread.Sleep(20); }
        return false;
    }

    public static (bool Ok, string Message) Undo()
    {
        if (_before is not { } b || !Native.IsWindow(b.Handle)) return (false, "沒有可以還原的視窗。");
        try
        {
            if (b.Max && Native.IsMaximized(b.Handle))
            {
                // 原本就是最大化：直接拉回整個螢幕高，不用先還原
                var (win, _, client) = Native.Geometry(b.Handle);
                Native.MoveWindow(b.Handle, WindowPlan.FullMaximized(win, client, WorkArea(b.Handle)));
            }
            else
            {
                Native.RestoreWindow(b.Handle);
                Native.MoveWindow(b.Handle, b.Win);
                if (b.Max) Native.MaximizeWindow(b.Handle);
            }
            _before = null;
            return (true, "已還原成原本的大小。");
        }
        catch (Win32Exception ex) { return (false, Error(ex)); }
    }

    private static string Error(Win32Exception ex) => ex.NativeErrorCode == 5
        ? "沒有權限調整這個視窗。遊戲如果是用「系統管理員」開的，這個程式也要用系統管理員身分開啟。" : "調整失敗：" + ex.Message;
}
