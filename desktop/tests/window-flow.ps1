# 在真正的 Windows 上走一次「調整遊戲視窗」：開一個假的遊戲視窗 → 套用 32:9 → 量大小 → 再套用一次 → 還原
# 只在 GitHub 手動產生測試檔時執行
param([string]$Exe, [string]$Out = "capture-test")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class W {
  public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
'@
$fake = @'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form; $f.Text = "MapleStory Test"; $f.StartPosition = "Manual"; $f.Location = "40,40"; $f.ClientSize = "800,600"; $f.BackColor = "Red"; $f.Add_Resize({ Add-Content "OUTDIR/resize.txt" "x" })
[Windows.Forms.Application]::Run($f)
'@
Set-Content "$Out/fake2.ps1" $fake.Replace("OUTDIR", "$PWD/$Out")
$game = Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $Out/fake2.ps1" -PassThru
# 測試機預設 4:3，改成一般的寬螢幕，16:9 才會先碰到高度上限
if (Get-Command Set-DisplayResolution -ErrorAction SilentlyContinue) { Set-DisplayResolution -Width 1920 -Height 1080 -Force; Start-Sleep 2 }
Write-Host "螢幕：$([Windows.Forms.SystemInformation]::PrimaryMonitorSize)"
$dir = "$env:APPDATA\MapleToolbox"; New-Item -ItemType Directory -Force $dir | Out-Null
Set-Content "$dir\config.json" '{"Bosses":[{"Name":"A"}],"Game":{"Ratio":"32:9","PlaceTimer":true},"Zoom":1.15}'
Start-Sleep 5
$app = Start-Process $Exe -PassThru

$AE = [Windows.Automation.AutomationElement]; $PC = [Windows.Automation.PropertyCondition]
function Find($from, $scope, $name, $id) {
    $c = New-Object Windows.Automation.AndCondition (New-Object $PC $AE::NameProperty, $name), (New-Object $PC $AE::ProcessIdProperty, $id)
    for ($i = 0; $i -lt 30; $i++) { $e = $from.FindFirst($scope, $c); if ($e) { return $e }; Start-Sleep -Milliseconds 500 }
    throw "找不到「$name」"
}
function Press($win, $name) { (Find $win "Descendants" $name $app.Id).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 2 }
function State { $w = New-Object W+R; $c = New-Object W+R; [void][W]::GetWindowRect($h, [ref]$w); [void][W]::GetClientRect($h, [ref]$c); "$($c.Rt)x$($c.B) 最大化=$([W]::IsZoomed($h)) 外框=$($w.L),$($w.T),$($w.Rt),$($w.B)" }
function Shot($name) {
    $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
    $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0, 0, 0, 0, $bmp.Size); $bmp.Save("$PWD/$Out/$name.png"); $g.Dispose(); $bmp.Dispose()
}
try {
    $h = [IntPtr](Find $AE::RootElement "Children" "MapleStory Test" $game.Id).Current.NativeWindowHandle
    $before = State; Write-Host "原本：$before"
    $main = $null
    for ($i = 0; $i -lt 30 -and !$main; $i++) { Start-Sleep 1; $app.Refresh(); if ($app.MainWindowHandle -ne 0) { $main = $AE::FromHandle($app.MainWindowHandle) } }
    Press $main "調整遊戲視窗"
    $form = Find $AE::RootElement "Children" "調整遊戲視窗" $app.Id
    $work = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $want = "$($work.Width)x$([int][Math]::Round($work.Width * 9 / 32)) 最大化=True"
    Press $form "套用"; $one = State; Shot "w1-套用"; Write-Host "套用：$one（應該是 $want）"
    if (!$one.StartsWith($want)) { throw "大小不正確" }
    Press $form "最大"; Press $form "套用"; $two = State; Write-Host "再套用：$two"
    if ($two -ne $one) { throw "再套用一次結果不同" }
    # 連續按：遊戲視窗不能再變動，計時也不能越來越小
    $timer = Find $AE::RootElement "Children" "打王計時" $app.Id
    $n = @(Get-Content "$Out/resize.txt").Count; $size = $timer.Current.BoundingRectangle.ToString()
    $btn = (Find $form "Descendants" "套用" $app.Id).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
    1..10 | ForEach-Object { $btn.Invoke() }; Start-Sleep 2
    1..5 | ForEach-Object { $btn.Invoke(); Start-Sleep -Milliseconds 600 }
    $three = State; $n2 = @(Get-Content "$Out/resize.txt").Count; $size2 = $timer.Current.BoundingRectangle.ToString()
    Write-Host "連按後：$three，變動次數 $n → $n2，計時 $size → $size2"
    if ($three -ne $one -or $n2 -ne $n -or $size2 -ne $size) { throw "連續按套用時不穩定" }
    Press $form "還原"; $undo = State; Shot "w2-還原"; Write-Host "還原：$undo"
    if ($undo -ne $before) { throw "沒有還原成原本的樣子" }

    # 套用前是一般視窗或最大化，結果都要一樣。16:9 受高度限制，走一般視窗的方式
    foreach ($ratio in "32:9", "16:9") {
        $got = @()
        foreach ($cmd in 9, 3) {
            if (!$app.HasExited) { Stop-Process -Id $app.Id -Force; $app.WaitForExit() }
            Set-Content "$dir\config.json" ('{"Bosses":[{"Name":"A"}],"Game":{"Ratio":"' + $ratio + '","PlaceTimer":false}}')
            [void][W]::ShowWindow($h, 9); [void][W]::ShowWindow($h, $cmd); Start-Sleep 1
            $app = Start-Process $Exe -PassThru; $main = $null
            for ($i = 0; $i -lt 30 -and !$main; $i++) { Start-Sleep 1; $app.Refresh(); if ($app.MainWindowHandle -ne 0) { $main = $AE::FromHandle($app.MainWindowHandle) } }
            Press $main "調整遊戲視窗"
            $form = Find $AE::RootElement "Children" "調整遊戲視窗" $app.Id
            $start = State; $n = @(Get-Content "$Out/resize.txt").Count
            Press $form "套用"; $s = State; $got += $s; $n2 = @(Get-Content "$Out/resize.txt").Count
            Write-Host "$ratio 起點 $start → $s，變動 $($n2 - $n) 次"
            if ($cmd -eq 3 -and $s -like "*最大化=True*" -and $n2 - $n -ne 1) { throw "原本就最大化時，只應該改一次大小" }
            Press $form "還原"; $u = State; if ($u -ne $start) { throw "還原不正確：$u" }
        }
        Write-Host "$ratio 從一般視窗：$($got[0])；從最大化：$($got[1])"
        if ($ratio -eq "32:9" -and $got[1] -notlike "*最大化=True*") { throw "32:9 應該是最大化狀態" }
        if ($got[0] -ne $got[1]) { throw "$ratio 套用前是不是最大化，結果不一樣" }
    }

    # 快捷鍵（F7）：沒套用過不動；套用過就用上次的設定，重複按不變；F6 還原，而且不離開遊戲
    foreach ($case in @(@("false", 0, 0), @("true", 0, 0), @("true", 1000, 500))) {
        if (!$app.HasExited) { Stop-Process -Id $app.Id -Force; $app.WaitForExit() }
        $applied, $cw, $ch = $case
        Set-Content "$dir\config.json" ('{"Bosses":[{"Name":"A"}],"Keys":{"window":118,"restore":117},"Game":{"Exe":"powershell.exe","Title":"MapleStory Test","Ratio":"32:9","PlaceTimer":false,"Applied":' + $applied + ',"Width":' + $cw + ',"Height":' + $ch + '}}')
        [void][W]::ShowWindow($h, 9); Start-Sleep 1
        $app = Start-Process $Exe -PassThru; $main = $null
        for ($i = 0; $i -lt 30 -and !$main; $i++) { Start-Sleep 1; $app.Refresh(); if ($app.MainWindowHandle -ne 0) { $main = $AE::FromHandle($app.MainWindowHandle) } }
        [void](Find $main "Descendants" "調整遊戲視窗（F7）" $app.Id)
        [void](New-Object -ComObject WScript.Shell).AppActivate("MapleStory Test"); Start-Sleep 1
        if ([W]::GetForegroundWindow() -ne $h) { throw "測試沒有切到假遊戲" }
        $start = State; [Windows.Forms.SendKeys]::SendWait("{F7}"); Start-Sleep 3; $s = State
        Write-Host "快捷鍵 套用過=$applied 大小=${cw}x${ch}：$start → $s"
        if ($applied -eq "false") { if ($s -ne $start) { throw "沒套用過不應該動" }; continue }
        $goal = if ($cw) { "${cw}x${ch} 最大化=False" } else { $want }
        if (!$s.StartsWith($goal)) { throw "快捷鍵套用的大小不對，應該是 $goal" }
        if ([W]::GetForegroundWindow() -ne $h) { throw "套用後離開了遊戲" }
        [Windows.Forms.SendKeys]::SendWait("{F7}"); Start-Sleep 3; $u = State
        if ($u -ne $s) { throw "重複按套用結果不同：$u" }
        [Windows.Forms.SendKeys]::SendWait("{F6}"); Start-Sleep 3; $u = State
        if ($u -ne $start) { throw "沒有還原：$u" }
        if ([W]::GetForegroundWindow() -ne $h) { throw "還原後離開了遊戲" }
    }
    Write-Host "視窗快捷鍵：正常"

    # 自訂：寬和高各填各的，套用後記住；關掉再開還是同樣的數字，快捷鍵也用這個大小
    function Restart($json) {
        if (!$app.HasExited) { Stop-Process -Id $app.Id -Force; $app.WaitForExit() }
        if ($json) { Set-Content "$dir\config.json" $json }
        $script:app = Start-Process $Exe -PassThru; $script:main = $null
        for ($i = 0; $i -lt 30 -and !$script:main; $i++) { Start-Sleep 1; $script:app.Refresh(); if ($script:app.MainWindowHandle -ne 0) { $script:main = $AE::FromHandle($script:app.MainWindowHandle) } }
    }
    function Kind($type, $by) { @($form.FindAll("Descendants", (New-Object $PC $AE::ControlTypeProperty, $type))) | Sort-Object { $_.Current.BoundingRectangle.$by } }
    function Sizes { $e = Kind ([Windows.Automation.ControlType]::Edit) "X"; ($e | ForEach-Object { $_.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value }) -join "x" }
    function Fill($i, $text) { $e = @(Kind ([Windows.Automation.ControlType]::Edit) "X"); $e[$i].SetFocus(); Start-Sleep -Milliseconds 300; [Windows.Forms.SendKeys]::SendWait("^a$text{TAB}"); Start-Sleep 1 }
    function OpenForm { Press $main "調整遊戲視窗（F7）"; $script:form = Find $AE::RootElement "Children" "調整遊戲視窗" $app.Id }
    [void][W]::ShowWindow($h, 9); Start-Sleep 1; $start = State
    Restart '{"Bosses":[{"Name":"A"}],"Keys":{"window":118,"restore":117},"Game":{"Exe":"powershell.exe","Title":"MapleStory Test","Ratio":"24:9","PlaceTimer":false}}'
    OpenForm; Write-Host "24:9 最大：$(Sizes)"
    $combo = @(Kind ([Windows.Automation.ControlType]::ComboBox) "Y")[1]; $combo.SetFocus(); Start-Sleep -Milliseconds 300; [Windows.Forms.SendKeys]::SendWait("{END}"); Start-Sleep 1
    if ((Sizes) -ne "1920x720") { throw "換成自訂時數字不應該變：$(Sizes)" }
    Fill 1 "750"; Shot "w3-自訂"
    if ((Sizes) -ne "1920x750") { throw "改高度時寬度不應該變：$(Sizes)" }
    Press $form "套用"; $s = State; Write-Host "自訂 1920x750：$s"
    if (!$s.StartsWith("1920x750 最大化=True")) { throw "自訂大小不對" }
    Fill 1 "5000"; Press $form "套用"; if ((State) -ne $s) { throw "超過螢幕不應該套用：$(State)" }
    Start-Sleep 2; Restart $null; OpenForm
    if ((Sizes) -ne "1920x750") { throw "重開後沒有顯示上次的大小：$(Sizes)" }
    Fill 0 "1500"; if ((Sizes) -ne "1500x750") { throw "改寬度時高度不應該變：$(Sizes)" }
    Press $form "套用"; $s = State; Write-Host "自訂 1500x750：$s"
    if (!$s.StartsWith("1500x750 最大化=False")) { throw "自訂大小不對" }
    [void][W]::ShowWindow($h, 3); Start-Sleep 1
    [void](New-Object -ComObject WScript.Shell).AppActivate("MapleStory Test"); Start-Sleep 1
    [Windows.Forms.SendKeys]::SendWait("{F7}"); Start-Sleep 3
    if ((State) -ne $s) { throw "快捷鍵沒有用自訂大小：$(State)" }
    # 選回一般比例要恢復連動
    $combo = @(Kind ([Windows.Automation.ControlType]::ComboBox) "Y")[1]; $combo.SetFocus(); Start-Sleep -Milliseconds 300; [Windows.Forms.SendKeys]::SendWait("{HOME}"); Start-Sleep 1
    Fill 0 "1400"; if ((Sizes) -ne "1400x600") { throw "21:9 應該連動：$(Sizes)" }
    Write-Host "自訂大小：正常"
}
finally { foreach ($p in $app, $game) { if (!$p.HasExited) { Stop-Process -Id $p.Id -Force } } }
