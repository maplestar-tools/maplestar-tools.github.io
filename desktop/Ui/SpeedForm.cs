using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>技能測速的視窗：框選 MP 數字、看結果。測速本身在 SpeedTest，視窗沒開也能用快捷鍵測</summary>
internal sealed class SpeedForm : Form
{
    private readonly App _app;
    private readonly Label _step = Theme.Label(""), _result = Theme.Label(""), _note = Theme.Label(""), _history = Theme.Label("");
    private readonly PictureBox _pic = new() { SizeMode = PictureBoxSizeMode.Zoom, Size = new Size(460, 46), BackColor = Color.Black, Margin = new Padding(3, 6, 3, 6) };
    private readonly Button _copy;
    private CaptureForm? _pick;

    public SpeedForm(App app)
    {
        _app = app;
        Theme.Apply(this, "技能測速", new Size(500, 480));
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false;
        var t = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(14) };
        foreach (var l in new[] { _step, _note, _history }) { l.UseMnemonic = false; l.MaximumSize = new Size(460, 0); }
        _result.Font = new Font(Font.FontFamily, 20f, FontStyle.Bold); _result.ForeColor = Theme.Accent;
        var btns = Theme.Flow(); btns.Controls.AddRange([Theme.Button("框選 MP 數字", Pick, true), Theme.Button("設定快捷鍵", () => app.ShowSettings("其他快捷鍵"))]);
        _copy = Theme.Button("複製詳細資料", () => { try { Clipboard.SetText(app.Speed.Details); _copy!.Text = "已複製"; } catch (System.Runtime.InteropServices.ExternalException) { _copy!.Text = "複製失敗，再按一次"; } });
        t.Controls.AddRange([_step, btns, _result, _note, _pic, _history, _copy]);
        Controls.Add(t);
        app.Speed.Changed += ShowState;
        FormClosed += (_, _) => { app.Speed.Changed -= ShowState; _pic.Image = null; };
        ShowState();
    }

    public void ShowState()
    {
        var s = _app.Speed;
        string key = _app.KeyText("speed");
        _step.Text = "1. 按「框選 MP 數字」，只框住 MP 的數字，越小越好。\n"
            + (key == "" ? "2. 按「設定快捷鍵」，選「技能測速」的按鍵。\n" : $"2. 快捷鍵是 {key}。\n")
            + $"3. 在遊戲裡按住技能，再按{(key == "" ? "快捷鍵" : $" {key}")}。響一聲開始，{SpeedTest.Seconds:0} 秒後再響就好了。\n測的時候不要喝水，MP 要夠用。不扣 MP 的技能不能測。";
        bool framed = Crop.Valid(_app.Config.Game.ShotBox(ShotKind.Mp).Box);
        _result.Text = s.Last is { } r ? $"每秒 {r.PerSecond:0.00} 次" : s.Running ? "測速中…" : "還沒有結果";
        _note.Text = s.Last is { } x ? $"平均 {1 / x.PerSecond:0.000} 秒放一次，每分鐘約 {x.PerSecond * 60:0} 次。看到 {x.Casts} 次，每秒看 {x.Fps:0} 張。\n這是扣 MP 的次數；按住型技能如果打好幾下才扣一次，實際會比這個快。"
            : s.Message != "" ? s.Message : framed ? "MP 數字已經框好，可以到遊戲裡測。" : "還沒框選 MP 數字。";
        _pic.Image = s.Picture; _pic.Visible = s.Picture != null;
        _history.Text = s.History.Count > 1 ? "最近幾次：" + string.Join("、", s.History) : "";
        _copy.Visible = s.Picture != null && !s.Running; _copy.Text = "複製詳細資料";
    }

    private void Pick()
    {
        if (_pick is { IsDisposed: false }) { _pick.Activate(); return; }
        _pick = new CaptureForm(_app, ShotKind.Mp, _ => { if (!IsDisposed) { ShowState(); Activate(); } });
        _pick.Show(this);
    }
}
