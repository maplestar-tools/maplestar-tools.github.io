using System.Collections.Concurrent;
using System.Reflection;

namespace MapleToolbox.Ui;

/// <summary>語音提醒：用 Windows 內建的語音，在自己的執行緒依序念，不會卡住畫面也不會疊在一起</summary>
internal sealed class Voice : IDisposable
{
    public record VoiceInfo(string Id, string Name) { public override string ToString() => Name; }
    /// <summary>提示音：不念字，只發出聲音（檔案在 Assets/sounds）</summary>
    public static readonly VoiceInfo[] Beeps = [new("beep:ding", "提示音：叮"), new("beep:dingdong", "提示音：叮咚"), new("beep:beep", "提示音：嗶嗶"), new("beep:rise", "提示音：上升三音")];
    private record Job(string Text, string VoiceId, int Rate, long At, bool Force);

    private static readonly string[] Roots = [@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices", @"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech\Voices"];
    private readonly BlockingCollection<Job> _queue = [];
    private readonly TaskCompletionSource<List<VoiceInfo>> _voices = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>電腦裡可用的語音（中文優先；沒有中文就列出全部）</summary>
    public Task<List<VoiceInfo>> Voices => _voices.Task;

    public Voice()
    {
        var t = new Thread(Run) { IsBackground = true, Name = "voice" };
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
    }

    public void Say(string text, string voiceId, int rate, bool force = false)
    {
        if (!_queue.IsAddingCompleted) _queue.Add(new(text, voiceId, rate, Environment.TickCount64, force));
    }

    /// <summary>用快捷鍵截圖後的提示音：讀到了、沒讀到。沒開語音提醒也會響</summary>
    public void Shot(bool ok) => Say("", ok ? "beep:dingdong" : "beep:beep", 0);

    private void Run()
    {
        object? sp = null;
        var tokens = new Dictionary<string, object>();
        try
        {
            sp = Activator.CreateInstance(Type.GetTypeFromProgID("SAPI.SpVoice", true)!);
            var all = new List<(VoiceInfo Info, bool Zh)>();
            foreach (var root in Roots)
            {
                try
                {
                    object cat = Activator.CreateInstance(Type.GetTypeFromProgID("SAPI.SpObjectTokenCategory", true)!)!;
                    Call(cat, "SetId", root, false);
                    object list = Call(cat, "EnumerateTokens")!;
                    int n = Convert.ToInt32(Get(list, "Count"));
                    for (int i = 0; i < n; i++)
                    {
                        object token = Call(list, "Item", i)!;
                        string id = (string)Get(token, "Id")!, name = (string)Call(token, "GetDescription", 0)!;
                        string lang = ""; try { lang = (string)Call(token, "GetAttribute", "Language")!; } catch { }
                        if (!tokens.TryAdd(id, token)) continue;
                        all.Add((new(id, name), lang.Split(';').Any(l => l.TrimStart('0').ToUpperInvariant() is "404" or "804" or "C04")));
                    }
                }
                catch { /* 這一類語音沒有安裝 */ }
            }
            var zh = all.Where(v => v.Zh).Select(v => v.Info).ToList();
            _voices.TrySetResult(zh.Count > 0 ? zh : all.Select(v => v.Info).ToList());
        }
        catch { _voices.TrySetResult([]); }

        foreach (var job in _queue.GetConsumingEnumerable())
        {
            if (!job.Force && Environment.TickCount64 - job.At > 5000) continue; // 排隊太久，已經過時
            try
            {
                if (job.VoiceId.StartsWith("beep") || sp == null || tokens.Count == 0) { PlayBeep(job.VoiceId); continue; } // 沒有語音就用提示音
                string id = tokens.ContainsKey(job.VoiceId) ? job.VoiceId : _voices.Task.Result.FirstOrDefault()?.Id ?? "";
                if (tokens.TryGetValue(id, out var token)) sp.GetType().InvokeMember("Voice", BindingFlags.PutRefDispProperty, null, sp, [token]);
                sp.GetType().InvokeMember("Rate", BindingFlags.SetProperty, null, sp, [job.Rate]);
                Call(sp, "Speak", job.Text, 16); // 16 = 純文字，不解讀標記
            }
            catch { System.Media.SystemSounds.Exclamation.Play(); }
        }
    }

    private static void PlayBeep(string id)
    {
        string file = (Beeps.FirstOrDefault(b => b.Id == id) ?? Beeps[0]).Id["beep:".Length..] + ".wav";
        using var s = typeof(Voice).Assembly.GetManifestResourceStream(file)!;
        using var p = new System.Media.SoundPlayer(s);
        p.PlaySync(); // 在語音的執行緒播，播完才輪到下一個
    }

    private static object? Call(object o, string name, params object[] args) => o.GetType().InvokeMember(name, BindingFlags.InvokeMethod, null, o, args);
    private static object? Get(object o, string name) => o.GetType().InvokeMember(name, BindingFlags.GetProperty, null, o, null);

    public void Dispose() => _queue.CompleteAdding();
}
