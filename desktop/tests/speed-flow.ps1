# 在真正的 Windows 上走一次「技能測速」：假遊戲的 MP 數字固定時間變一次 → 在遊戲裡按快捷鍵 → 核對每秒幾次
# 只在 GitHub 手動產生測試檔時執行
param([string]$Exe, [string]$Out = "capture-test")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type -Namespace T -Name S -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();'

# 假遊戲：每 every 秒扣 MP，另外每 1.7 秒自動回復一次；every = 0 時不變
$fake = @'
param([double]$every)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form; $f.Text = "MapleStory Test"; $f.StartPosition = "Manual"; $f.Location = "40,40"; $f.ClientSize = "800,600"; $f.BackColor = "DimGray"
$l = New-Object Windows.Forms.Label; $l.SetBounds(100, 500, 160, 40); $l.BackColor = "Navy"; $l.ForeColor = "White"; $l.Font = New-Object Drawing.Font "Arial", 16; $f.Controls.Add($l)
$sw = [Diagnostics.Stopwatch]::StartNew()
$t = New-Object Windows.Forms.Timer; $t.Interval = 10
$t.add_Tick({
    $s = $sw.Elapsed.TotalSeconds; $mp = 30000
    if ($every -gt 0) { $mp = 30000 - 37 * [Math]::Floor($s / $every) + 25 * [Math]::Floor($s / 1.7) }
    $l.Text = "$mp"
})
$t.Start(); [Windows.Forms.Application]::Run($f)
'@
Set-Content "$Out/fake-mp.ps1" $fake
$dir = "$env:APPDATA\MapleToolbox"; New-Item -ItemType Directory -Force $dir | Out-Null
Set-Content "$dir\config.json" '{"Keys":{"speed":120},"Bosses":[{"Name":"A"}],"Game":{"MpBox":[0.125,0.83334,0.2,0.0666],"MpAspect":1.33333}}'

$app = Start-Process $Exe -PassThru
$AE = [Windows.Automation.AutomationElement]; $PC = [Windows.Automation.PropertyCondition]
function Find($from, $scope, $name) {
    $c = New-Object Windows.Automation.AndCondition (New-Object $PC $AE::NameProperty, $name), (New-Object $PC $AE::ProcessIdProperty, $app.Id)
    for ($i = 0; $i -lt 30; $i++) { $e = $from.FindFirst($scope, $c); if ($e) { return $e }; Start-Sleep -Milliseconds 500 }
    throw "找不到「$name」"
}
function Texts($win) { @($win.FindAll("Descendants", [Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }) }
function Shot($name) {
    $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
    $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0, 0, 0, 0, $bmp.Size); $bmp.Save("$PWD/$Out/$name.png"); $g.Dispose(); $bmp.Dispose()
}
$game = $null
try {
    $main = $null
    for ($i = 0; $i -lt 30 -and !$main; $i++) { Start-Sleep 1; $app.Refresh(); if ($app.MainWindowHandle -ne 0) { $main = $AE::FromHandle($app.MainWindowHandle) } }
    (Find $main "Descendants" "技能測速").GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    $win = Find $AE::RootElement "Children" "技能測速"
    foreach ($every in 0.6, 0.18, 0.0625, 0) {
        $game = Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $Out/fake-mp.ps1 $every" -PassThru
        Start-Sleep 5
        [void](New-Object -ComObject WScript.Shell).AppActivate("MapleStory Test"); Start-Sleep 1
        $fg = [T.S]::GetForegroundWindow()
        [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 8
        if ([T.S]::GetForegroundWindow() -ne $fg) { throw "測速後離開了遊戲" }
        $all = Texts $win; Shot "speed-$every"
        Write-Host "every=$every 視窗內容：$($all -join ' | ')"
        $r = $all | Where-Object { $_ -match '^每秒 ([\d.]+) 次$' } | Select-Object -First 1
        if ($every -eq 0) {
            if ($r) { throw "MP 沒變卻有結果" }
            if (!($all -like "*沒有變化*")) { throw "沒有說明原因" }
        }
        else {
            if (!$r) { throw "沒有測出結果" }
            $got = [double]($r -replace '[^\d.]', '')
            if ([Math]::Abs($got * $every - 1) -gt 0.03) { throw "速度不對：$got，應該是 $(1 / $every)" }
        }
        Stop-Process -Id $game.Id -Force; Start-Sleep 1
    }
    # 框選視窗打得開，按鈕是「確定」
    (Find $win "Descendants" "框選 MP 數字").GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 3; Shot "speed-pick"
    [void](Find (Find $AE::RootElement "Descendants" "確定") "Subtree" "確定")
    if ($app.HasExited) { throw "程式結束了" }
    Write-Host "技能測速：正常"
}
finally { foreach ($p in $app, $game) { if ($p -and !$p.HasExited) { Stop-Process -Id $p.Id -Force } } }
