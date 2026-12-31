// 核心邏輯的測試：dotnet run --project desktop/tests
using MapleToolbox.Core;

int fail = 0, total = 0;
void Eq<T>(string name, T got, T want)
{
    total++;
    if (EqualityComparer<T>.Default.Equals(got, want)) return;
    fail++; Console.WriteLine($"✗ {name}：得到 {got}，應該是 {want}");
}

// ----- 倒數 -----
var c = new TimerCard(new Skill { Name = "反盾", Value = 80 });
Eq("一開始 READY", c.Running, false);
c.Click(100); Eq("點一下開始", c.DisplaySeconds(100), 80);
Eq("過 0.5 秒仍顯示 80", c.DisplaySeconds(100.5), 80);
c.Click(110); Eq("倒數中點一下不重來", c.DisplaySeconds(110), 70);
c.Hotkey(110); Eq("倒數中按快捷鍵會重來", c.DisplaySeconds(110), 80);
c.Restart(100);
c.Restart(110); Eq("點兩下重來", c.DisplaySeconds(110), 80);
Eq("還沒到不念", c.Tick(184.9, 5), null);
Eq("剩 5 秒念", c.Tick(185, 5), "反盾快好了");
Eq("只念一次", c.Tick(186, 5), null);
c.Tick(190, 5); Eq("結束回到 READY", c.Running, false);
c.Reset(); Eq("重置", c.Running, false);

var v = new TimerCard(new Skill { Name = "短", Value = 3 });
v.Click(0); Eq("比提前秒數短：不會一開始就念", v.Tick(0.1, 5), null); Eq("改成結束時念", v.Tick(3, 5), "短好了");
var v2 = new TimerCard(new Skill { Name = "A", Value = 60, VoiceText = "小心", VoiceLead = 10 });
v2.Click(0); Eq("個別提前秒數與內容", v2.Tick(50, 5), "小心");
var v3 = new TimerCard(new Skill { Name = "A", Value = 60, Voice = false });
v3.Click(0); Eq("關閉語音", v3.Tick(60, 5), null);

var l = new TimerCard(new Skill { Name = "巡迴", Value = 30, Loop = true });
l.Click(0); l.Tick(30.02, 0); Eq("巡迴接續不漂移", Math.Round(l.Remaining(30.02), 2), 29.98);
l.Tick(500, 0); Eq("落後太多從現在開始", l.DisplaySeconds(500), 30);
Eq("巡迴下一輪會再念", l.Tick(525, 5), "巡迴快好了");

var n = new TimerCard(new Skill { Name = "豬魔", Type = "counter", Value = 3 });
n.Click(0); n.Click(0); Eq("計次", n.Count, 2); Eq("還沒滿", n.Full, false);
n.Hotkey(0); Eq("滿了", n.Full, true); n.Click(0); Eq("滿了再點從 1 開始", n.Count, 1);

// ----- 排版 -----
var (cards, h) = CardLayout.Arrange(8, 1000);
Eq("寬的一排", cards.Select(b => b.Y).Distinct().Count(), 1);
Eq("左右置中", Math.Abs(cards[0].X - (1000 - cards[7].Right)) < .01, true);
var (c2, h2) = CardLayout.Arrange(8, 440);
Eq("窄的兩排", c2.Select(b => b.Y).Distinct().Count(), 2); Eq("兩排比較高", h2 > h, true);
Eq("不超出範圍", c2.All(b => b.X >= 0 && b.Right <= 440 && b.Bottom <= h2), true);
Eq("最窄一欄", CardLayout.Arrange(3, CardLayout.MinWidth).Cards.All(b => b.X >= 0 && b.Right <= CardLayout.MinWidth), true);
Eq("沒有卡片也有高度", CardLayout.Arrange(0, 300).Height > 100, true);

// ----- 倒數圓環：弧線太短 Windows 畫不出來 -----
var rc = new TimerCard(new Skill { Value = 60 }); rc.Click(0);
Eq("圓環開始是整圈", rc.Sweep(0), 360.0); Eq("圓環一半", rc.Sweep(30), 180.0);
Eq("快歸零時不畫，也不會有太短的弧線", Enumerable.Range(0, 60001).Select(i => rc.Sweep(i / 1000.0)).All(a => a == 0 || a >= TimerCard.MinSweep), true);
Eq("剩一點點不畫", rc.Sweep(59.999), 0.0);

// ----- 遊戲視窗（1920×1080，工作列 48，Windows 11 的隱形邊 7） -----
var work = new Rc(0, 0, 1920, 1032);
var win = new Rc(100, 100, 1396, 859); var vis = new Rc(107, 100, 1389, 852); var client = new Rc(108, 131, 1388, 851);
var (mw, mh) = WindowPlan.MaxClient(win, client, work, 21 / 9.0);
Eq("最寬和螢幕一樣", mw, 1920); Eq("高度照比例", mh, 823);
(mw, mh) = (1918, 822); // 自己填比較小的數字時，用一般視窗的方式放
var p = WindowPlan.Place(win, vis, client, work, mw, mh, "top");
Eq("看得到的左邊貼齊", p.L + 7, 0); Eq("看得到的右邊貼齊", p.R - 7, 1920); Eq("置頂", p.T, 0);
Eq("下方留給計時的高度", work.B - (p.B - 7), 1032 - 854);
Eq("計時一排放得下", 1032 - 854 >= CardLayout.Arrange(8, 1000).Height, true);
Eq("置底貼齊工作列", WindowPlan.Place(win, vis, client, work, mw, mh, "bottom").B - 7, 1032);
var wide = WindowPlan.MaxClient(win, client, new Rc(0, 0, 3440, 1392), 16 / 9.0);
// 和螢幕一樣寬：最大化時外框四邊各超出 8，標題列 23＋8
var big = new Rc(-8, -8, 1928, 1040); var bigC = new Rc(0, 23, 1920, 1032);
Eq("全寬靠上", WindowPlan.PlaceFullWidth(big, bigC, work, 540, "top"), new Rc(-8, -8, 1928, 571));
Eq("全寬靠下貼齊工作列", WindowPlan.PlaceFullWidth(big, bigC, work, 540, "bottom").B - 8, 1032);
Eq("全寬置中", WindowPlan.PlaceFullWidth(big, bigC, work, 540, "center").T, -8 + (1032 - 563) / 2);
Eq("全寬放不下時靠上", WindowPlan.PlaceFullWidth(big, bigC, work, 1080, "bottom").T, -8);
var small = new Rc(-8, -8, 1928, 571); var smallC = new Rc(0, 23, 1920, 563);
Eq("套用過再算位置不會變", WindowPlan.PlaceFullWidth(small, smallC, work, 540, "top"), small);
Eq("還原成一般的最大化", WindowPlan.FullMaximized(small, smallC, work), big);
Eq("套用過再換成靠下", WindowPlan.PlaceFullWidth(small, smallC, work, 540, "bottom").B - 8, 1032);
Eq("計時的大小重複套用不會一直縮", Enumerable.Range(50, 201).All(z => CardLayout.FloorZoom(z / 100.0) == z / 100.0), true); Eq("計時的大小往下取", CardLayout.FloorZoom(0.879), 0.87);
Eq("自訂最多填到螢幕放得下", WindowPlan.MaxFree(win, client, work), (1920, 999)); Eq("自訂最多：最大化時一樣", WindowPlan.MaxFree(big, bigC, work), WindowPlan.MaxFree(win, client, work));
Eq("套用過再算最大不會變", WindowPlan.MaxClient(small, smallC, work, 32 / 9.0), (1920, 540));
Eq("最大化和一般視窗算出來的最大要一樣", WindowPlan.MaxClient(big, bigC, work, 16 / 9.0), WindowPlan.MaxClient(win, client, work, 16 / 9.0));
Eq("帶魚螢幕以高度為準", wide.H, 1359); Eq("寬度跟著縮", wide.W, 2416);

// ----- 設定檔 -----
var cfg = AppConfig.CreateDefault();
var back = AppConfig.Parse(cfg.ToJson());
Eq("存檔再讀回相同", back.ToJson(), cfg.ToJson());
Eq("語音預設關閉", cfg.VoiceOn, false);
Eq("預設顯示 通用2＋女皇6", cfg.VisibleSkills().Count(), 8);
cfg.ShowPlayer = false; Eq("關掉通用只剩王的技能", cfg.VisibleSkills().Count(), 6); Eq("開關會存起來", AppConfig.Parse(cfg.ToJson()).ShowPlayer, false); cfg.ShowPlayer = true;
Eq("計時最窄時按鈕放得下", CardLayout.TimerMin - 4 - (22 * 3 + 38 * 4) - 10 >= 40, true);
var q = cfg.Current!.Skills;
cfg.AssignKey(q[0], 112); Eq("同一隻王重複會清掉舊的", cfg.AssignKey(q[1], 112).Single(), q[0]);
var other = cfg.Bosses[0].Skills[0];
Eq("不同王可以用同一個鍵", cfg.AssignKey(other, 112).Count, 0); Eq("女皇的沒被動到", q[1].Key, 112);
Eq("通用技能會清掉所有王的", cfg.AssignKey(cfg.Player[0], 112).Count, 2);
var bad = AppConfig.Parse("""{"Zoom":99,"BgAlpha":-5,"Bosses":[{"Name":"A","Skills":[{"Id":"x","Value":0},{"Id":"x","Type":"?","Key":999}]},null,{"Name":"A"}],"Player":null,"Ruler":null,"CurrentBoss":"沒有"}""");
Eq("縮放限制", bad.Zoom, 2.5); Eq("透明度限制", bad.BgAlpha, 0); Eq("重複的王去掉", bad.Bosses.Count, 1);
Eq("秒數至少 1", bad.Bosses[0].Skills[0].Value, 1); Eq("重複 id 重新產生", bad.Bosses[0].Skills.Select(s => s.Id).Distinct().Count(), 2);
Eq("目前的王改成存在的", bad.CurrentBoss, "A");
bool threw = false; try { AppConfig.Parse("不是設定檔"); } catch (System.Text.Json.JsonException) { threw = true; } Eq("壞檔會丟例外", threw, true);
var mine = AppConfig.CreateDefault(); mine.TimerX = 5; mine.Game.Exe = "game.exe"; bad.TimerX = 999;
mine.ImportFrom(bad); Eq("匯入保留自己的位置", mine.TimerX, 5); Eq("匯入保留遊戲視窗", mine.Game.Exe, "game.exe"); Eq("匯入技能", mine.Bosses.Count, 1);

Eq("舊設定檔沒有刻度高度時用預設", bad.Ruler.Height, 40);

// ----- 血條刻度：每隻王各記一組 -----
var mk = AppConfig.Parse("""{"Bosses":[{"Name":"A"},{"Name":"B","Marks":[3,3,99,-1]},{"Name":"C","Marks":null}],"CurrentBoss":"A","Ruler":{"Marks":[8,20]}}""");
string M(AppConfig c, bool timerOpen) => string.Join(",", c.MarksFor(timerOpen));
Eq("舊的標記當預設", M(mk, false), "8,20"); Eq("王一開始是空白", M(mk, true), "");
mk.MarksFor(true).Add(12); Eq("標記記在目前的王", M(mk, true), "12"); Eq("預設沒被動到", M(mk, false), "8,20");
mk.CurrentBoss = "B"; Eq("換王換標記，超出範圍和重複的去掉", M(mk, true), "3");
mk.CurrentBoss = "C"; Eq("標記是 null 也讀得進來", M(mk, true), "");
mk.CurrentBoss = "A"; Eq("存檔再讀回標記還在", M(AppConfig.Parse(mk.ToJson()), true), "12");
var mk2 = AppConfig.CreateDefault(); mk2.ImportFrom(AppConfig.Parse(mk.ToJson())); Eq("匯入包含各王的標記", M(mk2, true), "12"); Eq("匯入包含預設標記", M(mk2, false), "8,20");
Eq("沒有王時用預設", M(AppConfig.Parse("""{"Ruler":{"Marks":[5]}}"""), true), "5");

// ----- 截圖框選 -----
var box = Crop.FromDrag(300, 400, 100, 200, 1000, 800)!;
Eq("反方向拖也可以", Crop.ToPixels(box, 1000, 800), new Rc(100, 200, 300, 400));
Eq("遊戲變大時照比例", Crop.ToPixels(box, 2000, 1600), new Rc(200, 400, 600, 800));
Eq("拖到圖外只算圖內", Crop.ToPixels(Crop.FromDrag(-50, -50, 5000, 5000, 1000, 800)!, 1000, 800), new Rc(0, 0, 1000, 800));
Eq("只點一下不算", Crop.FromDrag(100, 100, 105, 300, 1000, 800) == null, true);
Eq("等比例放大可以直接截", Crop.SameShape(1000 / 800.0, 2001, 1600), true); Eq("比例變了要重新確認", Crop.SameShape(16 / 9.0, 2100, 900), false); Eq("沒記過比例要確認", Crop.SameShape(0, 1000, 800), false);
Eq("設定檔的框超出範圍不用", AppConfig.Parse("""{"Game":{"SaleBox":[0.5,0,0.9,1]}}""").Game.SaleBox == null, true);
Eq("設定檔的框會留著", AppConfig.Parse(new AppConfig { Game = new() { SaleBox = box } }.ToJson()).Game.SaleBox?[2], 0.2);
var shot = new GameWindowConfig(); shot.SetShotBox(ShotKind.Sale, [0, 0, 1, 1], 2); shot.SetShotBox(ShotKind.Meter, box, 1.5);
shot = AppConfig.Parse(new AppConfig { Game = shot }.ToJson()).Game;
Eq("測量器和販售的框分開記", (shot.ShotBox(ShotKind.Sale).Box?[2], shot.ShotBox(ShotKind.Sale).Aspect, shot.ShotBox(ShotKind.Meter).Box?[2], shot.ShotBox(ShotKind.Meter).Aspect), (1, 2, 0.2, 1.5));
Eq("測量器的框超出範圍不用", AppConfig.Parse("""{"Game":{"MeterBox":[0.5,0,0.9,1]}}""").Game.MeterBox == null, true);

// ----- 快捷鍵只在遊戲裡觸發 -----
var hk = AppConfig.CreateDefault();
Eq("沒選過遊戲不擋", hk.HotkeyAllowed("Discord.exe"), true);
hk.Game.Exe = "Game.exe"; Eq("別的程式會擋", hk.HotkeyAllowed("Discord.exe"), false); Eq("遊戲可以用，不分大小寫", hk.HotkeyAllowed("game.EXE"), true); Eq("查不到就不擋", hk.HotkeyAllowed(""), true);
hk.HotkeysGameOnly = false; Eq("關掉就不擋", hk.HotkeyAllowed("Discord.exe"), true);
Eq("舊版設定檔讀得進來", AppConfig.Parse("""{"Bosses":[{"Name":"A","Skills":[{"Name":"x","KeyRestart":true}]}]}""").Ruler.LineColor, "#FFFFFF");

// ----- 技能以外的快捷鍵 -----
var mt = AppConfig.Parse("""{"Player":[{"Name":"P","Key":112}],"Bosses":[{"Name":"A","Skills":[{"Name":"x","Key":113}]}]}""");
Eq("預設都沒有", mt.Keys.Count, 0);
Eq("和技能重複時清掉技能的", (string.Join(",", mt.AssignAction("tool", 113)), mt.Bosses[0].Skills[0].Key, mt.KeyOf("tool")), ("x", 0, 113));
Eq("兩個功能不能用同一個鍵", (string.Join(",", mt.AssignAction("window", 113)), mt.KeyOf("tool"), mt.KeyOf("window")), ("工具箱快捷鍵", 0, 113));
Eq("技能要用時可以讓出來", (string.Join(",", mt.ReleaseKey(113)), mt.KeyOf("window")), ("套用遊戲視窗", 0)); Eq("沒按鍵時不動", mt.ReleaseKey(0).Count, 0);
mt.AssignAction("tool", 120); mt.AssignAction("timer", 119); Eq("設成一樣的鍵不算重複", mt.AssignAction("timer", 119).Count, 0);
var mt2 = AppConfig.Parse(mt.ToJson()); Eq("存檔再讀回還在", (mt2.KeyOf("tool"), mt2.KeyOf("timer")), (120, 119));
mt.ImportFrom(AppConfig.Parse("""{"Bosses":[{"Name":"B"}]}""")); Eq("匯入沒設定的檔案保留自己的", (mt.KeyOf("tool"), mt.KeyOf("timer")), (120, 119));
mt.ImportFrom(AppConfig.Parse("""{"Bosses":[{"Name":"B"}],"Keys":{"ruler":119}}""")); Eq("匯入的功能優先", (mt.KeyOf("ruler"), mt.KeyOf("timer")), (119, 0));
mt.ImportFrom(AppConfig.Parse("""{"Bosses":[{"Name":"B","Skills":[{"Name":"y","Key":120}]}]}""")); Eq("匯入的技能用了同一個鍵就清掉", (mt.KeyOf("tool"), mt.KeyOf("ruler")), (0, 119));
mt.AssignAction("ruler", 0); Eq("可以清除", mt.KeyOf("ruler"), 0);
Eq("自訂大小會記住", AppConfig.Parse(AppConfig.Parse("""{"Game":{"Applied":true,"Ratio":"custom","Width":2560,"Height":1000}}""").ToJson()).Game is { Ratio: WindowPlan.Custom, Width: 2560, Height: 1000 }, true);
Eq("遊戲視窗大小不合理就用最大", AppConfig.Parse("""{"Game":{"Applied":true,"Width":1920,"Height":5}}""").Game is { Applied: true, Width: 0, Height: 0 }, true);
Eq("壞的內容會去掉", AppConfig.Parse("""{"Keys":{"tool":999,"window":50,"reset":50,"??":60}}""").Keys.Count, 1); Eq("Keys 是 null 也讀得進來", AppConfig.Parse("""{"Keys":null}""").Keys.Count, 0);
Eq("舊版三個鍵合成一個，先用截測量器的", AppConfig.Parse("""{"Keys":{"speed":118,"sale":119,"meter":120,"timer":117}}""").Keys is { Count: 2 } k3 && k3["tool"] == 120 && k3["timer"] == 117, true);
Eq("只設過測速就用測速的", AppConfig.Parse("""{"Keys":{"speed":118}}""").KeyOf("tool"), 118); Eq("已經有新的就不換", AppConfig.Parse("""{"Keys":{"speed":118,"tool":121}}""").KeyOf("tool"), 121);

// ----- 技能測速 -----
// 模擬 5 秒的畫面：every = 幾秒放一次，regen = MP 自動回復的時間，slow = MP 條慢慢縮短的雜訊
CastRate.Result Sim(double every, double fps, double[]? regen = null, double jitter = 0, bool slow = false, Func<double, bool>? skip = null, int seed = 1)
{
    var rnd = new Random(seed); var at = new List<double>();
    for (double t = 0.21; t < 5; t += every) if (skip?.Invoke(t) != true) at.Add(t + (rnd.NextDouble() - 0.5) * jitter);
    at.AddRange(regen ?? []);
    at = at.Select(x => Math.Ceiling(x * 60) / 60).ToList(); // 遊戲自己每秒只畫 60 張
    var fr = new List<(double, int)>(); double prev = -1;
    for (double t = 0; t < 5; t += 1 / fps * (0.8 + 0.4 * rnd.NextDouble())) { int n = at.Count(x => x > prev && x <= t); fr.Add((t, n > 0 ? 20 + rnd.Next(40) : slow && rnd.Next(3) == 0 ? 4 : 0)); prev = t; }
    return CastRate.Analyze(fr);
}
bool Close(CastRate.Result r, double every) => r.Error == null && Math.Abs(r.PerSecond * every - 1) < 0.02;
foreach (var (every, fps) in new[] { (0.63, 60.0), (0.81, 30.0), (0.36, 30.0), (0.12, 60.0), (0.12, 30.0) }) Eq($"{every} 秒一次，每秒 {fps} 張", Close(Sim(every, fps), every), true);
Eq("MP 自動回復不影響", Close(Sim(0.6, 60, [0.9, 2.55, 4.15]), 0.6), true);
Eq("很快的技能加上自動回復", Close(Sim(0.12, 60, [0.9, 2.55, 4.15]), 0.12), true);
// 最快的技能每秒 16 次；電腦慢一點、加上自動回復也要測得準，每種情況試 40 次
foreach (var (every, fps) in new[] { (0.0625, 100.0), (0.0625, 60.0), (0.0625, 45.0), (0.09, 60.0), (0.12, 45.0), (0.15, 30.0) })
    Eq($"快技能 {every} 秒，每秒 {fps} 張", Enumerable.Range(1, 40).Count(k => Close(Sim(every, fps, [0.9, 2.55, 4.15], seed: k), every)), 40);
// GitHub 的 Windows 上實際錄到的：每秒 16 次、每秒只看到 46 張
double[] real = [0.050, 0.113, 0.177, 0.258, 0.306, 0.386, 0.434, 0.514, 0.562, 0.642, 0.691, 0.754, 0.803, 0.883, 0.931, 0.995, 1.059, 1.124, 1.203, 1.252, 1.301, 1.365, 1.445, 1.493, 1.557, 1.621, 1.685, 1.765, 1.829, 1.861, 1.926, 1.990, 2.054, 2.150, 2.182, 2.246, 2.311, 2.390, 2.439, 2.519, 2.551, 2.615, 2.679, 2.775, 2.807, 2.872, 2.936, 3.000, 3.064, 3.128, 3.192, 3.240, 3.304, 3.368, 3.432, 3.496, 3.560, 3.624, 3.688, 3.736, 3.816, 3.864, 3.929, 4.008, 4.073, 4.136, 4.185, 4.216, 4.266, 4.313, 4.393, 4.457, 4.489, 4.585, 4.633, 4.697, 4.761, 4.825, 4.890, 4.954, 5.018];
var realFr = new List<(double, int)> { (0, 0) };
foreach (double t in real) { int gaps = (int)Math.Round((t - realFr[^1].Item1) * 45.6); double p0 = realFr[^1].Item1; for (int g = 1; g < gaps; g++) realFr.Add((p0 + (t - p0) * g / gaps, 0)); realFr.Add((t, 200)); }
Eq("實際錄到的每秒 16 次", Close(CastRate.Analyze(realFr), 0.0625), true);
// 使用者在遊戲裡錄到的按住型技能：約 0.54 秒扣一次 MP，有兩次只變 8、16 個點，有兩次拆成兩張畫面
var hold = new Dictionary<int, int> { [37] = 159, [38] = 330, [90] = 126, [92] = 348, [143] = 47, [197] = 8, [253] = 59, [307] = 64, [360] = 16, [413] = 69, [467] = 60 };
var holdR = CastRate.Analyze(Enumerable.Range(0, 500).Select(i => (i / 99.9, hold.GetValueOrDefault(i))).ToList());
Eq("使用者錄到的按住型技能", (holdR.Error, holdR.Casts, Close(holdR, 0.5375)), (null, 8, true));
// 框整條 MP：每次扣 MP 後，藍色邊緣再花 0.15 秒慢慢縮過去；最快的技能則是邊緣一直在動
foreach (var (every, edge, dots) in new[] { (0.54, 0.15, 14), (0.18, 0.05, 14), (0.12, 0.12, 4) })
{
    var bar = Enumerable.Range(0, 400).Select(i => { double t = i / 80.0, ago = t % every; bool now = ago < 1 / 80.0; return (t, now ? 45 + i % 7 * 20 : ago < edge ? dots : 0); }).ToList();
    Eq($"框整條 MP，{every} 秒一次", Close(CastRate.Analyze(bar), every), true);
}
// 使用者錄到的光箭：前面 1 秒多了一串小變化（可能是藍色邊緣在縮短），影片數出來是每秒 1.85 次
CastRate.Result Dots(string s)
{
    var m = s.Split(' ').Select(x => x.Split(':')).Select(x => (T: double.Parse(x[0]), N: int.Parse(x[1]))).ToList();
    return CastRate.Analyze(Enumerable.Range(0, 500).Select(i => i / 100.0).Where(t => m.All(x => Math.Abs(x.T - t) > 0.004)).Select(t => (t, 0)).Concat(m).OrderBy(x => x.Item1).ToList());
}
var fx = Dots("0.186:8 0.736:61 0.766:14 0.816:3 0.906:3 0.956:15 1.006:5 1.106:7 1.156:16 1.206:4 1.256:67 1.386:7 1.566:14 1.736:3 1.816:15 2.366:65 2.706:2 2.886:65 3.435:35 3.987:581 4.005:768 4.505:501 4.525:785");
Console.WriteLine($"  有雜訊的光箭：{fx.PerSecond:0.000} {fx.Error}");
Eq("有雜訊的光箭", Close(fx, 0.5405), true);
var clean = Dots("0.105:596 0.125:811 0.655:554 0.674:818 1.174:79 1.724:8 2.274:59 2.804:64 3.344:16 3.874:69 4.404:60 4.974:34");
Eq("沒有雜訊的光箭", Close(clean, 0.5405), true);
// 使用者錄到的快技能：從頭到尾都有小變化，但每 0.18 秒的位置都有一次
var quick = Dots("0.113:612 0.124:885 0.198:4 0.298:16 0.363:4 0.413:14 0.474:58 0.493:5 0.598:2 0.669:16 0.676:111 0.743:5 0.824:13 0.893:3 1.013:18 1.024:11 1.163:5 1.198:24 1.373:88 1.443:3 1.568:84 1.728:616 1.743:839 1.924:621 1.943:880 2.113:15 2.124:5 2.193:1 2.239:12 2.278:58 2.314:5 2.408:1 2.458:117 2.493:12 2.573:5 2.623:13 2.723:1 2.809:18 2.862:12 2.997:24 3.024:5 3.159:97 3.325:1 3.343:85 3.542:608 3.562:837 3.642:12 3.723:93 3.773:5 3.843:1 3.873:17 3.908:10 3.962:5 4.073:3 4.092:53 4.162:16 4.223:5 4.258:632 4.273:853 4.397:4 4.423:13 4.538:16 4.617:17 4.688:5 4.808:23 4.962:119");
Console.WriteLine($"  有雜訊的快技能：{quick.PerSecond:0.000} {quick.Error}");
Eq("有雜訊的快技能", Close(quick, 0.18), true);
// 顯示對齊 0.03 秒的倍數（使用者實測的數字）；差太多或很慢的照實顯示
foreach (var (raw, show) in new[] { (8.32, "8.33"), (8.35, "8.33"), (5.55, "5.56"), (5.57, "5.56"), (1.848, "1.85"), (1.842, "1.85"), (16.0, "16.00"), (0.97, "0.97"), (7.2, "7.20") })
    Eq($"對齊 {raw}", new CastRate.Result(raw, 0, 0, [], null).Rate.ToString("0.00"), show);
// 雜訊在不同時間出現、技能快慢不同：可以說不能確定，但不能給錯
foreach (double every in new[] { 0.12, 0.18, 0.3, 0.42, 0.54, 0.75 })
{
    int right = 0, wrong = 0;
    for (int k = 0; k < 200; k++)
    {
        var rr = new Random(k); var m = new Dictionary<int, int>(); double st = rr.NextDouble() * (3.5 - 1), at = rr.NextDouble() * every;
        for (int i = (int)(st * 100); i < st * 100 + 100; i++) if (rr.Next(6) == 0) m[i] = 3 + rr.Next(14);
        for (; at < 5; at += every) m[(int)((at + rr.NextDouble() * 0.02) * 100)] = rr.Next(4) == 0 ? 8 + rr.Next(9) : 55 + rr.Next(30);
        var x = CastRate.Analyze(Enumerable.Range(0, 500).Select(i => (i / 100.0, m.GetValueOrDefault(i))).ToList());
        if (x.Error == null) { if (Close(x, every)) right++; else wrong++; }
    }
    Console.WriteLine($"  有雜訊，{every} 秒一次：對 {right}、錯 {wrong}、不能確定 {200 - right - wrong}");
    Eq($"有雜訊，{every} 秒一次，不能給錯", wrong, 0);
}
// 大小不一、時間全亂的變化
foreach (int rare in new[] { 12, 25, 45 })
{
    int fake = Enumerable.Range(1, 1000).Count(k => { var rr = new Random(k); return CastRate.Analyze(Enumerable.Range(0, 500).Select(i => (i / 100.0, rr.Next(rare) != 0 ? 0 : rr.Next(3) == 0 ? 55 + rr.Next(700) : 3 + rr.Next(14))).ToList()).Error == null; });
    Console.WriteLine($"  大小不一又全亂（{rare}）：給了數字 {fake} 次"); Eq($"大小不一又全亂，1000 次最多碰巧 5 次 {rare}", fake <= 5, true); // 改之前是 5～19 次
}
// 施放時間：先放一次冷卻技能，再按住主要技能。noise = MP 條邊緣的小變化，regen = 自動回復的時間
(double Seconds, double Step, string? Error) Cast(double cast, double every, double fps = 100, double len = 8, double at = 0.8, bool noise = false, double? regen = null, bool held = false, int seed = 1)
{
    var rr = new Random(seed); at += rr.NextDouble() * 0.2;
    var hits = new List<double>(); if (!held) hits.Add(at);
    for (double t = held ? -0.05 : at + cast; t < len; t += every) hits.Add(t + rr.NextDouble() * 0.015);
    if (regen is { } g) hits.Add(g);
    return CastRate.CastTime(Enumerable.Range(0, (int)(len * fps)).Select(i =>
    {
        double t = i / fps; bool hit = hits.Any(h => h > t - 1 / fps && h <= t);
        return (t, hit ? 150 + rr.Next(200) : noise && rr.Next(12) == 0 ? 3 + rr.Next(14) : 0);
    }).ToList());
}
foreach (double every in new[] { 0.12, 0.18, 0.54 })
    foreach (double cast in new[] { 0.3, 0.72, 1.5 })
        foreach (double fps in new[] { 45.0, 100 })
            foreach (bool noise in new[] { false, true })
            {
                var all = Enumerable.Range(1, 40).Select(k => Cast(cast, every, fps, noise: noise, seed: k)).ToList();
                // 可以說不確定，但給了數字就要對
                Eq($"施放 {cast} 秒，主要技能 {every}，{fps} 張{(noise ? "，有雜訊" : "")}", all.All(r => r.Error != null || Math.Abs(r.Seconds - cast) < 0.05), true);
                foreach (var w in all.Select((r, k) => (r, k)).Where(x => x.r.Error == null && Math.Abs(x.r.Seconds - cast) >= 0.05)) Console.WriteLine($"  錯：{cast}/{every}/{fps} 第 {w.k} 組 {w.r.Seconds:0.000}（步 {w.r.Step:0.000}）");
                int ok = all.Count(r => r.Error == null);
                Eq($"　大多測得出來 {cast}/{every}/{fps}（{ok}/40）{string.Join("、", all.Where(x => x.Error != null).GroupBy(x => x.Error![..8]).Select(g => g.Key + g.Count()))}", ok >= (noise ? 24 : 38), true);
            }
// 使用者實測：0.81 秒一次的技能，5 秒只有 6 次，要說不確定；繼續看久一點就測得出來
var slowHits = "0.428:83 1.228:607 1.248:832 2.043:567 2.067:848 2.857:15 2.927:63 3.657:55 4.496:109 4.527:1 4.577:12 4.627:5 4.716:1 4.766:12 4.816:5 4.896:1 4.946:12".Split(' ').Select(x => x.Split(':')).Select(x => (T: double.Parse(x[0]), C: int.Parse(x[1]))).ToList();
CastRate.Result Slow(int rounds)
{
    // 同樣的 5 次（4.068 秒）重複接下去，當成繼續按住
    var m = Enumerable.Range(0, rounds).SelectMany(r => slowHits.Where(h => rounds == 1 || h.T < 4.45).Select(h => (T: h.T + r * 4.068, h.C))).ToList();
    return CastRate.Analyze(Enumerable.Range(0, rounds == 1 ? 500 : 1000).Select(i => { double t = i / 100.0; return (t, m.Where(h => h.T > t - 0.01 && h.T <= t).Select(h => h.C).DefaultIfEmpty(0).Max()); }).ToList());
}
Eq("慢的技能 5 秒不夠", Slow(1).Error != null, true);
Eq($"慢的技能看 10 秒（{Slow(3).PerSecond:0.000}）", Slow(3).Error == null && Math.Abs(Slow(3).PerSecond * 0.8136 - 1) < 0.02, true);
// 藍色寬度：40 格寬，前 25 格是藍的，第 10～14 格的下半被白色數字蓋住
Eq("藍色寬度", CastRate.BlueWidth(Enumerable.Range(0, 40 * 12).Select(i => i % 40 is >= 10 and < 15 && i / 40 >= 6 ? 0xFFFFFF : i % 40 < 25 ? 0x20A0F0 : 0x707070).ToArray(), 40), 25);
// 藍條縮短一格不算變化，數字變了才算
int[] Bar(int blueTo, bool digit) => Enumerable.Range(0, 40 * 12).Select(i => digit && i % 40 is >= 10 and < 13 && i / 40 is >= 4 and < 8 ? 0xFFFFFF : i % 40 < blueTo ? 0x20A0F0 : 0x707070).ToArray();
int Moved(int[] a, int[] b) => CastRate.Changes(a, b, 40, CastRate.Blue(a, 40).Edge, CastRate.Blue(b, 40).Edge);
Eq("藍條縮短一格", Moved(Bar(25, false), Bar(24, false)), 0);
Eq("數字變了", Moved(Bar(25, false), Bar(24, true)), 12);
// 使用者實測：冷卻技能在 0.453 秒，1.169 和 5.187 秒是自動回復，主要技能從 3.163 秒開始、約 0.815 秒一次（後面照節奏補到 13 秒）
{
    var hit = new (double T, int C)[] { (0.453, 22), (1.169, 69), (3.163, 23), (3.962, 75), (4.799, 84), (5.187, 70), (5.617, 581), (5.633, 805), (6.417, 586), (6.437, 853), (7.237, 16), (7.287, 82), (8.05, 75), (8.87, 84), (9.2, 70), (9.68, 60), (10.5, 90), (11.31, 75), (12.13, 80), (12.94, 70) };
    var width = new (double T, int W)[] { (0, 181), (0.503, 180), (0.603, 179), (0.683, 178), (0.778, 177), (0.864, 176), (0.978, 175), (1.068, 174), (1.264, 173), (5.633, 174), (6.437, 173) };
    var fr = Enumerable.Range(0, 1300).Select(i => { double t = i / 100.0; return (T: t, Changed: hit.Where(h => h.T > t - 0.01 && h.T <= t).Select(h => h.C).DefaultIfEmpty(0).Max()); }).ToList();
    var bl = fr.Select(f => width.Last(w => w.T <= f.T).W).ToList();
    var r = CastRate.CastTime(fr, bl);
    Eq($"實測的冷卻技能（{r.Seconds:0.000}，{r.Error}）", r.Error == null && Math.Abs(r.Seconds - 2.71) < 0.03, true);
    Eq("　沒有藍條就不猜", CastRate.CastTime(fr).Error != null, true);
}
// 邊看邊算：確定了就停，不用等滿
foreach (var (every, most) in new[] { (0.12, 3.6), (0.54, 4.6), (0.81, 6.1) })
{
    var chk = new SpeedCheck(false); var seen = new List<(double T, int Changed)>(); double stop = 0;
    for (int i = 0; i < 1000 && stop == 0; i++) { double t = i / 100.0; seen.Add((t, t % every < 0.01 ? 100 : 0)); if (i >= 250 && i % 50 == 0 && chk.Look(seen, [])) stop = t; }
    Eq($"{every} 秒一次，{stop:0.0} 秒就停", stop > 0 && stop <= most && Math.Abs(chk.Rate!.PerSecond * every - 1) < 0.02, true);
}
// 使用者實測：冷卻技能在 0.924 秒，主要技能從 1.473 秒開始、0.12 秒一次，其中 2.8 秒那一下慢了 0.08 秒
// 第二份：冷卻技能在 0.823 秒，主要技能從 1.373 秒開始，相鄰兩下是 0.08～0.15 秒
foreach (var (hits, widths) in new[]
{
    ("0.924:47 1.473:63 1.594:36 1.705:500 1.723:597 1.844:31 1.973:445 1.994:608 2.073:84 2.193:435 2.205:628 2.323:395 2.343:629 2.454:88 2.554:45 2.673:63 2.873:28 2.923:64 3.043:29 3.155:80 3.273:35 3.405:435 3.423:603 3.505:71 3.643:453 3.655:627 3.755:45 3.873:87 4.005:21 4.143:53 4.243:29 4.355:80 4.473:27 4.605:435 4.623:626 4.723:440 4.748:615 4.843:93 4.955:45 5.099:40 5.223:503 5.243:626 5.343:454 5.353:645 5.449:29 5.573:73 5.673:20 5.803:435 5.823:638 5.903:427 5.923:624 6.053:94 6.144:45 6.273:32 6.390:65 6.508:58 6.643:29 6.757:57 6.873:497 6.898:618 6.992:441 7.003:631 7.103:343 7.123:508 7.253:543 7.278:648 7.373:39 7.488:20 7.597:57 7.723:61 7.842:31 7.953:56 8.103:70 8.203:441 8.223:659 8.327:429 8.347:620 8.427:69 8.553:40 8.678:496 8.697:635 8.788:442 8.807:653 8.923:523 8.939:654 9.027:29 9.153:42 9.277:53 9.402:435 9.427:636 9.507:431 9.523:645 9.642:62 9.752:45 9.892:69 9.987:59 10.102:35 10.228:29 10.337:482 10.352:625 10.472:452 10.487:642 10.589:435 10.602:640 10.722:440 10.737:643 10.852:55 10.957:45 11.102:58 11.192:59 11.322:27 11.457:29 11.552:86 11.673:58 11.792:435 11.807:640 11.907:411 11.927:632 12.067:483 12.073:641 12.162:39 12.287:449 12.317:638 12.407:37 12.507:20 12.626:29 12.757:75 12.887:58",
     "0.006:107 1.723:106 2.123:105 2.205:106 2.343:105 2.655:104 3.423:105 3.655:104 3.905:103 4.494:102 5.053:101 6.193:100 6.444:99 6.778:98 7.353:97 8.623:96 8.873:95 9.203:94 9.857:93 10.937:92 11.202:91 11.577:90 12.237:89"),
    ("0.823:548 0.835:644 1.373:39 1.523:34 1.604:497 1.623:641 1.704:454 1.724:644 1.835:31 1.985:515 2.004:646 2.085:20 2.204:435 2.223:649 2.323:426 2.335:639 2.435:93 2.585:45 2.685:32 2.823:65 2.923:58 3.035:29 3.169:57 3.284:498 3.304:630 3.404:441 3.423:652 3.523:343 3.535:517 3.634:100 3.773:45 3.884:25 4.003:54 4.154:58 4.235:29 4.353:49 4.483:64 4.623:435 4.633:622 4.723:440 4.734:641 4.878:70 4.973:45 5.108:499 5.123:631 5.228:446 5.235:628 5.353:36 5.458:29 5.573:42 5.703:53 5.807:435 5.828:633 5.933:378 5.953:628 6.053:62 6.157:45 6.283:69 6.407:59 6.533:35 6.653:29 6.753:482 6.772:623 6.887:452 6.907:642 7.003:435 7.028:640 7.118:444 7.133:638 7.268:55 7.372:45 7.468:61 7.603:62 7.733:27 7.833:29 7.972:86 8.087:58 8.222:435 8.238:635 8.337:411 8.357:627 8.468:483 8.487:632 8.583:39 8.688:452 8.707:641 8.818:79 8.937:20 9.077:29 9.157:75 9.268:58 9.407:435 9.427:647 9.522:401 9.548:646 9.657:99 9.757:45 9.902:63 10.007:36 10.157:500 10.172:634 10.257:31 10.372:445 10.387:642 10.468:44 10.619:435 10.648:645 10.737:395 10.757:645 10.852:88 10.969:45 11.087:63 11.207:28 11.322:64 11.457:29 11.557:80 11.687:35 11.806:435 11.818:622 11.937:71 12.056:453 12.069:642 12.187:45 12.288:89 12.417:21 12.517:53 12.656:29 12.767:80 12.887:27",
     "0.004:97 1.554:96 1.804:95 2.154:94 2.784:93 3.984:92 4.223:91 4.583:90 5.273:89 6.257:88 6.522:87 6.872:86 7.633:85 8.577:84 8.853:83 9.243:82 10.043:81 10.987:80 11.269:79 11.668:78 12.537:77"),
})
{
    var hit = hits.Split(' ').Select(x => x.Split(':')).Select(x => (T: double.Parse(x[0]), C: int.Parse(x[1]))).ToList();
    var width = widths.Split(' ').Select(x => x.Split(':')).Select(x => (T: double.Parse(x[0]), W: int.Parse(x[1]))).ToList();
    var fr = Enumerable.Range(0, 1300).Select(i => i / 100.0).Where(t => hit.All(h => Math.Abs(h.T - t) > 0.004)).Select(t => (T: t, Changed: 0)).Concat(hit.Select(h => (h.T, Changed: h.C))).OrderBy(x => x.T).ToList();
    var bl = fr.Select(f => width.LastOrDefault(w => w.T <= f.T, width[0]).W).ToList();
    var chk = new SpeedCheck(true); double stop = 0;
    for (double t = chk.First; t < 13 && stop == 0; t += SpeedCheck.Every) { int upTo = fr.Count(f => f.T <= t); if (chk.Look(fr.Take(upTo).ToList(), bl.Take(upTo).ToList())) stop = t; }
    Eq($"實測的短技能（{chk.Cast?.Seconds:0.000}，{stop} 秒停，{chk.Error}）", chk.Cast is { Seconds: > 0.53 and < 0.57 } && stop is > 0 and < 7, true);
    Eq("　看完全部也一樣", CastRate.CastTime(fr, bl) is { Error: null, Seconds: > 0.53 and < 0.57 }, true);
}
Eq("施放時間對齊 0.03 秒", string.Join(" ", new[] { 2.70, 2.72, 2.73, 0.71, 0.61 }.Select(x => CastRate.CastShown([x]).ToString("0.00"))), "2.70 2.73 2.73 0.72 0.60");
Eq("同一招取最短的", CastRate.CastShown([2.73, 2.72, 2.70]).ToString("0.00"), "2.70");
Eq("換一招不混在一起", CastRate.CastShown([0.72, 2.70, 2.72]).ToString("0.00"), "0.72");
Eq("沒有藍色", CastRate.BlueWidth(new int[400], 40), 0);
// GitHub 的 Windows 實際錄到的：施放 0.72 和 0.4 秒，主要技能 0.18 秒一次
foreach (var (cast, log) in new[] { (0.72, "1.356:253 2.078:158 2.254:242 2.430:157 2.607:130 2.782:231 2.974:144 3.151:243 3.327:151 3.504:191 3.696:306 3.872:165 4.048:175 4.240:221 4.416:133 4.592:253 4.768:132 4.944:194 5.136:225 5.328:198 5.488:186 5.680:243 5.856:152 6.017:242 6.193:138 6.402:172 6.562:197 6.754:166 6.914:173 7.106:272 7.267:204 7.475:172 7.635:210 7.827:156 8.019:203"), (0.417, "1.342:253 1.759:158 1.904:242 2.095:157 2.271:130 2.432:231 2.640:144 2.816:243 3.008:151 3.169:191 3.345:306 3.537:165 3.697:175 3.873:221 4.050:133 4.258:253 4.434:132 4.610:194 4.803:225 4.995:198 5.155:186 5.331:243 5.523:152 5.715:242 5.860:138 6.052:172 6.260:197 6.405:166 6.597:173 6.773:272 6.965:204 7.125:172 7.301:210 7.493:156 7.669:203 7.861:160") })
{
    var hit = log.Split(' ').Select(x => x.Split(':')).Select(x => (T: double.Parse(x[0]), Changed: int.Parse(x[1]))).ToList();
    var r = CastRate.CastTime(Enumerable.Range(0, 460).Select(i => i / 57.5).Where(t => hit.All(x => Math.Abs(x.T - t) > 0.008)).Select(t => (T: t, Changed: 0)).Concat(hit).OrderBy(x => x.T).ToList());
    Eq($"Windows 錄到的施放 {cast} 秒（{r.Seconds:0.000}）", r.Error == null && Math.Abs(r.Seconds - cast) < 0.03, true);
}
Eq("後面自動回復一次不影響", Cast(0.72, 0.18, regen: 5.03) is { Error: null, Seconds: > 0.69 and < 0.75 }, true);
Eq("中間剛好自動回復就不給數字", Cast(0.72, 0.18, regen: 1.3).Error != null, true);
Eq("一開始就按住主要技能不給數字", Cast(0, 0.18, held: true).Error != null, true);
foreach (double cast in new[] { 0.4, 0.55, 1.5 })
    Eq($"主要技能 0.81 秒一次，施放 {cast} 秒", Enumerable.Range(1, 40).Count(k => Cast(cast, 0.81, len: 13, seed: k) is { Error: null } r && Math.Abs(r.Seconds - cast) < 0.05) >= 36, true);
// 施放時間和主要技能差不多、又太早放：分不清楚是不是一開始就按住主要技能，可以說不確定，但不能錯
Eq("施放 0.85 秒、主要技能 0.81 秒，不給錯的數字", Enumerable.Range(1, 40).All(k => Cast(0.85, 0.81, len: 13, seed: k) is var r && (r.Error != null || Math.Abs(r.Seconds - 0.85) < 0.05)), true);
Eq("　晚一點放就測得出來", Enumerable.Range(1, 40).Count(k => Cast(0.85, 0.81, at: 1.4, len: 13, seed: k) is { Error: null } r && Math.Abs(r.Seconds - 0.85) < 0.05) >= 36, true);
Eq("都沒按不給數字", CastRate.CastTime(Enumerable.Range(0, 800).Select(i => (i / 100.0, 0)).ToList()).Error != null, true);
Eq("快但是亂的不給數字", Enumerable.Range(1, 2000).Count(k => { var rr = new Random(k); return CastRate.Analyze(Enumerable.Range(0, 300).Select(i => (i / 60.0, rr.Next(4 + k % 6) == 0 ? 30 : 0)).ToList()).Error == null; }), 0);
Eq("間隔有一點不準也可以", Close(Sim(0.6, 60, jitter: 0.06), 0.6), true);
Eq("MP 條慢慢縮短不影響", Close(Sim(0.6, 60, slow: true), 0.6), true);
Eq("漏看一次也算得對", Close(Sim(0.5, 60, skip: t => t is > 2 and < 2.5), 0.5), true);
Eq("沒有變化", Sim(9, 60).Error != null, true); Eq("太快看不清楚", Sim(0.05, 30).Error != null, true);
Eq("亂按不給數字", CastRate.Analyze(Enumerable.Range(0, 300).Select(i => (i / 60.0, i is 10 or 22 or 70 or 85 or 140 or 149 or 200 or 260 or 275 ? 30 : 0)).ToList()).Error != null, true);
Eq("MP 的框會記住，也不影響別的", AppConfig.Parse(AppConfig.Parse("""{"Game":{"MpBox":[0.1,0.9,0.05,0.02],"MpAspect":2.5}}""").ToJson()).Game is { MpBox.Length: 4, MpAspect: 2.5, SaleBox: null, MeterBox: null }, true);

// ----- 更新 -----
string Rel(string tag, string url, string digest, string body = "修正語音\\r\\n第二行") =>
    $$"""{"tag_name":"{{tag}}","body":"{{body}}","assets":[{"name":"x.zip"},{"name":"MapleToolbox.exe","size":3,"digest":{{digest}},"browser_download_url":"{{url}}"}]}""";
const string okUrl = "https://github.com/maplestar-tools/maplestar-tools.github.io/releases/download/desktop-v1.10/MapleToolbox.exe";
string sha = "\"sha256:" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData("新"u8)).ToLower() + "\"";
var rel = Release.Parse(Rel("desktop-v1.10", okUrl, sha))!;
Eq("版本", rel.Version, new Version(1, 10, 0)); Eq("1.10 比 1.9 新", rel.Version > new Version(1, 9, 0), true); Eq("說明只取第一行", rel.Notes, "修正語音");
Eq("版本顯示", Release.Show(new Version(1, 1, 0)), "1.1"); Eq("小版本顯示", Release.Show(new Version(1, 1, 2)), "1.1.2");
Eq("不是桌面版", Release.Parse(Rel("v2.0", okUrl, sha)), null); Eq("沒有檢查碼不採用", Release.Parse(Rel("desktop-v2.0", okUrl, "null")), null);
Eq("別的網址不採用", Release.Parse(Rel("desktop-v2.0", "https://example.com/MapleToolbox.exe", sha)), null);
Eq("沒有檔案不採用", Release.Parse("""{"tag_name":"desktop-v2.0","assets":[]}"""), null);
var dir = Directory.CreateTempSubdirectory().FullName; var sw = new ExeSwap(Path.Combine(dir, "a.exe"));
File.WriteAllText(sw.Exe, "舊"); File.WriteAllText(sw.New, "新");
Eq("檔案完整", ExeSwap.Verify(sw.New, 3, rel.Sha256), true); Eq("內容不同會擋下", ExeSwap.Verify(sw.Exe, 3, rel.Sha256), false); Eq("大小不同會擋下", ExeSwap.Verify(sw.New, 4, rel.Sha256), false);
sw.Apply(); Eq("換成新版", File.ReadAllText(sw.Exe), "新"); sw.Undo(); Eq("換回舊版", File.ReadAllText(sw.Exe), "舊");
sw.Apply(); Eq("剛更新完", sw.CleanUp(), true); Eq("舊檔清掉", Directory.GetFiles(dir).Length, 1); Eq("第二次開不再提示", sw.CleanUp(), false);
bool noNew = false; try { sw.Apply(); } catch (FileNotFoundException) { noNew = true; } Eq("沒有新檔會失敗", noNew, true); Eq("失敗後原本的還在", File.ReadAllText(sw.Exe), "新");
Directory.Delete(dir, true);

Console.WriteLine(fail == 0 ? $"全部通過（{total} 項）" : $"{fail}/{total} 項失敗");
return fail;
