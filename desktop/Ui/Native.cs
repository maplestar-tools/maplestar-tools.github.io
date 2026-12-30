using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using MapleToolbox.Core;

namespace MapleToolbox.Ui;

/// <summary>用到的 Windows API。只有讀按鍵狀態、列出與移動視窗、使用者按下時截視窗畫面，不讀取遊戲的資料，也不會送出按鍵</summary>
internal static partial class Native
{
    // ----- 按鍵狀態 -----
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int vk);
    /// <summary>這個鍵現在按著，或上次查詢之後按過</summary>
    public static bool KeyPressed(int vk) => (GetAsyncKeyState(vk) & 0x8001) != 0;

    // ----- 計時精準度（技能測速時用） -----
    [DllImport("winmm.dll")] private static extern uint timeBeginPeriod(uint ms);
    [DllImport("winmm.dll")] private static extern uint timeEndPeriod(uint ms);
    public static void FineTimer(bool on) { if (on) _ = timeBeginPeriod(1); else _ = timeEndPeriod(1); }

    // ----- 視窗 -----
    private delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] private static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int ht, uint flags);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
    [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
    [DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageNameW(IntPtr h, uint flags, StringBuilder s, ref int n);

    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int L, T, R, B; public readonly Rc ToRc() => new(L, T, R, B); }
    [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] private struct SIZE { public int W, H; }

    /// <summary>目前最上層的視窗是不是這個程式自己（在設定或網頁裡打字時不觸發快捷鍵）</summary>
    public static bool ForegroundIsMe()
    {
        GetWindowThreadProcessId(GetForegroundWindow(), out uint pid);
        return pid == (uint)Environment.ProcessId;
    }

    /// <summary>目前最上層的視窗是哪個程式；查不到回傳空白</summary>
    public static string ForegroundExe() { GetWindowThreadProcessId(GetForegroundWindow(), out uint pid); return ExeName(pid); }

    public record WindowInfo(IntPtr Handle, string Title, string Exe)
    {
        public override string ToString() => Exe == "" ? Title : $"{Title}（{Exe}）";
    }

    /// <summary>目前開著、看得到的程式視窗（不含這個程式）</summary>
    public static List<WindowInfo> ListWindows()
    {
        var list = new List<WindowInfo>();
        EnumWindows((h, _) =>
        {
            if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero || (GetWindowLong(h, -20) & 0x80) != 0) return true;
            if (DwmGetWindowAttribute(h, 14, out int cloaked, 4) == 0 && cloaked != 0) return true; // 背景中隱藏的視窗
            var sb = new StringBuilder(512);
            GetWindowTextW(h, sb, sb.Capacity);
            GetWindowThreadProcessId(h, out uint pid);
            if (sb.Length > 0 && pid != (uint)Environment.ProcessId) list.Add(new(h, sb.ToString(), ExeName(pid)));
            return true;
        }, IntPtr.Zero);
        return list;
    }

    /// <summary>從清單找遊戲：優先選上次的程式，再找標題像遊戲的</summary>
    public static WindowInfo? FindGame(List<WindowInfo> list, GameWindowConfig g) =>
        list.FirstOrDefault(w => g.Exe != "" && w.Exe == g.Exe && w.Title == g.Title) ?? list.FirstOrDefault(w => g.Exe != "" && w.Exe == g.Exe)
        ?? list.FirstOrDefault(w => (w.Title.Contains("MapleStory", StringComparison.OrdinalIgnoreCase) || w.Title.Contains("楓星")) && !w.Title.Contains("工具箱")); // 用瀏覽器開的工具箱不是遊戲

    // ----- 截圖 -----
    [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    public static bool IsMinimized(IntPtr h) => IsIconic(h);
    public static bool IsForeground(IntPtr h) => GetForegroundWindow() == h;

    /// <summary>截視窗的內容（不含標題列），被其他視窗擋住也可以；失敗回傳 null</summary>
    public static Bitmap? CaptureWindow(IntPtr h)
    {
        var c = Geometry(h).Client;
        if (c.W < 1 || c.H < 1) return null;
        var bmp = new Bitmap(c.W, c.H, System.Drawing.Imaging.PixelFormat.Format32bppRgb);
        bool ok;
        using (var g = Graphics.FromImage(bmp))
        {
            var dc = g.GetHdc();
            try { ok = PrintWindow(h, dc, 3); } // 只要遊戲畫面，且包含顯示卡畫的內容
            finally { g.ReleaseHdc(dc); }
        }
        if (ok) return bmp;
        bmp.Dispose(); return null;
    }

    /// <summary>從螢幕上截遊戲所在的位置（遊戲要在最上層）</summary>
    public static Bitmap? CaptureScreen(IntPtr h)
    {
        var c = Geometry(h).Client;
        if (c.W < 1 || c.H < 1) return null;
        var bmp = new Bitmap(c.W, c.H, System.Drawing.Imaging.PixelFormat.Format32bppRgb);
        using var g = Graphics.FromImage(bmp);
        g.CopyFromScreen(c.L, c.T, 0, 0, bmp.Size);
        return bmp;
    }

    private static string ExeName(uint pid)
    {
        var p = OpenProcess(0x1000, false, pid); // 只查詢檔名
        if (p == IntPtr.Zero) return "";
        try
        {
            var sb = new StringBuilder(1024); int n = sb.Capacity;
            return QueryFullProcessImageNameW(p, 0, sb, ref n) ? Path.GetFileName(sb.ToString()) : "";
        }
        finally { CloseHandle(p); }
    }

    /// <summary>外框（含看不見的邊）、看得到的外框、遊戲畫面</summary>
    public static (Rc Win, Rc Vis, Rc Client) Geometry(IntPtr h)
    {
        GetWindowRect(h, out var w);
        GetClientRect(h, out var c);
        var p = new POINT(); ClientToScreen(h, ref p);
        var vis = DwmGetWindowAttribute(h, 9, out RECT v, 16) == 0 && v.R > v.L ? v.ToRc() : w.ToRc();
        return (w.ToRc(), vis, new Rc(p.X, p.Y, p.X + c.R, p.Y + c.B));
    }

    [StructLayout(LayoutKind.Sequential)] private struct PLACEMENT { public int Length, Flags, Show; public POINT Min, Max; public RECT Normal; }
    [DllImport("user32.dll")] private static extern bool GetWindowPlacement(IntPtr h, ref PLACEMENT p);

    /// <summary>取消最大化後會回到的位置與大小，不用真的把視窗還原就能知道</summary>
    public static Rc NormalRect(IntPtr h)
    {
        var p = new PLACEMENT { Length = Marshal.SizeOf<PLACEMENT>() };
        if (!GetWindowPlacement(h, ref p)) return Geometry(h).Win;
        // 這個座標從工作區算起，工作列在上面或左邊時要補回來
        var s = Screen.FromHandle(h); int dx = s.WorkingArea.Left - s.Bounds.Left, dy = s.WorkingArea.Top - s.Bounds.Top;
        return new Rc(p.Normal.L + dx, p.Normal.T + dy, p.Normal.R + dx, p.Normal.B + dy);
    }

    public static bool IsMaximized(IntPtr h) => IsZoomed(h);
    public static void RestoreWindow(IntPtr h) { if (IsZoomed(h) || IsIconic(h)) ShowWindow(h, 9); }
    public static void RestoreIfMinimized(IntPtr h) { if (IsIconic(h)) ShowWindow(h, 9); }
    public static void MaximizeWindow(IntPtr h) => ShowWindow(h, 3);

    public static void MoveWindow(IntPtr h, Rc r)
    {
        if (!SetWindowPos(h, IntPtr.Zero, r.L, r.T, r.W, r.H, 0x0004 | 0x0010 | 0x0200))
            throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    // ----- 半透明視窗 -----
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, ref POINT pos, ref SIZE size, IntPtr src, ref POINT srcPos, int key, ref BLEND b, int flags);
    [DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] private static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] private static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr o);
    [StructLayout(LayoutKind.Sequential, Pack = 1)] private struct BLEND { public byte Op, Flags, Alpha, Format; }

    /// <summary>把整張圖（含透明度）貼成視窗的樣子；完全透明的地方滑鼠會點到後面的遊戲</summary>
    public static void SetLayeredBitmap(IntPtr h, Bitmap bmp, Point at)
    {
        IntPtr screen = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(screen), hbmp = bmp.GetHbitmap(Color.FromArgb(0)), old = SelectObject(mem, hbmp);
        try
        {
            var pos = new POINT { X = at.X, Y = at.Y }; var zero = new POINT();
            var size = new SIZE { W = bmp.Width, H = bmp.Height };
            var blend = new BLEND { Alpha = 255, Format = 1 };
            UpdateLayeredWindow(h, screen, ref pos, ref size, mem, ref zero, 0, ref blend, 2);
        }
        finally { SelectObject(mem, old); DeleteObject(hbmp); DeleteDC(mem); ReleaseDC(IntPtr.Zero, screen); }
    }
}
