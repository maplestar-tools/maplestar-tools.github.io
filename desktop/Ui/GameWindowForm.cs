using System.ComponentModel;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>調整遊戲視窗的比例與位置（只對視窗模式有效）</summary>
internal sealed class GameWindowForm : Form
{
    private static (IntPtr Handle, Rc Win, bool Max)? _before; // 第一次套用前的樣子，給「還原」用
    private readonly App _app;
    private readonly ComboBox _win = Theme.Combo(), _ratio = Theme.Combo(), _pos = Theme.Combo();
    private readonly NumericUpDown _w = Theme.Number(320, 10000), _h = Theme.Number(200, 6000);
    private readonly CheckBox _place = Theme.Check("套用後，把打王計時放到遊戲下方（不擋畫面）");
    private readonly Label _msg = new() { AutoSize = true, MaximumSize = new Size(440, 0), ForeColor = Theme.Accent, Margin = new Padding(3, 8, 3, 3) };
    private bool _busy, _loading;
    private long _appliedAt; // 上次套用完的時間，連按時略過太快的

    private static readonly (string Key, string Label)[] Positions = [("top", "靠上（下方留給計時）"), ("center", "置中"), ("bottom", "靠下")];

    public GameWindowForm(App app)
    {
        _app = app;
        Theme.Apply(this, "調整遊戲視窗", new Size(490, 360));
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false;

        var t = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, Padding = new Padding(14), AutoSize = true };
        t.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize)); t.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        void Row(string label, Control c) { t.Controls.Add(Theme.Label(label)); t.Controls.Add(c); }
        void Wide(Control c) { t.Controls.Add(c); t.SetColumnSpan(c, 2); }

        _win.Dock = _ratio.Dock = _pos.Dock = DockStyle.Fill;
        Row("遊戲視窗", _win);
        foreach (var r in WindowPlan.Ratios) _ratio.Items.Add(r.Label);
        Row("畫面比例", _ratio);
        var size = Theme.Flow(); size.Controls.AddRange([_w, Theme.Label("×"), _h, Theme.Button("最大", FillMax)]);
        Row("畫面大小", size);
        foreach (var p in Positions) _pos.Items.Add(p.Label);
        Row("位置", _pos);
        Wide(_place);
        var btns = Theme.Flow(); btns.Controls.AddRange([Theme.Button("套用", Apply, true), Theme.Button("還原", Undo)]);
        Wide(btns); Wide(_msg);
        Controls.Add(t);

        var g = app.Config.Game;
        _ratio.SelectedIndex = Math.Max(0, Array.FindIndex(WindowPlan.Ratios, r => r.Key == g.Ratio));
        _pos.SelectedIndex = Math.Max(0, Array.FindIndex(Positions, p => p.Key == g.Position));
        _place.Checked = g.PlaceTimer;
        LoadWindows();
        // 點開選單時抓最新的視窗；還沒選到遊戲時，切回這個視窗也會自動再找一次
        // 選好就記住，快捷鍵才知道哪個是遊戲
        _win.SelectionChangeCommitted += (_, _) => { if (Target is { } t) { (_app.Config.Game.Exe, _app.Config.Game.Title) = (t.Exe, t.Title); _app.ConfigChanged(); } };
        _win.DropDown += (_, _) => LoadWindows();
        Activated += (_, _) => { if (Target is not { } t || !Native.IsWindow(t.Handle)) LoadWindows(); };
        _win.SelectedIndexChanged += (_, _) => { if (_loading) return; _msg.Text = ""; FillMax(); };
        _ratio.SelectedIndexChanged += (_, _) => FillMax();
        _w.ValueChanged += (_, _) => Link(true);
        _h.ValueChanged += (_, _) => Link(false);
    }

    private Native.WindowInfo? Target => _win.SelectedItem as Native.WindowInfo;
    private double Ratio => WindowPlan.Ratios[Math.Max(0, _ratio.SelectedIndex)].Ratio;

    private void LoadWindows()
    {
        var g = _app.Config.Game;
        var old = Target;
        var list = Native.ListWindows();
        var pick = (old == null ? null : list.FirstOrDefault(w => w.Handle == old.Handle)) // 已經選好的不要換掉
            ?? Native.FindGame(list, g);
        _loading = true;
        _win.Items.Clear(); _win.Items.AddRange([.. list]); _win.SelectedItem = pick;
        _loading = false;
        if (pick != null && pick.Handle == old?.Handle) return; // 同一個視窗：保留填好的大小
        _msg.Text = pick == null ? "請先開遊戲，再點「遊戲視窗」選擇。" : "";
        FillMax();
    }

    private void FillMax()
    {
        if (Target is not { } t || !Native.IsWindow(t.Handle)) return;
        var (win, _, client) = Native.Geometry(t.Handle);
        var (w, h) = WindowPlan.MaxClient(win, client, WorkArea(t.Handle), Ratio);
        _busy = true; _w.Value = Math.Clamp(w, _w.Minimum, _w.Maximum); _h.Value = Math.Clamp(h, _h.Minimum, _h.Maximum); _busy = false;
    }

    /// <summary>改寬度時高度照比例換算，反過來也一樣</summary>
    private void Link(bool fromWidth)
    {
        if (_busy) return;
        _busy = true;
        if (fromWidth) _h.Value = Math.Clamp(Math.Round(_w.Value / (decimal)Ratio), _h.Minimum, _h.Maximum);
        else _w.Value = Math.Clamp(Math.Round(_h.Value * (decimal)Ratio), _w.Minimum, _w.Maximum);
        _busy = false;
    }

    private static Rc WorkArea(IntPtr h) { var a = Screen.FromHandle(h).WorkingArea; return new Rc(a.Left, a.Top, a.Right, a.Bottom); }

    private void Apply()
    {
        if (Environment.TickCount64 - _appliedAt < 300) return;
        if (Target is not { } t) { _msg.Text = "請先選擇遊戲的視窗。"; return; }
        if (!Native.IsWindow(t.Handle)) { LoadWindows(); _msg.Text = "剛才選的視窗已經關閉，請重新選擇。"; return; }
        try
        {
            bool max = Native.IsMaximized(t.Handle);
            string pos = Positions[Math.Max(0, _pos.SelectedIndex)].Key;
            var work = WorkArea(t.Handle);
            bool wantFull = (int)_w.Value == work.W;
            if (_before?.Handle != t.Handle) _before = (t.Handle, max ? Native.NormalRect(t.Handle) : Native.Geometry(t.Handle).Win, max);
            // 已經最大化時直接改高度，不要先還原再最大化：遊戲會跳一下，而且來不及反應時會變成一般視窗
            bool full = wantFull && FullWidth(t.Handle, work, (int)_h.Value, pos);
            if (!full) Native.RestoreWindow(t.Handle);
            var (win, vis, client) = Native.Geometry(t.Handle);
            if (!full)
            {
                Rc Goal() => WindowPlan.Place(win, vis, client, work, (int)_w.Value, (int)_h.Value, pos);
                bool Done() => Native.Geometry(t.Handle) is var now && now.Client.W == (int)_w.Value && now.Client.H == (int)_h.Value && now.Win == Goal();
                Native.MoveWindow(t.Handle, Goal());
                // 剛從最大化變回來時，遊戲可能慢一步又改了大小，重新量再放一次
                if (!Wait(Done)) { (win, vis, client) = Native.Geometry(t.Handle); Native.MoveWindow(t.Handle, Goal()); Wait(Done); }
            }

            var g = _app.Config.Game;
            (g.Exe, g.Title, g.Ratio, g.Position, g.PlaceTimer) = (t.Exe, t.Title, WindowPlan.Ratios[_ratio.SelectedIndex].Key, pos, _place.Checked);
            _app.ConfigChanged();

            var after = Native.Geometry(t.Handle);
            if (full) after.Vis = after.Client; // 最大化的外框有一部分在螢幕外，計時改成接在遊戲畫面下面
            string msg = Math.Abs(after.Client.W - (int)_w.Value) <= 2 && Math.Abs(after.Client.H - (int)_h.Value) <= 2
                ? "已套用。" : $"遊戲沒有照這個大小改變，目前是 {after.Client.W}×{after.Client.H}。";
            if (_place.Checked)
                msg += pos != "top" ? " 位置選「靠上」才能把計時放到下方。" : _app.PlaceTimerBelow(after.Vis, work) ? " 計時已放到遊戲下方。" : " 遊戲下方空間不夠，計時的位置沒有變。";
            _msg.Text = msg;
        }
        catch (Win32Exception ex) { ShowError(ex); }
        finally { _appliedAt = Environment.TickCount64; }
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

    private void Undo()
    {
        if (_before is not { } b || !Native.IsWindow(b.Handle)) { _msg.Text = "沒有可以還原的視窗。"; return; }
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
            _before = null; _msg.Text = "已還原成原本的大小。";
        }
        catch (Win32Exception ex) { ShowError(ex); }
    }

    private void ShowError(Win32Exception ex) => _msg.Text = ex.NativeErrorCode == 5
        ? "沒有權限調整這個視窗。遊戲如果是用「系統管理員」開的，這個程式也要用系統管理員身分開啟。" : "調整失敗：" + ex.Message;
}
