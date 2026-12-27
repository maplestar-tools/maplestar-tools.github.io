using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>調整遊戲視窗的比例與位置（只對視窗模式有效）</summary>
internal sealed class GameWindowForm : Form
{
    private readonly App _app;
    private readonly ComboBox _win = Theme.Combo(), _ratio = Theme.Combo(), _pos = Theme.Combo();
    private readonly NumericUpDown _w = Theme.Number(320, 10000), _h = Theme.Number(200, 6000);
    private readonly CheckBox _place = Theme.Check("套用後，把打王計時放到遊戲下方（不擋畫面）");
    private readonly Label _msg = new() { AutoSize = true, MaximumSize = new Size(440, 0), ForeColor = Theme.Accent, Margin = new Padding(3, 8, 3, 3) };
    private bool _busy, _loading;
    private bool _custom; // 大小是使用者自己填的，不是「最大」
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
        _ratio.Items.Add("自訂（寬和高各填各的）");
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
        _ratio.SelectedIndex = g.Ratio == WindowPlan.Custom ? WindowPlan.Ratios.Length : Math.Max(0, Array.FindIndex(WindowPlan.Ratios, r => r.Key == g.Ratio));
        _pos.SelectedIndex = Math.Max(0, Array.FindIndex(Positions, p => p.Key == g.Position));
        _place.Checked = g.PlaceTimer;
        // 上次自己填過大小就照樣顯示；沒填過（0）代表用「最大」，由 LoadWindows 算
        if (g.Width > 0 && g.Height > 0) { _w.Value = g.Width; _h.Value = g.Height; _custom = true; }
        LoadWindows();
        // 點開選單時抓最新的視窗；還沒選到遊戲時，切回這個視窗也會自動再找一次
        // 選好就記住，快捷鍵才知道哪個是遊戲
        _win.SelectionChangeCommitted += (_, _) => { if (Target is { } t) { (_app.Config.Game.Exe, _app.Config.Game.Title) = (t.Exe, t.Title); _app.ConfigChanged(); } };
        _win.DropDown += (_, _) => LoadWindows();
        Activated += (_, _) => { if (Target is not { } t || !Native.IsWindow(t.Handle)) LoadWindows(); };
        _win.SelectedIndexChanged += (_, _) => { if (_loading) return; _msg.Text = ""; if (!_custom) FillMax(); };
        _ratio.SelectedIndexChanged += (_, _) =>
        {
            // 改成自訂時留著目前的數字，從那裡開始改
            _msg.Text = IsCustom ? "寬和高可以分開填。遊戲不一定接受每種大小，不合適就按「還原」。" : "";
            if (IsCustom) _custom = true; else FillMax();
        };
        _w.ValueChanged += (_, _) => Link(true);
        _h.ValueChanged += (_, _) => Link(false);
    }

    private Native.WindowInfo? Target => _win.SelectedItem as Native.WindowInfo;
    private bool IsCustom => _ratio.SelectedIndex == WindowPlan.Ratios.Length; // 「自訂」排在最後一個
    private string RatioKey => IsCustom ? WindowPlan.Custom : WindowPlan.Ratios[Math.Max(0, _ratio.SelectedIndex)].Key;
    private double Ratio => WindowPlan.RatioOf(RatioKey);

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
        if (!_custom) FillMax(); // 自己填的大小不要蓋掉
    }

    private void FillMax()
    {
        if (Target is not { } t || !Native.IsWindow(t.Handle)) return;
        var (win, _, client) = Native.Geometry(t.Handle);
        var work = GameWindow.WorkArea(t.Handle);
        var (w, h) = IsCustom ? WindowPlan.MaxFree(win, client, work) : WindowPlan.MaxClient(win, client, work, Ratio);
        _custom = IsCustom; _busy = true; _w.Value = Math.Clamp(w, _w.Minimum, _w.Maximum); _h.Value = Math.Clamp(h, _h.Minimum, _h.Maximum); _busy = false;
    }

    /// <summary>改寬度時高度照比例換算，反過來也一樣</summary>
    private void Link(bool fromWidth)
    {
        if (_busy) return;
        if (IsCustom) { _custom = true; return; }
        _busy = _custom = true;
        if (fromWidth) _h.Value = Math.Clamp(Math.Round(_w.Value / (decimal)Ratio), _h.Minimum, _h.Maximum);
        else _w.Value = Math.Clamp(Math.Round(_h.Value * (decimal)Ratio), _w.Minimum, _w.Maximum);
        _busy = false;
    }

    private void Apply()
    {
        if (Environment.TickCount64 - _appliedAt < 300) return;
        if (Target is not { } t) { _msg.Text = "請先選擇遊戲的視窗。"; return; }
        if (!Native.IsWindow(t.Handle)) { LoadWindows(); _msg.Text = "剛才選的視窗已經關閉，請重新選擇。"; return; }
        if (IsCustom)
        {
            var (win, _, client) = Native.Geometry(t.Handle);
            var (maxW, maxH) = WindowPlan.MaxFree(win, client, GameWindow.WorkArea(t.Handle));
            if (_w.Value > maxW || _h.Value > maxH) { _msg.Text = $"超過螢幕放得下的大小，最多 {maxW}×{maxH}。"; return; }
        }
        _msg.Text = GameWindow.Apply(_app, t, (int)_w.Value, (int)_h.Value, _custom, RatioKey, Positions[Math.Max(0, _pos.SelectedIndex)].Key, _place.Checked).Message;
        _appliedAt = Environment.TickCount64;
    }

    private void Undo() => _msg.Text = GameWindow.Undo().Message;
}
