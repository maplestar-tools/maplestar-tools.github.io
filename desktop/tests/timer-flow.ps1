# 在真正的 Windows 上走一次「通用技能」開關：按計時右上角 → 設定跟著變 → 在設定改 → 計時跟著變
# 只在 GitHub 手動產生測試檔時執行
param([string]$Exe)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class M {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  public static void Click(int x, int y) { SetCursorPos(x, y); System.Threading.Thread.Sleep(200); mouse_event(2, 0, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(80); mouse_event(4, 0, 0, 0, IntPtr.Zero); }
}
'@
$cfg = "$env:APPDATA\MapleToolbox\config.json"; New-Item -ItemType Directory -Force (Split-Path $cfg) | Out-Null
# 通用 2 張、王 1 張，寬度設成比最小還窄：開著是兩排，關掉是一排
Set-Content $cfg '{"TimerWidth":252,"TimerX":100,"TimerY":300,"Player":[{"Name":"P1"},{"Name":"P2"}],"Bosses":[{"Name":"A","Skills":[{"Name":"S"}]}]}'
$app = Start-Process $Exe -PassThru
$AE = [Windows.Automation.AutomationElement]; $PC = [Windows.Automation.PropertyCondition]
function Find($from, $scope, $name) {
    $c = New-Object Windows.Automation.AndCondition (New-Object $PC $AE::NameProperty, $name), (New-Object $PC $AE::ProcessIdProperty, $app.Id)
    for ($i = 0; $i -lt 30; $i++) { $e = $from.FindFirst($scope, $c); if ($e) { return $e }; Start-Sleep -Milliseconds 500 }
    throw "找不到「$name」"
}
function Press($win, $name) { (Find $win "Descendants" $name).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 2 }
function Check($step, $on) {
    Start-Sleep 2
    $h = $timer.Current.BoundingRectangle.Height; $box = $check.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Current.ToggleState
    $saved = (Get-Content $cfg -Raw | ConvertFrom-Json).ShowPlayer
    Write-Host "$step：通用=$on，計時高度 $h，設定勾選 $box，存檔 $saved"
    if ($h -ne $(if ($on) { 296 } else { 166 }) -or "$box" -ne $(if ($on) { "On" } else { "Off" })) { throw "$step 後不一致" }
    if ($null -ne $saved -and $saved -ne $on) { throw "$step 後存檔不對" }
}
try {
    $main = $null
    for ($i = 0; $i -lt 30 -and !$main; $i++) { Start-Sleep 1; $app.Refresh(); if ($app.MainWindowHandle -ne 0) { $main = $AE::FromHandle($app.MainWindowHandle) } }
    Press $main "打王計時"; $timer = Find $AE::RootElement "Children" "打王計時"
    Press $main "設定"; $set = Find $AE::RootElement "Children" "設定"
    $check = Find $set "Descendants" "顯示通用技能"
    $r = $timer.Current.BoundingRectangle; Write-Host "計時：$r"
    if ($r.Width -ne 290) { throw "最小寬度不是 290" }
    Check "一開始" $true
    # 按鈕由右往左：× 22、設定 38、＋ 22、－ 22、重置 38、語音 38、通用 38
    $x = [int]($r.Right - 4 - 180 - 20); $y = [int]($r.Top + 14)
    [M]::Click($x, $y); Check "按計時的通用" $false
    [M]::Click($x, $y); Check "再按一次" $true
    $check.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle(); Check "在設定取消勾選" $false
}
finally { if (!$app.HasExited) { Stop-Process -Id $app.Id -Force } }
