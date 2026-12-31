using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>技能測速的視窗：框選 MP、看結果。測速本身在 SpeedTest，視窗沒開也能用快捷鍵測</summary>
internal sealed class SpeedForm : Form
{
    private readonly App _app;
    private readonly Label _step = Theme.Label(""), _result = Theme.Label(""), _note = Theme.Label(""), _history = Theme.Label("");
    private readonly PictureBox _pic = new() { SizeMode = PictureBoxSizeMode.Zoom, Size = new Size(460, 46), BackColor = Color.Black, Margin = new Padding(3, 6, 3, 6) };
    private readonly CheckBox _cast = new() { Text = "改測「放一下的冷卻技能」要多久", AutoSize = true, Margin = new Padding(3, 6, 3, 6) };
    private readonly Button _copy;
    private CaptureForm? _pick;

    public SpeedForm(App app)
    {
        _app = app;
        Theme.Apply(this, "技能測速", new Size(500, 590));
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false;
        var t = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(14) };
        foreach (var l in new[] { _step, _note, _history }) { l.UseMnemonic = false; l.MaximumSize = new Size(460, 0); }
        _result.Font = new Font(Font.FontFamily, 20f, FontStyle.Bold); _result.ForeColor = Theme.Accent;
        var btns = Theme.Flow(); btns.Controls.AddRange([Theme.Button("框選 MP", Pick, true), Theme.Button("設定快捷鍵", () => app.ShowSettings("其他快捷鍵"))]);
        _copy = Theme.Button("複製詳細資料", () => { try { Clipboard.SetText(app.Speed.Details); _copy!.Text = "已複製"; } catch (System.Runtime.InteropServices.ExternalException) { _copy!.Text = "複製失敗，再按一次"; } });
        t.Controls.AddRange([_cast, _step, btns, _result, _note, _pic, _history, _copy]);
        Controls.Add(t);
        _cast.Checked = app.Speed.CastMode; _cast.CheckedChanged += (_, _) => app.Speed.SetMode(_cast.Checked);
        app.Speed.Changed += ShowState;
        FormClosed += (_, _) => { app.Speed.Changed -= ShowState; _pic.Image = null; };
        ShowState();
    }

    public void ShowState()
    {
        var s = _app.Speed;
        string key = _app.KeyText("tool");
        _step.Text = "1. 按「框選 MP」，框住整條 MP，框一次就會記住。\n"
            + (key == "" ? "2. 按「設定快捷鍵」，選「工具箱快捷鍵」的按鍵。\n" : $"2. 快捷鍵是 {key}。這個視窗開著時，按了固定是測速。\n")
            + (s.CastMode
                ? $"3. 在遊戲裡站好，按{(key == "" ? "快捷鍵" : $" {key}")}。聽到聲音後等 1 秒，放一次冷卻技能，馬上按住主要技能不放，聽到第二聲再放開（最多 13 秒）。\n按錯了就再按一次快捷鍵停止。測的時候不要喝水。兩個技能都要會扣 MP。用你平常打的主要技能來接。"
                : $"3. 在遊戲裡按住技能，再按{(key == "" ? "快捷鍵" : $" {key}")}，聽到第二聲再放開（通常 3～5 秒，最多 10 秒）。\n按錯了就再按一次快捷鍵停止。測的時候不要喝水。不扣 MP 的技能不能測。");
        _cast.Enabled = !s.Running; _cast.Checked = s.CastMode; // 從網站按「測速」也會換
        bool framed = Crop.Valid(_app.Config.Game.ShotBox(ShotKind.Mp).Box);
        _result.Text = s.LastCast is { } c ? $"施放 {c:0.00} 秒" : s.Last is { } r ? $"每秒 {r.Rate:0.00} 次" : s.Running ? "測速中…" : "還沒有結果";
        _note.Text = s.LastCast != null ? (s.SameAsMain ? "和主要技能差不多久，請確認冷卻技能真的有放出來。\n" : "") + "同一個技能多測幾次，數字差不多就可以用。\n要算 DPM，在網站「裝備計算」最下面按技能旁邊的「測速」。"
            : s.Last is { } x ? $"{1 / x.Rate:0.00} 秒放一次，每分鐘約 {x.Rate * 60:0} 次。\n如果技能不是每次施放都扣 MP，實際會比這個快。\n要算 DPM，在網站「裝備計算」最下面按技能旁邊的「測速」。"
            : s.Message != "" ? s.Message : framed ? "MP 已經框好，可以到遊戲裡測。" : "還沒框選 MP。";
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
