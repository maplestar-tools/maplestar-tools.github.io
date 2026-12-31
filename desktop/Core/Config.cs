using System.Text.Json;

namespace MapleToolbox.Core;

// ===== 使用者設定（存在 %AppData%\MapleToolbox\config.json） =====

/// <summary>一張技能卡。Type：timer = 倒數、counter = 計次</summary>
public class Skill
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Name { get; set; } = "";
    public string Type { get; set; } = "timer";
    public int Value { get; set; } = 60;          // 倒數的秒數，或計次的目標次數
    public int Key { get; set; }                  // 快捷鍵（Windows 虛擬鍵碼，0 = 沒有）
    public bool Loop { get; set; }                // 倒數結束自動重新開始
    public bool Hidden { get; set; }
    public bool Voice { get; set; } = true;
    public string VoiceText { get; set; } = "";   // 空白 = 用技能名稱
    public int? VoiceLead { get; set; }           // 提前幾秒念；null = 用共用設定

    public bool IsCounter => Type == "counter";
}

public class Boss
{
    public string Name { get; set; } = "";
    public List<Skill> Skills { get; set; } = [];
    public List<int> Marks { get; set; } = [];    // 這隻王的血條刻度標記（0～40，每格 2.5%）
}

public class RulerConfig
{
    public int? X { get; set; }
    public int? Y { get; set; }
    public int Width { get; set; } = 620;
    public int Height { get; set; } = 40;         // 高度（縮放 100% 時的像素）
    public int BaseAlpha { get; set; } = 35;      // 底色不透明度 %
    public string LineColor { get; set; } = "#FFFFFF"; // 整把尺的線和數字
    public string Color { get; set; } = "#FFD21F"; // 標記的顏色
    public List<int> Marks { get; set; } = [];    // 已標記的刻度（0～40，每格 2.5%）；沒開打王計時的時候用這組，各王的記在 Boss.Marks
}

public class GameWindowConfig
{
    public string Exe { get; set; } = "";
    public string Title { get; set; } = "";
    public string Ratio { get; set; } = "21:9";
    public string Position { get; set; } = "top"; // top / center / bottom
    public bool PlaceTimer { get; set; } = true;  // 套用後把計時放到遊戲下方
    public bool Applied { get; set; }             // 套用過才能用快捷鍵
    public int Width { get; set; }                // 自己填的畫面大小；0 = 用螢幕放得下的最大
    public int Height { get; set; }
    public double[]? SaleBox { get; set; }        // 販售截圖上次框的範圍（左、上、寬、高，0～1）
    public double SaleAspect { get; set; }        // 框選當時遊戲畫面的寬高比，變了就要重新確認
    public double[]? MeterBox { get; set; }       // 狩獵測量器截圖上次框的範圍，和販售截圖分開記
    public double MeterAspect { get; set; }
    public double[]? MpBox { get; set; }          // MP 數字的位置（技能測速）
    public double MpAspect { get; set; }

    /// <summary>上次框的範圍和當時的寬高比</summary>
    public (double[]? Box, double Aspect) ShotBox(ShotKind kind) => kind switch { ShotKind.Meter => (MeterBox, MeterAspect), ShotKind.Mp => (MpBox, MpAspect), _ => (SaleBox, SaleAspect) };

    public void SetShotBox(ShotKind kind, double[] box, double aspect)
    {
        if (kind == ShotKind.Meter) (MeterBox, MeterAspect) = (box, aspect);
        else if (kind == ShotKind.Mp) (MpBox, MpAspect) = (box, aspect);
        else (SaleBox, SaleAspect) = (box, aspect);
    }
}

public class AppConfig
{
    public int Version { get; set; } = 1;
    public List<Boss> Bosses { get; set; } = [];
    public List<Skill> Player { get; set; } = []; // 通用技能：每隻王都顯示，排在最前面
    public string CurrentBoss { get; set; } = "";
    public bool ShowPlayer { get; set; } = true;   // 顯示通用技能（計時右上角的「通用」和設定裡的勾選框）

    public int? TimerX { get; set; }
    public int? TimerY { get; set; }
    public int TimerWidth { get; set; } = 880;    // 縮放 100% 時的寬度
    public double Zoom { get; set; } = 1.0;
    public int BgAlpha { get; set; } = 45;        // 背景不透明度 %
    public int CardAlpha { get; set; } = 95;      // 卡片不透明度 %

    public bool HotkeysOn { get; set; } = true;
    public bool HotkeysGameOnly { get; set; } = true; // 只有遊戲在最上層時才觸發（要先選過遊戲視窗）
    public Dictionary<string, int> Keys { get; set; } = []; // 其他快捷鍵：功能代號（見 Actions）→ 按鍵，沒開打王計時也能用
    public bool VoiceOn { get; set; }             // 預設關閉，要用的人自己開
    public int VoiceLead { get; set; } = 5;
    public string VoiceId { get; set; } = "";
    public int VoiceRate { get; set; } = 2;       // -10～10

    public RulerConfig Ruler { get; set; } = new();
    public GameWindowConfig Game { get; set; } = new();

    // ----- 預設值 -----
    // 王與技能的初始資料來自 MapleStarTool（MIT 授權，見 THIRD_PARTY.md），秒數請自行核對
    public static AppConfig CreateDefault()
    {
        static Skill T(string name, int sec) => new() { Name = name, Value = sec };
        static Skill C(string name, int count) => new() { Name = name, Type = "counter", Value = count };
        return new AppConfig
        {
            CurrentBoss = "女皇",
            Bosses =
            [
                new() { Name = "普通/混沌炎魔", Skills = [T("魔法無效化", 30), T("物理無效化", 30), T("誘惑", 90)] },
                new() { Name = "凡雷恩", Skills = [C("召喚豬魔", 7), T("反盾", 60), T("鎖潛", 90), T("傳送", 90)] },
                new() { Name = "普通/混沌龍王", Skills = [T("魔法無效化", 40), T("物理無效化", 40)] },
                new() { Name = "阿卡伊農", Skills = [T("尾段全圖殺", 70), T("鎖潛", 90)] },
                new() { Name = "皮卡啾", Skills = [T("反盾", 45)] },
                new() { Name = "女皇", Skills = [T("反盾", 80), T("變豬", 60), T("鎖潛", 90), T("活屍", 60), T("傳送", 90), T("米哈逸反盾", 70)] },
                new() { Name = "希拉", Skills = [T("反盾", 80)] },
            ],
            Player = [T("魔法消除", 80), T("藥水CD", 30)],
        };
    }

    // ----- 目前的王 -----
    public Boss? Current => Bosses.FirstOrDefault(b => b.Name == CurrentBoss) ?? Bosses.FirstOrDefault();

    /// <summary>血條刻度的標記屬於哪隻王：有開打王計時就是目前的王；沒開（或沒有王）是 null，用預設那組</summary>
    public Boss? MarkBoss(bool timerOpen) => timerOpen ? Current : null;

    /// <summary>血條刻度現在要用的標記</summary>
    public List<int> MarksFor(bool timerOpen) => MarkBoss(timerOpen)?.Marks ?? Ruler.Marks;

    /// <summary>畫面上要顯示的卡片：通用技能在前，再接目前這隻王的技能</summary>
    public IEnumerable<Skill> VisibleSkills() =>
        (ShowPlayer ? Player : []).Concat(Current?.Skills ?? []).Where(s => !s.Hidden);

    /// <summary>設定快捷鍵；同時會出現在畫面上的技能不能重複，重複的舊設定會清掉。回傳被清掉的技能</summary>
    public List<Skill> AssignKey(Skill skill, int key)
    {
        skill.Key = key;
        if (key == 0) return [];
        // 通用技能和每隻王都會同時出現；王的技能只和同一隻王、通用技能衝突
        var scope = Player.Contains(skill)
            ? Player.Concat(Bosses.SelectMany(b => b.Skills))
            : Player.Concat(Bosses.FirstOrDefault(b => b.Skills.Contains(skill))?.Skills ?? []);
        var cleared = scope.Where(s => s != skill && s.Key == key).ToList();
        cleared.ForEach(s => s.Key = 0);
        return cleared;
    }

    /// <summary>技能以外可以設快捷鍵的功能：代號、名稱、說明</summary>
    public static readonly (string Id, string Name, string Note)[] Actions =
    [
        ("tool", "工具箱快捷鍵", "看停在哪一頁：團隊分紅截販售、經驗計算截測量器、裝備計算測速"),
        ("timer", "開關打王計時", "關掉時，正在跑的倒數會清掉"),
        ("ruler", "開關血條刻度", ""),
        ("window", "套用遊戲視窗", "用上次的比例、大小和位置；要先在「調整遊戲視窗」套用過一次"),
        ("restore", "還原遊戲視窗", "變回套用前的樣子"),
        ("reset", "全部重置倒數", "和打王計時右上角的「重置」一樣"),
    ];

    public int KeyOf(string action) => Keys.GetValueOrDefault(action);

    /// <summary>這個鍵被哪個功能用掉了就清掉，回傳功能名稱</summary>
    public List<string> ReleaseKey(int key)
    {
        var used = Actions.Where(a => key != 0 && KeyOf(a.Id) == key).ToList();
        used.ForEach(a => Keys.Remove(a.Id));
        return used.Select(a => a.Name).ToList();
    }

    /// <summary>設定功能的快捷鍵；不管現在是哪隻王都能按，所以和所有技能、其他功能都不能重複。回傳原本在用這個鍵的名稱</summary>
    public List<string> AssignAction(string action, int key)
    {
        Keys.Remove(action);
        if (key == 0) return [];
        var skills = Player.Concat(Bosses.SelectMany(b => b.Skills)).Where(s => s.Key == key).ToList();
        skills.ForEach(s => s.Key = 0);
        List<string> names = [.. skills.Select(s => s.Name).Distinct(), .. ReleaseKey(key)];
        Keys[action] = key;
        return names;
    }

    /// <summary>快捷鍵現在能不能用。沒選過遊戲，或查不到最上層是哪個程式時，不擋</summary>
    public bool HotkeyAllowed(string foregroundExe) =>
        !HotkeysGameOnly || Game.Exe == "" || foregroundExe == "" || string.Equals(foregroundExe, Game.Exe, StringComparison.OrdinalIgnoreCase);

    // ----- 讀寫 -----
    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        PropertyNameCaseInsensitive = true,
    };

    public string ToJson() => JsonSerializer.Serialize(this, Json);

    /// <summary>讀取設定內容；格式不對會丟出例外</summary>
    public static AppConfig Parse(string json)
    {
        var cfg = JsonSerializer.Deserialize<AppConfig>(json, Json) ?? throw new JsonException("空的設定檔");
        cfg.Normalize();
        return cfg;
    }

    /// <summary>檔案可能被手動改過或來自別人，把缺少或超出範圍的值整理好</summary>
    public void Normalize()
    {
        Bosses = (Bosses ?? []).Where(b => b != null && !string.IsNullOrWhiteSpace(b.Name)).GroupBy(b => b.Name.Trim()).Select(g => g.First()).ToList();
        Player ??= [];
        Ruler ??= new();
        Game ??= new();
        var ids = new HashSet<string>();
        foreach (var b in Bosses) { b.Name = b.Name.Trim(); b.Skills = Clean(b.Skills, ids); b.Marks = CleanMarks(b.Marks); }
        Player = Clean(Player, ids);
        if (Bosses.All(b => b.Name != CurrentBoss)) CurrentBoss = Bosses.FirstOrDefault()?.Name ?? "";
        Zoom = double.IsFinite(Zoom) ? Math.Clamp(Zoom, 0.5, 2.5) : 1;
        TimerWidth = Math.Clamp(TimerWidth, 120, 6000);
        BgAlpha = Math.Clamp(BgAlpha, 0, 100);
        CardAlpha = Math.Clamp(CardAlpha, 30, 100);
        VoiceLead = Math.Clamp(VoiceLead, 0, 60);
        VoiceRate = Math.Clamp(VoiceRate, -10, 10);
        VoiceId ??= "";
        Ruler.Width = Math.Clamp(Ruler.Width, 200, 6000);
        Ruler.Height = Math.Clamp(Ruler.Height, 20, 120);
        Ruler.BaseAlpha = Math.Clamp(Ruler.BaseAlpha, 1, 100);
        Ruler.Marks = CleanMarks(Ruler.Marks);
        Ruler.Color ??= "#FFD21F"; Ruler.LineColor ??= "#FFFFFF";
        Game.Exe ??= ""; Game.Title ??= ""; Game.Ratio ??= "21:9"; Game.Position ??= "top";
        if (Game.Width is < 320 or > 10000 || Game.Height is < 200 or > 6000) Game.Width = Game.Height = 0;
        if (!Crop.Valid(Game.SaleBox)) Game.SaleBox = null;
        if (!Crop.Valid(Game.MeterBox)) Game.MeterBox = null;
        if (!Crop.Valid(Game.MpBox)) Game.MpBox = null;
        // 和技能或前面的功能重複時（例如匯入別人的設定）清掉
        var used = Player.Concat(Bosses.SelectMany(b => b.Skills)).Select(s => s.Key).ToHashSet();
        var old = Keys ?? []; Keys = [];
        // 1.9 以前截測量器、截販售、測速各有一個鍵，現在共用：沿用第一個有設定的
        if (!old.ContainsKey("tool")) foreach (var id in new[] { "meter", "sale", "speed" }) if (old.TryGetValue(id, out int was) && was is > 0 and <= 255) { old["tool"] = was; break; }
        foreach (var a in Actions) if (old.TryGetValue(a.Id, out int k) && k is > 0 and <= 255 && used.Add(k)) Keys[a.Id] = k;
    }

    private static List<int> CleanMarks(List<int>? marks) => (marks ?? []).Where(m => m is >= 0 and <= 40).Distinct().ToList();

    private static List<Skill> Clean(List<Skill>? list, HashSet<string> ids)
    {
        var result = (list ?? []).Where(s => s != null).ToList();
        foreach (var s in result)
        {
            if (string.IsNullOrEmpty(s.Id) || !ids.Add(s.Id)) { s.Id = Guid.NewGuid().ToString("N"); ids.Add(s.Id); }
            s.Name ??= "";
            s.VoiceText ??= "";
            if (s.Type != "counter") s.Type = "timer";
            s.Value = Math.Clamp(s.Value, 1, 3600);
            if (s.VoiceLead is { } lead) s.VoiceLead = Math.Clamp(lead, 0, 3600);
            if (s.Key is < 0 or > 255) s.Key = 0;
        }
        return result;
    }

    /// <summary>匯入別人的設定：技能、語音、外觀照檔案；視窗位置和遊戲視窗保留自己的（每台電腦螢幕不同）</summary>
    public void ImportFrom(AppConfig other)
    {
        Bosses = other.Bosses; Player = other.Player; CurrentBoss = other.CurrentBoss; ShowPlayer = other.ShowPlayer;
        Zoom = other.Zoom; BgAlpha = other.BgAlpha; CardAlpha = other.CardAlpha;
        HotkeysOn = other.HotkeysOn; HotkeysGameOnly = other.HotkeysGameOnly; VoiceOn = other.VoiceOn; VoiceLead = other.VoiceLead; VoiceRate = other.VoiceRate;
        Ruler.Height = other.Ruler.Height; Ruler.BaseAlpha = other.Ruler.BaseAlpha; Ruler.Color = other.Ruler.Color; Ruler.LineColor = other.Ruler.LineColor; Ruler.Marks = other.Ruler.Marks;
        foreach (var (id, key) in other.Keys) { ReleaseKey(key); Keys[id] = key; } // 檔案裡沒設定的保留自己的
        Normalize();
    }
}
