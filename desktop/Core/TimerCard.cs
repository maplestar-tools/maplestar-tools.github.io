namespace MapleToolbox.Core;

/// <summary>一張卡片的執行狀態。時間由外面傳入（秒），方便測試，也不會因為畫面卡住而走慢</summary>
public class TimerCard(Skill skill)
{
    public Skill Skill { get; set; } = skill;
    public int Count { get; private set; }
    private double? _end;       // 倒數結束的時間；null = READY
    private double _total;      // 這次倒數的總秒數（倒數中改秒數不影響這一次）
    private bool _spoken;

    public bool Running => _end != null;
    public bool Full => Skill.IsCounter && Count >= Skill.Value;

    public double Remaining(double now) => _end is { } e ? Math.Max(0, e - now) : 0;
    public int DisplaySeconds(double now) => (int)Math.Ceiling(Remaining(now) - 1e-6);
    /// <summary>圓環剩下的比例 0～1</summary>
    public double Fraction(double now) => Skill.IsCounter
        ? Math.Min(1, (double)Count / Skill.Value)
        : Running ? Remaining(now) / _total : 1;

    /// <summary>圓環最少要畫幾度。實測 0.002～0.05 度的弧線 Windows 會畫不出來並丟例外（倒數剛好快歸零時）</summary>
    public const double MinSweep = 0.5;
    /// <summary>圓環要畫的角度；太短就回傳 0，不畫</summary>
    public double Sweep(double now) => Fraction(now) * 360 is var a && a >= MinSweep ? Math.Min(a, 360) : 0;

    /// <summary>點一下：READY 才開始倒數；計次卡 +1（計滿後再點從 1 開始）</summary>
    public void Click(double now)
    {
        if (Skill.IsCounter) Count = Full ? 1 : Count + 1;
        else if (!Running) Start(now);
    }

    /// <summary>點兩下：倒數中也直接重新倒數</summary>
    public void Restart(double now) { if (!Skill.IsCounter) Start(now); }

    /// <summary>按快捷鍵：倒數中再按就重新倒數；計次卡 +1</summary>
    public void Hotkey(double now) { if (Skill.IsCounter) Click(now); else Start(now); }

    public void Reset() { _end = null; Count = 0; _spoken = false; }

    private void Start(double now) { _total = Skill.Value; _end = now + _total; _spoken = false; }

    /// <summary>推進時間。回傳這次要念的文字（沒有就是 null）</summary>
    public string? Tick(double now, int defaultLead)
    {
        if (_end is not { } end) return null;
        string? say = null;
        int lead = Skill.VoiceLead ?? defaultLead;
        // 秒數比提前秒數還短時，改成結束時念，不要一開始就念
        if (lead >= _total) lead = 0;
        if (Skill.Voice && !_spoken && end - now <= lead)
        {
            _spoken = true;
            say = !string.IsNullOrWhiteSpace(Skill.VoiceText) ? Skill.VoiceText.Trim() : Skill.Name + (lead > 0 ? "快好了" : "好了");
        }
        if (now >= end)
        {
            if (Skill.Loop)
            {
                // 從原本的結束時間接著算，才不會越來越慢；電腦睡眠後醒來落後太多就從現在開始
                _total = Skill.Value;
                _end = now - end < _total ? end + _total : now + _total;
                _spoken = false;
            }
            else _end = null;
        }
        return say;
    }
}
