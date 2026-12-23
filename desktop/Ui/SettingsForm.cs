using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>設定：技能、語音、外觀、備份。改了馬上生效並自動存檔</summary>
internal sealed class SettingsForm : Form
{
    private const string PlayerLabel = "角色技能（每隻王都顯示）";
    private readonly App _app;
    private readonly TabControl _tabs = new() { Dock = DockStyle.Fill };
    private readonly ComboBox _boss = Theme.Combo();
    private readonly DataGridView _grid = new();
    private readonly Label _hint = new() { AutoSize = true, ForeColor = Theme.Accent, Margin = new Padding(6, 8, 3, 3) };
    private bool _loading;

    private AppConfig Cfg => _app.Config;
    private List<Skill> Skills => _boss.SelectedIndex <= 0 ? Cfg.Player : Cfg.Bosses[_boss.SelectedIndex - 1].Skills;

    public SettingsForm(App app)
    {
        _app = app;
        Theme.Apply(this, "打王計時設定", new Size(900, 520));
        MinimumSize = new Size(640, 400);
        Controls.Add(_tabs);
        BuildAll();
    }

    private void BuildAll()
    {
        int tab = Math.Max(0, _tabs.SelectedIndex);
        foreach (TabPage p in _tabs.TabPages.Cast<TabPage>().ToList()) { if (p.Text != "技能") p.Dispose(); }
        if (_tabs.TabPages.Count == 0) SkillTab();
        LoadBosses(Cfg.Current?.Name);
        VoiceTab(); LookTab(); BackupTab();
        _tabs.SelectedIndex = tab;
    }

    private TabPage Page(string title)
    {
        var p = new TabPage(title) { BackColor = Theme.Back, ForeColor = Theme.Fore, Padding = new Padding(10) };
        _tabs.TabPages.Add(p);
        return p;
    }

    // ===== 技能 =====
    private void SkillTab()
    {
        var page = Page("技能");
        _boss.Width = 230;
        _boss.SelectedIndexChanged += (_, _) => { if (!_loading) LoadSkills(); };
        var top = Theme.Flow(); top.Dock = DockStyle.Top;
        top.Controls.AddRange([_boss, Theme.Button("新增王", AddBoss), Theme.Button("改名", RenameBoss), Theme.Button("刪除王", DeleteBoss)]);
        var bottom = Theme.Flow(); bottom.Dock = DockStyle.Bottom;
        bottom.Controls.AddRange([Theme.Button("＋ 新增技能", AddSkill, true), Theme.Button("刪除技能", DeleteSkill), Theme.Button("↑ 上移", () => MoveSkill(-1)), Theme.Button("↓ 下移", () => MoveSkill(1)), _hint]);

        _grid.Dock = DockStyle.Fill; _grid.BackgroundColor = Theme.Back; _grid.BorderStyle = BorderStyle.None; _grid.GridColor = Theme.Border;
        _grid.AllowUserToAddRows = _grid.AllowUserToDeleteRows = _grid.AllowUserToResizeRows = _grid.RowHeadersVisible = _grid.EnableHeadersVisualStyles = _grid.MultiSelect = false;
        _grid.SelectionMode = DataGridViewSelectionMode.CellSelect; _grid.EditMode = DataGridViewEditMode.EditOnEnter;
        _grid.AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells; _grid.ColumnHeadersHeightSizeMode = DataGridViewColumnHeadersHeightSizeMode.AutoSize;
        _grid.DefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Panel, ForeColor = Theme.Fore, SelectionBackColor = Color.FromArgb(70, 80, 104), SelectionForeColor = Color.White, Padding = new Padding(2, 4, 2, 4) };
        _grid.ColumnHeadersDefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Back, ForeColor = Theme.Accent, SelectionBackColor = Theme.Back, WrapMode = DataGridViewTriState.True };

        void Col(DataGridViewColumn c, string name, string head, float weight, string tip)
        {
            c.Name = name; c.HeaderText = head; c.FillWeight = weight; c.AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill; c.ToolTipText = tip; c.SortMode = DataGridViewColumnSortMode.NotSortable;
            _grid.Columns.Add(c);
        }
        Col(new DataGridViewCheckBoxColumn(), "show", "顯示", 40, "不需要的技能可以取消顯示");
        Col(new DataGridViewTextBoxColumn { MaxInputLength = 20 }, "name", "名稱", 120, "卡片上的名稱");
        Col(new DataGridViewComboBoxColumn { FlatStyle = FlatStyle.Flat, DataSource = new[] { "倒數", "計次" } }, "type", "類型", 66, "倒數：計時；計次：點一下加 1");
        Col(new DataGridViewTextBoxColumn { MaxInputLength = 4 }, "value", "秒數／次數", 62, "倒數的秒數，或計次的目標次數");
        Col(new DataGridViewButtonColumn { FlatStyle = FlatStyle.Flat }, "key", "快捷鍵", 86, "點一下再按要用的按鍵");
        Col(new DataGridViewCheckBoxColumn(), "restart", "再按重來", 56, "倒數中再按快捷鍵就重新倒數");
        Col(new DataGridViewCheckBoxColumn(), "loop", "巡迴", 40, "結束後自動重新開始");
        Col(new DataGridViewCheckBoxColumn(), "voice", "語音", 40, "這個技能要不要念");
        Col(new DataGridViewTextBoxColumn { MaxInputLength = 40 }, "text", "念的內容", 120, "空白就念「技能名稱＋快好了」");
        Col(new DataGridViewTextBoxColumn { MaxInputLength = 4 }, "lead", "提前秒數", 56, "空白就用語音分頁的設定");

        _grid.CellContentClick += (_, e) => { if (e.RowIndex >= 0 && _grid.Columns[e.ColumnIndex].Name == "key") SetKey(e.RowIndex); };
        // 勾選與下拉選單：點了馬上生效
        _grid.CurrentCellDirtyStateChanged += (_, _) => { if (_grid.CurrentCell is DataGridViewCheckBoxCell or DataGridViewComboBoxCell && _grid.IsCurrentCellDirty) _grid.CommitEdit(DataGridViewDataErrorContexts.Commit); };
        _grid.CellValueChanged += (_, e) => { if (!_loading && e.RowIndex >= 0) SaveCell(e.RowIndex, _grid.Columns[e.ColumnIndex].Name); };
        _grid.DataError += (_, e) => e.ThrowException = false;

        page.Controls.Add(_grid); page.Controls.Add(top); page.Controls.Add(bottom);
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

    private void LoadSkills(int row = -1)
    {
        _loading = true;
        _grid.Rows.Clear();
        foreach (var s in Skills)
            _grid.Rows.Add(!s.Hidden, s.Name, s.IsCounter ? "計次" : "倒數", s.Value.ToString(), s.Key == 0 ? "設定" : KeyNames.Of(s.Key), s.KeyRestart, s.Loop, s.Voice, s.VoiceText, s.VoiceLead?.ToString() ?? "");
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
            case "restart": s.KeyRestart = on; break;
            case "loop": s.Loop = on; break;
            case "voice": s.Voice = on; break;
            case "text": s.VoiceText = text; break;
            case "lead":
                if (text == "") s.VoiceLead = null;
                else if (int.TryParse(text, out int l) && l is >= 0 and <= 3600) s.VoiceLead = l;
                else _hint.Text = "提前秒數請填整數，或留空。";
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
        var cleared = Cfg.AssignKey(s, f.Key);
        LoadSkills(row);
        if (cleared.Count > 0) _hint.Text = $"「{KeyNames.Of(f.Key)}」原本是「{string.Join("、", cleared.Select(c => c.Name).Distinct())}」在用，已經改給「{s.Name}」。";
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
        if (_boss.SelectedIndex <= 0) { _hint.Text = "角色技能不能改名。"; return; }
        var b = Cfg.Bosses[_boss.SelectedIndex - 1];
        if (AskBossName("改名", b.Name, b) is not { } name) return;
        if (Cfg.CurrentBoss == b.Name) Cfg.CurrentBoss = name;
        b.Name = name; _app.ConfigChanged(this); LoadBosses(name);
    }

    private void DeleteBoss()
    {
        if (_boss.SelectedIndex <= 0) { _hint.Text = "角色技能不能刪除；不想看到可以取消勾選「顯示」。"; return; }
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
        var t = Table(Page("語音"));
        var on = Theme.Check("開啟語音提醒"); on.Checked = Cfg.VoiceOn;
        on.CheckedChanged += (_, _) => { Cfg.VoiceOn = on.Checked; _app.ConfigChanged(this); };
        Wide(t, on);

        var voice = Theme.Combo(); voice.Width = 380; voice.Items.Add("讀取中…"); voice.SelectedIndex = 0; voice.Enabled = false;
        Row(t, "聲音", voice);
        _ = LoadVoices(voice);

        var lead = Theme.Number(0, 60); lead.Value = Cfg.VoiceLead;
        lead.ValueChanged += (_, _) => { Cfg.VoiceLead = (int)lead.Value; _app.SaveSoon(); };
        var lf = Theme.Flow(); lf.Controls.AddRange([lead, Theme.Label("秒前提醒（0 = 結束時才念）")]);
        Row(t, "提前", lf);
        Row(t, "語速", Slider(-5, 10, Cfg.VoiceRate, v => { Cfg.VoiceRate = v; _app.SaveSoon(); }, v => v.ToString("+0;-0;0")));
        Wide(t, Theme.Button("試聽", () => _app.Voice.Say("反盾快好了", Cfg.VoiceId, Cfg.VoiceRate, true)));
    }

    private async Task LoadVoices(ComboBox box) => FillVoices(box, await _app.Voice.Voices);

    private void FillVoices(ComboBox box, List<Voice.VoiceInfo> list)
    {
        if (box.IsDisposed) return;
        box.Items.Clear();
        if (list.Count == 0) { box.Items.Add("找不到語音，會改用提示音"); box.SelectedIndex = 0; return; }
        box.Items.AddRange([.. list]);
        box.SelectedItem = list.FirstOrDefault(v => v.Id == Cfg.VoiceId) ?? list[0];
        box.Enabled = true;
        box.SelectedIndexChanged += (_, _) => { if (box.SelectedItem is Voice.VoiceInfo v) { Cfg.VoiceId = v.Id; _app.SaveSoon(); } };
    }

    // ===== 外觀 =====
    private void LookTab()
    {
        var t = Table(Page("外觀"));
        Row(t, "卡片大小", Slider(5, 25, (int)Math.Round(Cfg.Zoom * 10), v => { Cfg.Zoom = v / 10.0; _app.ConfigChanged(this); }, v => v * 10 + "%"));
        Row(t, "背景", Slider(0, 100, Cfg.BgAlpha, v => { Cfg.BgAlpha = v; _app.ConfigChanged(this); }, v => v == 0 ? "全透明" : v + "%"));
        Row(t, "卡片", Slider(30, 100, Cfg.CardAlpha, v => { Cfg.CardAlpha = v; _app.ConfigChanged(this); }, v => v + "%"));
        var hot = Theme.Check("使用快捷鍵（關掉就只能用滑鼠點）"); hot.Checked = Cfg.HotkeysOn;
        hot.CheckedChanged += (_, _) => { Cfg.HotkeysOn = hot.Checked; _app.ConfigChanged(this); };
        Wide(t, hot);
        Wide(t, new Label { Text = "血條刻度", AutoSize = true, ForeColor = Theme.Accent, Margin = new Padding(3, 18, 3, 3) });
        Row(t, "底色", Slider(1, 100, Cfg.Ruler.BaseAlpha, v => { Cfg.Ruler.BaseAlpha = v; _app.ConfigChanged(this); }, v => v + "%"));
        var color = Theme.Button("選擇標記顏色", () =>
        {
            using var d = new ColorDialog { FullOpen = true };
            try { d.Color = ColorTranslator.FromHtml(Cfg.Ruler.Color); } catch { }
            if (d.ShowDialog(this) == DialogResult.OK) { Cfg.Ruler.Color = $"#{d.Color.R:X2}{d.Color.G:X2}{d.Color.B:X2}"; _app.ConfigChanged(this); }
        });
        var rf = Theme.Flow(); rf.Controls.AddRange([color, Theme.Button("清除標記", () => { Cfg.Ruler.Marks.Clear(); _app.ConfigChanged(this); })]);
        Wide(t, rf);
    }

    // ===== 備份 =====
    private void BackupTab()
    {
        var t = Table(Page("備份"));
        Wide(t, Theme.Label("匯出成檔案，傳給隊員匯入，就不用每個人重新設定。\n視窗位置和遊戲視窗的設定不會被別人的檔案改掉。"));
        var f = Theme.Flow();
        f.Controls.AddRange([Theme.Button("匯出設定", Export), Theme.Button("匯入設定", Import), Theme.Button("恢復預設", ResetDefault)]);
        Wide(t, f);
    }

    private void Export()
    {
        using var d = new SaveFileDialog { Filter = "設定檔 (*.json)|*.json", FileName = "打王計時設定.json" };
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
            Cfg.ImportFrom(other); _app.ConfigChanged(this); BuildAll();
        }
        catch (Exception ex) { MessageBox.Show(this, "這個檔案不能匯入：" + ex.Message, Text); }
    }

    private void ResetDefault()
    {
        if (!Ask("所有技能、秒數、快捷鍵和外觀都會變回一開始的樣子，確定嗎？\n想保留的話，請先匯出。")) return;
        Cfg.ImportFrom(AppConfig.CreateDefault()); _app.ConfigChanged(this); BuildAll();
    }

    // ===== 共用 =====
    private bool Ask(string msg) => MessageBox.Show(this, msg, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;

    private static TableLayoutPanel Table(TabPage p)
    {
        var t = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, AutoScroll = true };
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
        if (_grid.IsCurrentCellInEditMode && ContainsFocus) return;
        LoadBosses(_boss.SelectedIndex <= 0 ? null : _boss.SelectedItem as string);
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
