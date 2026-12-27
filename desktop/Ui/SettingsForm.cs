using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>所有設定都在這裡，用分頁分開。改了馬上生效並自動存檔</summary>
internal sealed class SettingsForm : Form
{
    private const string PlayerLabel = "通用技能（每隻王都顯示）";
    private readonly App _app;
    // 分頁自己做：內建的分頁列是白色，和視窗標題分不出來
    private static readonly string[] Tabs = ["打王技能", "語音", "計時外觀", "血條刻度", "其他快捷鍵", "備份"];
    private readonly FlowLayoutPanel _nav = Theme.Flow();
    private readonly Panel _body = new() { Dock = DockStyle.Fill };
    private readonly Dictionary<string, Button> _navBtn = [];
    private readonly Dictionary<string, Panel> _pages = [];
    private string _tab = Tabs[0];
    private bool _scaled;
    private readonly CheckBox _hot = Theme.Check("使用快捷鍵"), _gameOnly = Theme.Check(""), _showPlayer = Theme.Check("顯示通用技能");
    private readonly ComboBox _boss = Theme.Combo();
    private readonly DataGridView _grid = new();
    private readonly Label _hint = new() { AutoSize = true, ForeColor = Theme.Accent, Margin = new Padding(6, 8, 3, 3) };
    private bool _loading;
    private Button? _clearMarks; // 血條刻度的清除標記
    private readonly Label _verText = Theme.Label(""); // 最下面的版本和更新狀態
    private readonly Button _verBtn;
    private string _verNote = "";
    private Action? _keyTexts;   // 更新「其他快捷鍵」分頁顯示的按鍵

    private AppConfig Cfg => _app.Config;
    private List<Skill> Skills => _boss.SelectedIndex <= 0 ? Cfg.Player : Cfg.Bosses[_boss.SelectedIndex - 1].Skills;

    public SettingsForm(App app)
    {
        _app = app;
        Theme.Apply(this, "設定", new Size(940, 540));
        MinimumSize = new Size(560, 400);
        _nav.Dock = DockStyle.Top; _nav.Padding = new Padding(8, 8, 8, 0); _nav.BackColor = Color.FromArgb(16, 17, 21);
        foreach (var t in Tabs)
        {
            var b = _navBtn[t] = Theme.Button(t, () => SelectTab(t));
            b.Margin = new Padding(0, 0, 4, 0); b.Padding = new Padding(12, 5, 12, 5); b.FlatAppearance.BorderSize = 0;
            _nav.Controls.Add(b);
        }
        // 版本固定在最下面，每個分頁都看得到
        var ver = Theme.Flow(); ver.Dock = DockStyle.Bottom; ver.Padding = new Padding(8, 3, 8, 3); ver.BackColor = _nav.BackColor;
        _verText.UseMnemonic = false; _verBtn = Theme.Button("檢查更新", VersionClick);
        ver.Controls.AddRange([_verText, _verBtn]);
        Controls.Add(_body); Controls.Add(_nav); Controls.Add(ver);
        app.Updater.Changed += ShowVersion; FormClosed += (_, _) => app.Updater.Changed -= ShowVersion;
        ShowVersion();
        SkillTab(); BuildOthers(); LoadBosses(Cfg.Current?.Name); SelectTab(_tab);
    }

    protected override void OnLoad(EventArgs e) { base.OnLoad(e); _scaled = true; }

    // ===== 版本 =====
    private void ShowVersion()
    {
        var u = _app.Updater;
        (string note, _verBtn.Text) = u.State switch
        {
            UpdateState.Found => ($"有新版 {u.NewVersion}", "更新"),
            UpdateState.Downloading => (u.Percent < 100 ? $"正在下載新版… {u.Percent}%" : "正在檢查檔案…", "取消"),
            UpdateState.Ready => ("新版準備好了，重新開啟就會更新（計時會中斷）", "重新開啟"),
            UpdateState.Failed => ($"更新失敗：{u.Error}", "再試一次"),
            _ => (_verNote, "檢查更新"),
        };
        _verText.Text = $"目前版本 {Release.Show(Updater.Current)}" + (note == "" ? "" : "　" + note);
    }

    private async void VersionClick()
    {
        var u = _app.Updater;
        switch (u.State)
        {
            case UpdateState.Found or UpdateState.Failed: _ = u.Download(); return;
            case UpdateState.Downloading: u.Cancel(); return;
            case UpdateState.Ready: _app.RestartToUpdate(); return;
        }
        _verBtn.Enabled = false; _verNote = "檢查中…"; ShowVersion();
        string note = await u.CheckNow();
        if (IsDisposed) return; // 查的時候關掉了設定
        _verNote = note; _verBtn.Enabled = true; ShowVersion();
    }

    /// <summary>除了技能以外的分頁，設定被別的地方改掉時整頁重做</summary>
    private void BuildOthers()
    {
        foreach (var t in Tabs.Skip(1)) if (_pages.Remove(t, out var old)) old.Dispose();
        VoiceTab(); LookTab(); RulerTab(); KeyTab(); BackupTab();
        // 開啟之後才做的分頁，要自己照螢幕縮放比例放大
        if (_scaled) foreach (var t in Tabs.Skip(1)) _pages[t].Scale(new SizeF(DeviceDpi / 96f, DeviceDpi / 96f));
    }

    public void SelectTab(string tab)
    {
        _tab = tab;
        foreach (var (t, p) in _pages) p.Visible = t == tab;
        foreach (var (t, b) in _navBtn) { b.BackColor = t == tab ? Color.FromArgb(214, 96, 48) : Theme.Panel; b.ForeColor = t == tab ? Color.White : Color.FromArgb(180, 185, 196); }
    }

    private Panel Page(string title)
    {
        var p = new Panel { Dock = DockStyle.Fill, BackColor = Theme.Back, ForeColor = Theme.Fore, Padding = new Padding(10), Visible = title == _tab };
        _pages[title] = p; _body.Controls.Add(p);
        return p;
    }

    // ===== 技能 =====
    private void SkillTab()
    {
        var page = Page(Tabs[0]);
        _boss.Width = 230;
        _boss.SelectedIndexChanged += (_, _) => { if (!_loading) LoadSkills(); };
        var top = Theme.Flow(); top.Dock = DockStyle.Top;
        top.Controls.AddRange([_boss, Theme.Button("新增王", AddBoss), Theme.Button("改名", RenameBoss), Theme.Button("刪除王", DeleteBoss)]);
        var keys = Theme.Flow(); keys.Dock = DockStyle.Top; keys.Controls.AddRange([_showPlayer, _hot, _gameOnly]);
        // 和計時右上角的「通用」是同一個設定
        _showPlayer.CheckedChanged += (_, _) => { if (_loading) return; Cfg.ShowPlayer = _showPlayer.Checked; _app.ConfigChanged(this); };
        _hot.CheckedChanged += (_, _) => { if (_loading) return; Cfg.HotkeysOn = _hot.Checked; ShowKeyOptions(); _app.ConfigChanged(this); };
        _gameOnly.CheckedChanged += (_, _) => { if (_loading) return; Cfg.HotkeysGameOnly = _gameOnly.Checked; _app.SaveSoon(); };
        var bottom = Theme.Flow(); bottom.Dock = DockStyle.Bottom;
        bottom.Controls.AddRange([Theme.Button("＋ 新增技能", AddSkill, true), Theme.Button("刪除技能", DeleteSkill), Theme.Button("↑ 上移", () => MoveSkill(-1)), Theme.Button("↓ 下移", () => MoveSkill(1)), _hint]);

        _grid.Dock = DockStyle.Fill; _grid.BackgroundColor = Theme.Back; _grid.BorderStyle = BorderStyle.None; _grid.GridColor = Theme.Border;
        _grid.AllowUserToAddRows = _grid.AllowUserToDeleteRows = _grid.AllowUserToResizeRows = _grid.RowHeadersVisible = _grid.EnableHeadersVisualStyles = _grid.MultiSelect = false;
        _grid.SelectionMode = DataGridViewSelectionMode.CellSelect; _grid.EditMode = DataGridViewEditMode.EditOnEnter;
        _grid.AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells; _grid.ColumnHeadersHeightSizeMode = DataGridViewColumnHeadersHeightSizeMode.AutoSize;
        _grid.DefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Panel, ForeColor = Theme.Fore, SelectionBackColor = Color.FromArgb(70, 80, 104), SelectionForeColor = Color.White, Padding = new Padding(2, 4, 2, 4) };
        _grid.ColumnHeadersDefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Back, ForeColor = Theme.Accent, SelectionBackColor = Theme.Back, WrapMode = DataGridViewTriState.False, Padding = new Padding(2, 4, 2, 4) };

        // fill = 0：寬度剛好放得下標題和內容；其他：分剩下的空間，不夠時可以左右捲動
        void Col(DataGridViewColumn c, string name, string head, float fill, int min, string tip)
        {
            c.Name = name; c.HeaderText = head; c.MinimumWidth = min; if (fill > 0) c.FillWeight = fill;
            c.AutoSizeMode = fill > 0 ? DataGridViewAutoSizeColumnMode.Fill : DataGridViewAutoSizeColumnMode.AllCells; c.ToolTipText = tip; c.SortMode = DataGridViewColumnSortMode.NotSortable;
            _grid.Columns.Add(c);
        }
        Col(new DataGridViewCheckBoxColumn(), "show", "顯示", 0, 40, "不需要的技能可以取消顯示");
        Col(new DataGridViewTextBoxColumn { MaxInputLength = 20 }, "name", "名稱", 100, 130, "卡片上的名稱");
        Col(new DataGridViewComboBoxColumn { FlatStyle = FlatStyle.Flat, DataSource = new[] { "倒數", "計次" } }, "type", "類型", 0, 76, "倒數：計時；計次：點一下加 1");
        Col(new DataGridViewTextBoxColumn { MaxInputLength = 4 }, "value", "秒數／次數", 0, 60, "倒數的秒數，或計次的目標次數");
        Col(new DataGridViewButtonColumn { FlatStyle = FlatStyle.Flat }, "key", "快捷鍵", 0, 90, "點一下再按要用的按鍵；倒數中再按會重新倒數");
        Col(new DataGridViewCheckBoxColumn(), "loop", "自動重來", 0, 40, "倒數結束後自動再倒數一次，適合固定時間會放的技能");
        Col(new DataGridViewCheckBoxColumn(), "voice", "語音", 0, 40, "這個技能要不要念");
        Col(new DataGridViewTextBoxColumn { MaxInputLength = 40 }, "text", "念的內容", 120, 150, "空白就念「技能名稱＋快好了」");
        Col(new DataGridViewTextBoxColumn { MaxInputLength = 4 }, "lead", "提前幾秒念", 0, 90, "結束前幾秒先念；空白就用「語音」分頁的設定，0 = 結束時才念");

        _grid.CellContentClick += (_, e) => { if (e.RowIndex >= 0 && _grid.Columns[e.ColumnIndex].Name == "key") SetKey(e.RowIndex); };
        // 勾選與下拉選單：點了馬上生效
        _grid.CurrentCellDirtyStateChanged += (_, _) => { if (_grid.CurrentCell is DataGridViewCheckBoxCell or DataGridViewComboBoxCell && _grid.IsCurrentCellDirty) _grid.CommitEdit(DataGridViewDataErrorContexts.Commit); };
        _grid.CellValueChanged += (_, e) => { if (!_loading && e.RowIndex >= 0) SaveCell(e.RowIndex, _grid.Columns[e.ColumnIndex].Name); };
        // 「提前幾秒念」留空時，用灰字顯示共用的秒數
        _grid.CellPainting += (_, e) =>
        {
            if (e.RowIndex < 0 || e.ColumnIndex != _grid.Columns["lead"]!.Index || (e.Value as string ?? "") != "") return;
            e.Paint(e.ClipBounds, e.PaintParts);
            TextRenderer.DrawText(e.Graphics!, $"{Cfg.VoiceLead}（共用）", _grid.Font, e.CellBounds, Color.FromArgb(130, 136, 150), TextFormatFlags.VerticalCenter | TextFormatFlags.Left);
            e.Handled = true;
        };
        _grid.DataError += (_, e) => e.ThrowException = false;

        page.Controls.Add(_grid); page.Controls.Add(keys); page.Controls.Add(top); page.Controls.Add(bottom);
    }

    private void LoadBosses(string? select)
    {
        _loading = true;
        _boss.Items.Clear(); _boss.Items.Add(PlayerLabel);
        foreach (var b in Cfg.Bosses) _boss.Items.Add(b.Name);
        _boss.SelectedIndex = Math.Max(0, Cfg.Bosses.FindIndex(b => b.Name == select) + 1);
        _loading = false;
        LoadSkills();
    }

    private void ShowKeyOptions()
    {
        _showPlayer.Checked = Cfg.ShowPlayer;
        _hot.Checked = Cfg.HotkeysOn; _gameOnly.Checked = Cfg.HotkeysGameOnly; _gameOnly.Enabled = Cfg.HotkeysOn;
        _gameOnly.Text = "只在遊戲裡觸發" + (Cfg.Game.Exe == "" ? "（還沒選遊戲，請到「調整遊戲視窗」選擇）" : $"（{Cfg.Game.Exe}）");
    }

    private void LoadSkills(int row = -1)
    {
        _loading = true;
        ShowKeyOptions();
        _grid.Rows.Clear();
        foreach (var s in Skills)
            _grid.Rows.Add(!s.Hidden, s.Name, s.IsCounter ? "計次" : "倒數", s.Value.ToString(), s.Key == 0 ? "設定" : KeyNames.Of(s.Key), s.Loop, s.Voice, s.VoiceText, s.VoiceLead?.ToString() ?? "");
        if (row >= 0 && row < _grid.RowCount) _grid.CurrentCell = _grid.Rows[row].Cells["name"];
        _loading = false;
        _hint.Text = "";
    }

    private void SaveCell(int row, string col)
    {
        if (row >= Skills.Count) return;
        var s = Skills[row];
        var cell = _grid.Rows[row].Cells[col];
        string text = (cell.Value?.ToString() ?? "").Trim();
        bool on = cell.Value is true;
        _hint.Text = "";
        switch (col)
        {
            case "show": s.Hidden = !on; break;
            case "name": s.Name = text; break;
            case "type": s.Type = text == "計次" ? "counter" : "timer"; break;
            case "value":
                if (int.TryParse(text, out int v) && v is >= 1 and <= 3600) s.Value = v;
                else _hint.Text = "秒數／次數請填 1～3600 的整數。";
                Put(cell, s.Value.ToString()); break;
            case "loop": s.Loop = on; break;
            case "voice": s.Voice = on; break;
            case "text": s.VoiceText = text; break;
            case "lead":
                if (text == "") s.VoiceLead = null;
                else if (int.TryParse(text, out int l) && l is >= 0 and <= 3600) s.VoiceLead = l;
                else _hint.Text = "提前幾秒念請填整數，或留空。";
                Put(cell, s.VoiceLead?.ToString() ?? ""); break;
        }
        _app.ConfigChanged(this);
    }

    private void Put(DataGridViewCell c, string v) { _loading = true; c.Value = v; _loading = false; }

    private void SetKey(int row)
    {
        var s = Skills[row];
        using var f = new KeyCaptureForm(s.Name);
        if (f.ShowDialog(this) != DialogResult.OK) return;
        var names = Cfg.ReleaseKey(f.Key);
        var cleared = Cfg.AssignKey(s, f.Key);
        LoadSkills(row);
        names.InsertRange(0, cleared.Select(c => c.Name).Distinct());
        _keyTexts?.Invoke();
        if (names.Count > 0) _hint.Text = $"「{KeyNames.Of(f.Key)}」原本是「{string.Join("、", names)}」在用，已經改給「{s.Name}」。";
        _app.ConfigChanged(this);
    }

    private void AddSkill() { Skills.Add(new Skill { Name = "新技能", Value = 60 }); _app.ConfigChanged(this); LoadSkills(Skills.Count - 1); }

    private void DeleteSkill()
    {
        if (_grid.CurrentCell is not { } c || c.RowIndex >= Skills.Count) return;
        var s = Skills[c.RowIndex];
        if (!Ask($"確定要刪除「{s.Name}」嗎？\n只是暫時不用的話，取消勾選「顯示」就好。")) return;
        Skills.Remove(s); _app.ConfigChanged(this); LoadSkills(Math.Min(c.RowIndex, Skills.Count - 1));
    }

    private void MoveSkill(int by)
    {
        if (_grid.CurrentCell is not { } c) return;
        int from = c.RowIndex, to = from + by;
        if (to < 0 || to >= Skills.Count) return;
        (Skills[from], Skills[to]) = (Skills[to], Skills[from]);
        _app.ConfigChanged(this); LoadSkills(to);
    }

    private void AddBoss()
    {
        if (AskBossName("新增王", "", null) is not { } name) return;
        Cfg.Bosses.Add(new Boss { Name = name }); Cfg.CurrentBoss = name;
        _app.ConfigChanged(this); LoadBosses(name);
    }

    private void RenameBoss()
    {
        if (_boss.SelectedIndex <= 0) { _hint.Text = "通用技能不能改名。"; return; }
        var b = Cfg.Bosses[_boss.SelectedIndex - 1];
        if (AskBossName("改名", b.Name, b) is not { } name) return;
        if (Cfg.CurrentBoss == b.Name) Cfg.CurrentBoss = name;
        b.Name = name; _app.ConfigChanged(this); LoadBosses(name);
    }

    private void DeleteBoss()
    {
        if (_boss.SelectedIndex <= 0) { _hint.Text = "通用技能不能刪除；不想看到可以取消勾選「顯示通用技能」。"; return; }
        var b = Cfg.Bosses[_boss.SelectedIndex - 1];
        if (!Ask($"確定要刪除「{b.Name}」和它的 {b.Skills.Count} 個技能嗎？")) return;
        Cfg.Bosses.Remove(b); Cfg.Normalize(); _app.ConfigChanged(this); LoadBosses(Cfg.CurrentBoss);
    }

    private string? AskBossName(string title, string value, Boss? self)
    {
        while (true)
        {
            using var f = new TextForm(title, "王的名稱", value);
            if (f.ShowDialog(this) != DialogResult.OK) return null;
            value = f.Value;
            if (value == "") return null;
            if (Cfg.Bosses.All(b => b == self || b.Name != value)) return value;
            MessageBox.Show(this, $"「{value}」已經有了。", title);
        }
    }

    // ===== 語音 =====
    private void VoiceTab()
    {
        var t = Table(Page(Tabs[1]));
        var on = Theme.Check("開啟語音提醒"); on.Checked = Cfg.VoiceOn;
        on.CheckedChanged += (_, _) => { Cfg.VoiceOn = on.Checked; _app.ConfigChanged(this); };
        Wide(t, on);

        var voice = Theme.Combo(); voice.Width = 380; voice.Items.Add("讀取中…"); voice.SelectedIndex = 0; voice.Enabled = false;
        Row(t, "聲音", voice);
        _ = LoadVoices(voice);

        var lead = Theme.Number(0, 60); lead.Value = Cfg.VoiceLead;
        lead.ValueChanged += (_, _) => { Cfg.VoiceLead = (int)lead.Value; _grid.Invalidate(); _app.SaveSoon(); };
        var lf = Theme.Flow(); lf.Controls.AddRange([lead, Theme.Label("秒（0 = 結束時才念）；個別技能可以另外設定")]);
        Row(t, "提前幾秒念", lf);
        Row(t, "語速", Slider(-5, 10, Cfg.VoiceRate, v => { Cfg.VoiceRate = v; _app.SaveSoon(); }, v => v.ToString("+0;-0;0")));
        Wide(t, Theme.Button("試聽", () => _app.Voice.Say("反盾快好了", (voice.SelectedItem as Voice.VoiceInfo)?.Id ?? "", Cfg.VoiceRate, true)));
    }

    private async Task LoadVoices(ComboBox box) => FillVoices(box, await _app.Voice.Voices);

    private void FillVoices(ComboBox box, List<Voice.VoiceInfo> list)
    {
        if (box.IsDisposed) return;
        box.Items.Clear();
        // 語音排前面，後面固定接提示音；電腦沒有語音時就只有提示音
        list = [.. list, .. Voice.Beeps];
        box.Items.AddRange([.. list]);
        box.SelectedItem = list.FirstOrDefault(v => v.Id == Cfg.VoiceId) ?? list[0];
        box.Enabled = true;
        box.SelectedIndexChanged += (_, _) => { if (box.SelectedItem is Voice.VoiceInfo v) { Cfg.VoiceId = v.Id; _app.SaveSoon(); } };
    }

    // ===== 外觀 =====
    private void LookTab()
    {
        var t = Table(Page(Tabs[2]));
        Row(t, "卡片大小", Slider(5, 25, (int)Math.Round(Cfg.Zoom * 10), v => { Cfg.Zoom = v / 10.0; _app.ConfigChanged(this); }, v => v * 10 + "%"));
        Row(t, "背景深淺", Slider(0, 100, Cfg.BgAlpha, v => { Cfg.BgAlpha = v; _app.ConfigChanged(this); }, v => v == 0 ? "全透明" : v + "%"));
        Row(t, "卡片深淺", Slider(30, 100, Cfg.CardAlpha, v => { Cfg.CardAlpha = v; _app.ConfigChanged(this); }, v => v + "%"));
    }

    // ===== 血條刻度 =====
    private void RulerTab()
    {
        var t = Table(Page(Tabs[3]));
        Row(t, "刻度高度", Slider(20, 120, Cfg.Ruler.Height, v => { Cfg.Ruler.Height = v; _app.ConfigChanged(this); }, v => v.ToString()));
        Row(t, "底色深淺", Slider(1, 100, Cfg.Ruler.BaseAlpha, v => { Cfg.Ruler.BaseAlpha = v; _app.ConfigChanged(this); }, v => v + "%"));
        Row(t, "刻度顏色", ColorButton(() => Cfg.Ruler.LineColor, c => Cfg.Ruler.LineColor = c, "整把尺的線和數字"));
        Row(t, "標記顏色", ColorButton(() => Cfg.Ruler.Color, c => Cfg.Ruler.Color = c, "在刻度上點一下，那一格會變成這個顏色"));
        var f = Theme.Flow(); f.Margin = new Padding(0, 12, 0, 0);
        _clearMarks = Theme.Button(_app.ClearMarksText, () => { _app.RulerMarks.Clear(); _app.ConfigChanged(this); });
        f.Controls.AddRange([Theme.Button("開啟／關閉刻度", _app.ToggleRuler, true), _clearMarks]);
        Wide(t, f);
        Wide(t, Theme.Label("拖曳刻度可以移動，拖左右兩端可以改長度，按右鍵可以關閉。"));
        Wide(t, Theme.Label("每隻王的標記分開記：有開打王計時就用目前這隻王的，沒開就用預設那組。"));
    }

    /// <summary>換王或開關計時後，更新「清除標記」會清掉哪一組</summary>
    public void ShowMarkTarget() { if (_clearMarks is { IsDisposed: false } b) b.Text = _app.ClearMarksText; }

    /// <summary>按鈕本身就是目前的顏色</summary>
    private FlowLayoutPanel ColorButton(Func<string> get, Action<string> set, string note)
    {
        Button b = null!;
        void Show() { b.BackColor = Theme.Html(get(), Color.White); b.ForeColor = b.BackColor.GetBrightness() > 0.5 ? Color.Black : Color.White; }
        b = Theme.Button("更換", () =>
        {
            using var d = new ColorDialog { FullOpen = true, Color = Theme.Html(get(), Color.White) };
            if (d.ShowDialog(this) != DialogResult.OK) return;
            set($"#{d.Color.R:X2}{d.Color.G:X2}{d.Color.B:X2}"); Show(); _app.ConfigChanged(this);
        });
        Show();
        var f = Theme.Flow(); f.Controls.AddRange([b, Theme.Label(note)]);
        return f;
    }

    // ===== 其他快捷鍵 =====
    private void KeyTab()
    {
        var t = Table(Page(Tabs[4]));
        var hint = Theme.Label(""); hint.ForeColor = Theme.Accent; hint.UseMnemonic = false;
        _keyTexts = null;
        Wide(t, Theme.Label("在遊戲裡按一下就好，不用切視窗。技能的快捷鍵在「打王技能」分頁設定。"));
        foreach (var a in AppConfig.Actions)
        {
            Button key = null!;
            void Show() { if (!key.IsDisposed) key.Text = Cfg.KeyOf(a.Id) == 0 ? "設定" : KeyNames.Of(Cfg.KeyOf(a.Id)).Replace("&", "&&"); }
            key = Theme.Button("設定", () =>
            {
                using var f = new KeyCaptureForm(a.Name);
                if (f.ShowDialog(this) != DialogResult.OK) return;
                var names = Cfg.AssignAction(a.Id, f.Key);
                _keyTexts?.Invoke();
                hint.Text = names.Count > 0 ? $"「{KeyNames.Of(f.Key)}」原本是「{string.Join("、", names)}」在用，已經改給「{a.Name}」。"
                    : f.Key != 0 && !Cfg.HotkeysOn ? "「打王技能」分頁的「使用快捷鍵」目前是關的，要打開才有作用。" : "";
                _app.ConfigChanged(this); LoadSkills();
            });
            Show(); _keyTexts += Show;
            var kf = Theme.Flow(); kf.Controls.AddRange([key, Theme.Label(a.Note)]);
            Row(t, a.Name, kf);
        }
        var sf = Theme.Flow(); sf.Controls.AddRange([Theme.Button("成功", () => _app.Voice.Shot(true)), Theme.Button("沒讀到", () => _app.Voice.Shot(false)), Theme.Label("用快捷鍵截圖後，聽聲音就知道要不要再按一次")]);
        Row(t, "試聽截圖提示音", sf);
        Wide(t, hint);
        Wide(t, Theme.Label("截圖第一次使用前，先在網頁按一次「截遊戲畫面」框選範圍；位置移動過就按「重新框選」。"));
    }

    // ===== 備份 =====
    private void BackupTab()
    {
        var t = Table(Page(Tabs[5]));
        Wide(t, Theme.Label("匯出成檔案，傳給隊員匯入，就不用每個人重新設定。\n視窗位置和遊戲視窗的設定不會被別人的檔案改掉。"));
        var f = Theme.Flow();
        f.Controls.AddRange([Theme.Button("匯出設定", Export), Theme.Button("匯入設定", Import), Theme.Button("恢復預設", ResetDefault)]);
        Wide(t, f);
    }

    private void Export()
    {
        using var d = new SaveFileDialog { Filter = "設定檔 (*.json)|*.json", FileName = "楓星工具箱設定.json" };
        if (d.ShowDialog(this) != DialogResult.OK) return;
        try { File.WriteAllText(d.FileName, Cfg.ToJson()); MessageBox.Show(this, "已匯出。", Text); }
        catch (Exception ex) { MessageBox.Show(this, "匯出失敗：" + ex.Message, Text); }
    }

    private void Import()
    {
        using var d = new OpenFileDialog { Filter = "設定檔 (*.json)|*.json" };
        if (d.ShowDialog(this) != DialogResult.OK) return;
        try
        {
            var other = AppConfig.Parse(File.ReadAllText(d.FileName));
            if (other.Bosses.Count == 0) throw new InvalidDataException("檔案裡沒有王的資料");
            if (!Ask($"會用檔案裡的 {other.Bosses.Count} 隻王取代目前的技能設定，確定嗎？")) return;
            Cfg.ImportFrom(other); _app.ConfigChanged(this); BuildOthers(); LoadBosses(Cfg.CurrentBoss);
        }
        catch (Exception ex) { MessageBox.Show(this, "這個檔案不能匯入：" + ex.Message, Text); }
    }

    private void ResetDefault()
    {
        if (!Ask("所有技能、秒數、快捷鍵和外觀都會變回一開始的樣子，確定嗎？\n想保留的話，請先匯出。")) return;
        Cfg.Keys.Clear(); Cfg.ImportFrom(AppConfig.CreateDefault()); _app.ConfigChanged(this); BuildOthers(); LoadBosses(Cfg.CurrentBoss);
    }

    // ===== 共用 =====
    private bool Ask(string msg) => MessageBox.Show(this, msg, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;

    private static TableLayoutPanel Table(Panel p)
    {
        var t = new TableLayoutPanel { Dock = DockStyle.Top, ColumnCount = 2, AutoSize = true }; // 填滿的話最後一列會被拉高
        p.AutoScroll = true;
        t.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize)); t.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        p.Controls.Add(t);
        return t;
    }
    private static void Row(TableLayoutPanel t, string label, Control c) { t.Controls.Add(Theme.Label(label)); t.Controls.Add(c); }
    private static void Wide(TableLayoutPanel t, Control c) { t.Controls.Add(c); t.SetColumnSpan(c, 2); }

    private static Control Slider(int min, int max, int value, Action<int> set, Func<int, string> show)
    {
        var bar = new TrackBar { Minimum = min, Maximum = max, Value = Math.Clamp(value, min, max), Width = 320, TickStyle = TickStyle.None, AutoSize = false, Height = 30 };
        var text = Theme.Label(show(bar.Value));
        bar.ValueChanged += (_, _) => { text.Text = show(bar.Value); set(bar.Value); };
        var f = Theme.Flow(); f.Controls.AddRange([bar, text]);
        return f;
    }

    /// <summary>其他地方改了設定（例如在計時視窗換順序）時重新整理</summary>
    public void Reload()
    {
        // 正在表格裡打字時不重做表格，但上面的勾選框還是要跟著變
        _loading = true; ShowKeyOptions(); _loading = false;
        _keyTexts?.Invoke();
        if (_grid.IsCurrentCellInEditMode && ContainsFocus) return;
        LoadBosses(_boss.SelectedIndex <= 0 ? null : _boss.SelectedItem as string);
        BuildOthers();
    }

    protected override void OnFormClosing(FormClosingEventArgs e) { _grid.EndEdit(); base.OnFormClosing(e); }
}

/// <summary>「請按下要用的按鍵」</summary>
internal sealed class KeyCaptureForm : Form
{
    public int Key { get; private set; }

    public KeyCaptureForm(string name)
    {
        Theme.Apply(this, "設定快捷鍵", new Size(380, 150));
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; StartPosition = FormStartPosition.CenterParent; KeyPreview = true;
        Controls.Add(new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Text = $"請按下「{name}」要用的按鍵\n\nBackspace：清除　Esc：取消" });
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys data)
    {
        var k = data & Keys.KeyCode;
        if (k == Keys.Escape) { DialogResult = DialogResult.Cancel; return true; }
        Key = k == Keys.Back ? 0 : (int)k;
        DialogResult = DialogResult.OK;
        return true;
    }
}

/// <summary>輸入一行文字</summary>
internal sealed class TextForm : Form
{
    private readonly TextBox _box = new() { Dock = DockStyle.Top, MaxLength = 20, BackColor = Theme.Panel, ForeColor = Theme.Fore, BorderStyle = BorderStyle.FixedSingle };
    public string Value => _box.Text.Trim();

    public TextForm(string title, string label, string value)
    {
        Theme.Apply(this, title, new Size(340, 130));
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; StartPosition = FormStartPosition.CenterParent; Padding = new Padding(12);
        _box.Text = value;
        var ok = Theme.Button("確定", () => DialogResult = DialogResult.OK, true);
        var cancel = Theme.Button("取消", () => DialogResult = DialogResult.Cancel);
        var f = Theme.Flow(); f.Dock = DockStyle.Bottom; f.Controls.AddRange([ok, cancel]);
        Controls.Add(_box); Controls.Add(new Label { Text = label, Dock = DockStyle.Top, Height = 26 }); Controls.Add(f);
        AcceptButton = ok; CancelButton = cancel;
        _box.SelectAll();
    }
}
