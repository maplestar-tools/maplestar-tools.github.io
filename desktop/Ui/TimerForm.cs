using System.Diagnostics;
using System.Drawing.Drawing2D;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>打王計時：圓環卡片</summary>
internal sealed class TimerForm : OverlayForm
{
    private static readonly Color Bg = Color.FromArgb(34, 37, 46), CardBg = Color.FromArgb(35, 39, 51), Line = Color.FromArgb(66, 72, 88);
    private static readonly Color Green = Color.FromArgb(46, 230, 166), Gold = Color.FromArgb(255, 200, 74), Blue = Color.FromArgb(110, 168, 255);

    private readonly App _app;
    private readonly Dictionary<string, TimerCard> _state = []; // 用技能 id 記住倒數，切換王或改設定時不會中斷
    private List<TimerCard> _cards = [];
    private List<Box> _boxes = [];
    private readonly List<(Box Box, string Text, string Tip, Action Click, bool On)> _buttons = [];
    private Box _bossBox;
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 30 };
    private readonly HashSet<int> _down = [];   // 目前按著的快捷鍵，避免按住時重複觸發
    private readonly ToolTip _tip = new();
    private string _tipShown = "";
    private double _lastRender;
    private bool _hover;

    // 滑鼠拖曳：移動視窗、調整寬度、交換卡片
    private enum Drag { None, Pending, Move, Resize, Card }
    private Drag _drag;
    private Point _downAt, _origin;
    private int _downCard = -1, _dropCard = -1;
    private double _widthAtDown;

    private AppConfig Cfg => _app.Config;
    private static double Now => Stopwatch.GetTimestamp() / (double)Stopwatch.Frequency;
    private double Scale1 => Cfg.Zoom * Dpi;

    public TimerForm(App app)
    {
        _app = app;
        Text = "打王計時";
        _timer.Tick += (_, _) => OnTick();
        Rebuild();
        Location = KeepOnScreen(Cfg.TimerX, Cfg.TimerY, Size, wa => new Point(wa.Left + (wa.Width - Width) / 2, wa.Bottom - Height - 8));
    }

    protected override void OnShown(EventArgs e)
    {
        Rebuild(); // 視窗建立後才知道螢幕縮放比例
        base.OnShown(e);
        foreach (var s in Cfg.VisibleSkills()) if (s.Key != 0) Native.KeyPressed(s.Key); // 清掉開啟前按過的紀錄
        _timer.Start();
    }

    /// <summary>設定、王、縮放改變後重新排版；進行中的倒數保留</summary>
    public void Rebuild()
    {
        var alive = Cfg.Player.Concat(Cfg.Bosses.SelectMany(b => b.Skills)).ToDictionary(s => s.Id);
        foreach (var id in _state.Keys.Where(k => !alive.ContainsKey(k)).ToList()) _state.Remove(id);
        foreach (var (id, card) in _state)
        {
            if (card.Skill.Type != alive[id].Type) card.Reset();
            card.Skill = alive[id];
        }
        _cards = Cfg.VisibleSkills().Select(s => _state.TryGetValue(s.Id, out var c) ? c : _state[s.Id] = new TimerCard(s)).ToList();

        double w = Math.Max(Cfg.TimerWidth, 252);
        (_boxes, double h) = CardLayout.Arrange(_cards.Count, w);
        Size = new Size((int)Math.Round(w * Scale1), (int)Math.Round(h * Scale1));

        // 標題列的按鈕，由右往左排
        _buttons.Clear();
        double x = w - 4;
        void Btn(double bw, string text, string tip, Action click, bool on = false)
        {
            x -= bw; _buttons.Add((new Box(x, 4, bw - 2, CardLayout.Header - 6), text, tip, click, on));
        }
        Btn(22, "×", "關閉打王計時", Close);
        Btn(38, "設定", "技能、秒數、快捷鍵、語音、外觀", () => _app.ShowSettings("打王技能"));
        Btn(22, "＋", "放大", () => SetZoom(Cfg.Zoom + 0.1));
        Btn(22, "－", "縮小", () => SetZoom(Cfg.Zoom - 0.1));
        Btn(38, "重置", "全部歸零", ResetAll);
        Btn(38, "語音", "開關語音提醒", () => { Cfg.VoiceOn = !Cfg.VoiceOn; _app.ConfigChanged(); }, Cfg.VoiceOn);
        _bossBox = new Box(6, 4, Math.Max(40, x - 10), CardLayout.Header - 6);
        Render();
    }

    private void SetZoom(double z)
    {
        Cfg.Zoom = Math.Round(Math.Clamp(z, 0.5, 2.5), 1);
        Rebuild();
        // 在螢幕邊緣放大時往內移，不要超出螢幕
        var wa = Screen.FromControl(this).WorkingArea;
        Location = new Point(Math.Max(wa.Left, Math.Min(Left, wa.Right - Width)), Math.Max(wa.Top, Math.Min(Top, wa.Bottom - Height)));
        Render(); SavePlace();
    }

    private void ResetAll() { foreach (var c in _state.Values) c.Reset(); Render(); }

    /// <summary>放到遊戲下方空出來的地方；放不下會先縮小。回傳是否放得下</summary>
    public bool PlaceBelow(Rc game, Rc work)
    {
        int room = work.B - game.B;
        // 儘量排成一排
        double oneRow = _cards.Count * (CardLayout.CardW + CardLayout.Gap) - CardLayout.Gap + CardLayout.Pad * 2;
        double h = CardLayout.Arrange(1, 300).Height;
        double zoom = Math.Min(Cfg.Zoom, Math.Min(room / (h * Dpi), work.W / (oneRow * Dpi)));
        if (zoom < 0.5) return false;
        Cfg.Zoom = Math.Floor(zoom * 100) / 100;
        Cfg.TimerWidth = (int)Math.Ceiling(Math.Max(oneRow, 252));
        Rebuild();
        Location = new Point(work.L + (work.W - Width) / 2, game.B + (room - Height) / 2);
        SavePlace(); Render();
        return true;
    }

    // ----- 時間與快捷鍵 -----
    private void OnTick()
    {
        double now = Now;
        bool changed = PollHotkeys(now);
        bool running = false;
        foreach (var c in _state.Values)
        {
            if (!c.Running) continue;
            running = true;
            // 換到別隻王時，原本那隻的倒數繼續走，但不念
            if (c.Tick(now, Cfg.VoiceLead) is { } say && Cfg.VoiceOn && _cards.Contains(c)) _app.Voice.Say(say, Cfg.VoiceId, Cfg.VoiceRate);
            if (!c.Running) changed = true;
        }
        if (changed || running && now - _lastRender >= 0.1) { _lastRender = now; Render(); }
    }

    private bool PollHotkeys(double now)
    {
        if (!Cfg.HotkeysOn) return false;
        bool any = false, mine = Native.ForegroundIsMe();
        bool? allowed = null; // 真的有按鍵時才查
        foreach (var c in _cards)
        {
            int vk = c.Skill.Key;
            if (vk == 0) continue;
            if (!Native.KeyPressed(vk)) { _down.Remove(vk); continue; }
            if (!_down.Add(vk) || mine) continue;
            if (!(allowed ??= Cfg.HotkeyAllowed(Native.ForegroundExe()))) continue; // 在別的程式打字時不觸發
            c.Hotkey(now); any = true;
        }
        return any;
    }

    // ----- 滑鼠 -----
    private (double X, double Y) Logical(Point p) => (p.X / Scale1, p.Y / Scale1);
    private int CardAt(Point p) { var (x, y) = Logical(p); return _boxes.FindIndex(b => b.Contains(x, y)); }
    private bool InGrip(Point p) => p.X > Width - 16 * Scale1 && p.Y > Height - 16 * Scale1;

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        _downAt = Cursor.Position; _origin = Location; _widthAtDown = Cfg.TimerWidth;
        _downCard = CardAt(e.Location);
        _drag = InGrip(e.Location) ? Drag.Resize : Drag.Pending;
        Capture = true;
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        var d = new Size(Cursor.Position.X - _downAt.X, Cursor.Position.Y - _downAt.Y);
        if (_drag == Drag.Pending && Math.Abs(d.Width) + Math.Abs(d.Height) > 6 * Dpi) _drag = _downCard >= 0 ? Drag.Card : Drag.Move;
        switch (_drag)
        {
            case Drag.Move: Location = _origin + d; Render(); break;
            case Drag.Resize:
                int w = (int)Math.Clamp(_widthAtDown + d.Width / Scale1, 252, 6000);
                if (w != Cfg.TimerWidth) { Cfg.TimerWidth = w; Rebuild(); }
                break;
            case Drag.Card:
                int to = CardAt(e.Location);
                if (to >= 0 && !SameList(_downCard, to)) to = -1;
                if (to != _dropCard) { _dropCard = to; Render(); }
                break;
            case Drag.None: UpdateHover(e.Location); break;
        }
    }

    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Right) { ShowMenu(CardAt(e.Location)); return; }
        if (e.Button != MouseButtons.Left) return;
        var drag = _drag; _drag = Drag.None; Capture = false;
        int from = _downCard, to = _dropCard; _downCard = _dropCard = -1;
        if (drag is Drag.Move or Drag.Resize) SavePlace();
        else if (drag == Drag.Card) { if (to >= 0 && to != from) MoveCard(from, to); else Render(); }
        else if (drag == Drag.Pending)
        {
            var (x, y) = Logical(e.Location);
            if (from >= 0) { if (CardAt(e.Location) == from) { _cards[from].Click(Now); Render(); } }
            else if (_buttons.FirstOrDefault(b => b.Box.Contains(x, y)) is { Click: not null } b) b.Click();
            else if (_bossBox.Contains(x, y)) ShowBossMenu();
        }
    }

    protected override void OnMouseDoubleClick(MouseEventArgs e)
    {
        int i = CardAt(e.Location);
        if (e.Button == MouseButtons.Left && i >= 0) { _cards[i].Restart(Now); Render(); }
    }

    protected override void OnMouseLeave(EventArgs e) { _hover = false; _tip.Hide(this); _tipShown = ""; Render(); }

    private void UpdateHover(Point p)
    {
        var (x, y) = Logical(p);
        if (!_hover) { _hover = true; Render(); }
        Cursor = InGrip(p) ? Cursors.SizeWE : CardAt(p) >= 0 || _bossBox.Contains(x, y) || _buttons.Any(b => b.Box.Contains(x, y)) ? Cursors.Hand : Cursors.SizeAll;
        string tip = _buttons.FirstOrDefault(b => b.Box.Contains(x, y)).Tip ?? "";
        if (tip == _tipShown) return;
        _tipShown = tip;
        if (tip == "") _tip.Hide(this); else _tip.Show(tip, this, p.X + 12, p.Y + 20, 2500);
    }

    private bool SameList(int a, int b) => Cfg.Player.Contains(_cards[a].Skill) == Cfg.Player.Contains(_cards[b].Skill);

    private void MoveCard(int from, int to)
    {
        Skill s = _cards[from].Skill, target = _cards[to].Skill;
        var list = Cfg.Player.Contains(s) ? Cfg.Player : Cfg.Current!.Skills;
        int at = list.IndexOf(target);
        list.Remove(s); list.Insert(at, s);
        _app.ConfigChanged();
    }

    private void SavePlace() { Cfg.TimerX = Left; Cfg.TimerY = Top; _app.SaveSoon(); }

    // ----- 選單 -----
    private void Popup(ContextMenuStrip m)
    {
        Native.SetForegroundWindow(Handle); // 讓點選單以外的地方時選單會關掉
        m.Closed += (_, _) => BeginInvoke(m.Dispose);
        m.Show(Cursor.Position);
    }

    private void ShowBossMenu()
    {
        var m = new ContextMenuStrip();
        foreach (var b in Cfg.Bosses)
            m.Items.Add(new ToolStripMenuItem(b.Name.Replace("&", "&&"), null, (_, _) => { Cfg.CurrentBoss = b.Name; _app.ConfigChanged(); }) { Checked = b == Cfg.Current });
        m.Items.Add(new ToolStripSeparator());
        m.Items.Add(new ToolStripMenuItem("顯示角色技能", null, (_, _) => { Cfg.ShowPlayer = !Cfg.ShowPlayer; _app.ConfigChanged(); }) { Checked = Cfg.ShowPlayer });
        Popup(m);
    }

    private void ShowMenu(int i)
    {
        var m = new ContextMenuStrip();
        if (i >= 0)
        {
            var c = _cards[i];
            m.Items.Add("重置", null, (_, _) => { c.Reset(); Render(); });
            if (!c.Skill.IsCounter)
                m.Items.Add(new ToolStripMenuItem("自動重來（倒數結束後再倒數一次）", null, (_, _) => { c.Skill.Loop = !c.Skill.Loop; _app.ConfigChanged(); }) { Checked = c.Skill.Loop });
            m.Items.Add("隱藏這張（可在設定裡恢復）", null, (_, _) => { c.Reset(); c.Skill.Hidden = true; _app.ConfigChanged(); });
            m.Items.Add(new ToolStripSeparator());
        }
        m.Items.Add(new ToolStripMenuItem("使用快捷鍵", null, (_, _) => { Cfg.HotkeysOn = !Cfg.HotkeysOn; _app.ConfigChanged(); }) { Checked = Cfg.HotkeysOn });
        m.Items.Add("血條刻度", null, (_, _) => _app.ToggleRuler());
        m.Items.Add("調整遊戲視窗", null, (_, _) => _app.ShowGameWindow());
        m.Items.Add("開啟工具箱網頁", null, (_, _) => _app.ShowMain());
        m.Items.Add("設定", null, (_, _) => _app.ShowSettings());
        Popup(m);
    }

    // ----- 畫面 -----
    private static Font F(float px, FontStyle st = FontStyle.Bold) => new("Microsoft JhengHei UI", px, st, GraphicsUnit.Pixel);
    private const float Hd = (float)CardLayout.Header;
    private static RectangleF R(Box b) => new((float)b.X, (float)b.Y, (float)b.W, (float)b.H);

    protected override void Draw(Graphics g)
    {
        float s = (float)Scale1, w = Width / s, h = Height / s;
        g.ScaleTransform(s, s);
        double now = Now;

        if (Cfg.BgAlpha > 0) { using var b = new SolidBrush(A(Cfg.BgAlpha, Bg)); using var p = Round(new(0, 0, w, h), 16); g.FillPath(b, p); }

        // 標題列：滑鼠不在上面時變淡
        int ha = _hover ? 95 : 55;
        using (var bar = new SolidBrush(A(ha, Bg))) using (var p = Round(new(2, 2, w - 4, Hd - 2), 12)) g.FillPath(bar, p);
        using (var f = F(14)) using (var br = new SolidBrush(A(ha + 5, Color.White)))
        using (var left = new StringFormat(Center) { Alignment = StringAlignment.Near })
            g.DrawString((Cfg.Current?.Name ?? "（沒有王）") + "  ▼", f, br, new RectangleF((float)_bossBox.X + 6, 3, (float)_bossBox.W - 6, Hd - 4), left);
        using (var f = F(12))
            foreach (var btn in _buttons)
            {
                if (btn.On) { using var on = new SolidBrush(A(ha - 20, Color.FromArgb(38, 140, 104))); using var p = Round(R(btn.Box), 8); g.FillPath(on, p); }
                using var br = new SolidBrush(A(ha + 5, Color.FromArgb(225, 228, 235)));
                g.DrawString(btn.Text, f, br, RectangleF.Inflate(R(btn.Box), 4, 1), Center);
            }

        if (_cards.Count == 0)
        {
            using var f = F(14); using var br = new SolidBrush(Color.White);
            g.DrawString("沒有卡片，請按「設定」新增", f, br, new RectangleF(0, Hd, w, h - Hd), Center);
        }
        for (int i = 0; i < _cards.Count; i++) DrawCard(g, _cards[i], R(_boxes[i]), now, i == _dropCard && i != _downCard);

        // 右下角：拖曳調整寬度
        using var grip = new Pen(A(_hover ? 80 : 35, Color.White), 1.4f);
        for (int k = 1; k <= 3; k++) g.DrawLine(grip, w - 3 - k * 3.5f, h - 4, w - 4, h - 3 - k * 3.5f);
    }

    private void DrawCard(Graphics g, TimerCard c, RectangleF r, double now, bool drop)
    {
        var sk = c.Skill;
        bool player = Cfg.Player.Contains(sk);
        using (var bg = new SolidBrush(A(Cfg.CardAlpha, CardBg)))
        using (var border = new Pen(drop ? Color.White : sk.Loop ? Color.FromArgb(255, 214, 51) : A(Cfg.CardAlpha, Line), drop || sk.Loop ? 2.4f : 1))
        using (var p = Round(RectangleF.Inflate(r, -1, -1), 18)) { g.FillPath(bg, p); g.DrawPath(border, p); }

        // 名稱太長就縮小字體，還是放不下才用「…」
        float size = 15;
        using (var f0 = F(15)) { float tw = g.MeasureString(sk.Name, f0).Width; if (tw > r.Width - 4) size = Math.Max(10, 15 * (r.Width - 4) / tw); }
        using (var f = F(size)) using (var br = new SolidBrush(player ? Blue : Gold)) g.DrawString(sk.Name, f, br, new RectangleF(r.X + 1, r.Y + 4, r.Width - 2, 20), Center);

        // 圓環
        const float D = 66;
        var ring = new RectangleF(r.X + (r.Width - D) / 2, r.Y + 30, D, D);
        bool ready = !sk.IsCounter && !c.Running, done = ready || c.Full;
        double frac = c.Fraction(now);
        using (var track = new Pen(Color.FromArgb(69, 74, 87), 7)) g.DrawEllipse(track, ring);
        if (done) { using var pen = new Pen(Green, 7); g.DrawEllipse(pen, ring); }
        else if (frac > 0)
        {
            using var grad = new LinearGradientBrush(RectangleF.Inflate(ring, 6, 6), Color.FromArgb(255, 184, 74), Color.FromArgb(255, 107, 74), 90f);
            using var pen = new Pen(grad, 7) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.DrawArc(pen, ring, -90, (float)(360 * frac));
        }
        string text = sk.IsCounter ? $"{c.Count}/{sk.Value}" : ready ? "READY" : c.DisplaySeconds(now).ToString();
        float ts = ready ? 14 : text.Length <= 3 ? 26 : text.Length == 4 ? 20 : 16;
        using (var f = new Font("Arial", ts, FontStyle.Bold, GraphicsUnit.Pixel)) using (var br = new SolidBrush(done ? Green : Gold))
            g.DrawString(text, f, br, new RectangleF(ring.X - 6, ring.Y + 1, ring.Width + 12, ring.Height), Center);

        // 快捷鍵
        if (sk.Key != 0 && Cfg.HotkeysOn)
        {
            var tag = new RectangleF(r.X + 20, r.Bottom - 20, r.Width - 40, 15);
            using var bg = new SolidBrush(Color.FromArgb(38, 52, 79)); using var p = Round(tag, 8); g.FillPath(bg, p);
            using var f = F(11, FontStyle.Regular); using var br = new SolidBrush(Color.FromArgb(205, 216, 238));
            g.DrawString(KeyNames.Of(sk.Key), f, br, tag, Center);
        }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        _timer.Dispose(); _tip.Dispose();
        base.OnFormClosed(e);
    }
}
