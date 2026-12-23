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

// ----- 遊戲視窗（1920×1080，工作列 48，Windows 11 的隱形邊 7） -----
var work = new Rc(0, 0, 1920, 1032);
var win = new Rc(100, 100, 1396, 859); var vis = new Rc(107, 100, 1389, 852); var client = new Rc(108, 131, 1388, 851);
var (mw, mh) = WindowPlan.MaxClient(vis, client, work, 21 / 9.0);
Eq("最寬", mw, 1918); Eq("高度照比例", mh, 822);
var p = WindowPlan.Place(win, vis, client, work, mw, mh, "top");
Eq("看得到的左邊貼齊", p.L + 7, 0); Eq("看得到的右邊貼齊", p.R - 7, 1920); Eq("置頂", p.T, 0);
Eq("下方留給計時的高度", work.B - (p.B - 7), 1032 - 854);
Eq("計時一排放得下", 1032 - 854 >= CardLayout.Arrange(8, 1000).Height, true);
Eq("置底貼齊工作列", WindowPlan.Place(win, vis, client, work, mw, mh, "bottom").B - 7, 1032);
var wide = WindowPlan.MaxClient(vis, client, new Rc(0, 0, 3440, 1392), 16 / 9.0);
Eq("帶魚螢幕以高度為準", wide.H, 1360); Eq("寬度跟著縮", wide.W, 2418);

// ----- 設定檔 -----
var cfg = AppConfig.CreateDefault();
var back = AppConfig.Parse(cfg.ToJson());
Eq("存檔再讀回相同", back.ToJson(), cfg.ToJson());
Eq("語音預設關閉", cfg.VoiceOn, false);
Eq("預設顯示 角色2＋女皇6", cfg.VisibleSkills().Count(), 8);
var q = cfg.Current!.Skills;
cfg.AssignKey(q[0], 112); Eq("同一隻王重複會清掉舊的", cfg.AssignKey(q[1], 112).Single(), q[0]);
var other = cfg.Bosses[0].Skills[0];
Eq("不同王可以用同一個鍵", cfg.AssignKey(other, 112).Count, 0); Eq("女皇的沒被動到", q[1].Key, 112);
Eq("角色技能會清掉所有王的", cfg.AssignKey(cfg.Player[0], 112).Count, 2);
var bad = AppConfig.Parse("""{"Zoom":99,"BgAlpha":-5,"Bosses":[{"Name":"A","Skills":[{"Id":"x","Value":0},{"Id":"x","Type":"?","Key":999}]},null,{"Name":"A"}],"Player":null,"Ruler":null,"CurrentBoss":"沒有"}""");
Eq("縮放限制", bad.Zoom, 2.5); Eq("透明度限制", bad.BgAlpha, 0); Eq("重複的王去掉", bad.Bosses.Count, 1);
Eq("秒數至少 1", bad.Bosses[0].Skills[0].Value, 1); Eq("重複 id 重新產生", bad.Bosses[0].Skills.Select(s => s.Id).Distinct().Count(), 2);
Eq("目前的王改成存在的", bad.CurrentBoss, "A");
bool threw = false; try { AppConfig.Parse("不是設定檔"); } catch (System.Text.Json.JsonException) { threw = true; } Eq("壞檔會丟例外", threw, true);
var mine = AppConfig.CreateDefault(); mine.TimerX = 5; mine.Game.Exe = "game.exe"; bad.TimerX = 999;
mine.ImportFrom(bad); Eq("匯入保留自己的位置", mine.TimerX, 5); Eq("匯入保留遊戲視窗", mine.Game.Exe, "game.exe"); Eq("匯入技能", mine.Bosses.Count, 1);

Eq("舊設定檔沒有刻度高度時用預設", bad.Ruler.Height, 40);

// ----- 截圖框選 -----
var box = Crop.FromDrag(300, 400, 100, 200, 1000, 800)!;
Eq("反方向拖也可以", Crop.ToPixels(box, 1000, 800), new Rc(100, 200, 300, 400));
Eq("遊戲變大時照比例", Crop.ToPixels(box, 2000, 1600), new Rc(200, 400, 600, 800));
Eq("拖到圖外只算圖內", Crop.ToPixels(Crop.FromDrag(-50, -50, 5000, 5000, 1000, 800)!, 1000, 800), new Rc(0, 0, 1000, 800));
Eq("只點一下不算", Crop.FromDrag(100, 100, 105, 300, 1000, 800) == null, true);
Eq("等比例放大可以直接截", Crop.SameShape(1000 / 800.0, 2001, 1600), true); Eq("比例變了要重新確認", Crop.SameShape(16 / 9.0, 2100, 900), false); Eq("沒記過比例要確認", Crop.SameShape(0, 1000, 800), false);
Eq("設定檔的框超出範圍不用", AppConfig.Parse("""{"Game":{"SaleBox":[0.5,0,0.9,1]}}""").Game.SaleBox == null, true);
Eq("設定檔的框會留著", AppConfig.Parse(new AppConfig { Game = new() { SaleBox = box } }.ToJson()).Game.SaleBox?[2], 0.2);

// ----- 練功計時（和網站的 extractOcrNumber、calculateExpResult 相同） -----
foreach (var (t, want) in new (string, long?)[] { ("123456789[12.34%]", 123456789), (":123456789[12.34%]", 123456789), ("EXP 123456789[12.34%]", 123456789), ("LV 250 EXP 123456789 [12.34%]", 123456789),
    ("楓幣 1,123,456,789", 1123456789), ("1,123,456,789", 1123456789), ("LV 250 EXP 123456789", null), (": 12.34%", null), ("abc", null), ("", null), (",", null), ("：123456789［12.34％］", 123456789) })
    Eq("取數字 " + t, Farm.Number(t), want);
Eq("每 10 分鐘", Farm.Per(2000001, 300, 600), 4000002); Eq("四捨五入", Farm.Per(1, 1200, 600), 1); Eq("沒有秒數", Farm.Per(5, 0, 600), 0);
Eq("可以計算", Farm.Problem(1, 2), null); Eq("讀不到", Farm.Problem(null, null), "讀不到起始經驗、結束經驗"); Eq("沒增加", Farm.Problem(2, 2), "經驗沒有增加"); Eq("變少", Farm.Problem(3, 2) != null, true);
Eq("時間", Farm.Clock(605.9), "10:05"); Eq("超過一小時", Farm.Clock(3661), "61:01");
Eq("設定檔的分鐘不在選項內", AppConfig.Parse("""{"Farm":{"Minutes":7}}""").Farm.Minutes, 10); Eq("舊設定檔沒有練功計時", AppConfig.Parse("{}").Farm.Minutes, 10);

// ----- 快捷鍵只在遊戲裡觸發 -----
var hk = AppConfig.CreateDefault();
Eq("沒選過遊戲不擋", hk.HotkeyAllowed("Discord.exe"), true);
hk.Game.Exe = "Game.exe"; Eq("別的程式會擋", hk.HotkeyAllowed("Discord.exe"), false); Eq("遊戲可以用，不分大小寫", hk.HotkeyAllowed("game.EXE"), true); Eq("查不到就不擋", hk.HotkeyAllowed(""), true);
hk.HotkeysGameOnly = false; Eq("關掉就不擋", hk.HotkeyAllowed("Discord.exe"), true);
Eq("舊版設定檔讀得進來", AppConfig.Parse("""{"Bosses":[{"Name":"A","Skills":[{"Name":"x","KeyRestart":true}]}]}""").Ruler.LineColor, "#FFFFFF");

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
