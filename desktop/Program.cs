using MapleToolbox.Ui;

namespace MapleToolbox;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        // 只開一份，避免兩份程式互相蓋掉設定
        using var mutex = new Mutex(true, "MapleToolbox.SingleInstance", out bool first);
        // 更新後重開（--wait）：等舊的那份結束，最多 20 秒
        if (!first && args.Contains("--wait"))
            try { first = mutex.WaitOne(TimeSpan.FromSeconds(20)); } catch (AbandonedMutexException) { first = true; }
        ApplicationConfiguration.Initialize();
        if (!first) { MessageBox.Show("楓星工具箱已經開著了。\n找不到視窗的話，請看右下角的圖示，按右鍵選「開啟工具箱」。", "楓星工具箱"); return; }
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => MessageBox.Show("發生錯誤，請把這個畫面截圖回報：\n\n" + e.Exception, "楓星工具箱");
        Application.Run(new App(args));
    }
}
