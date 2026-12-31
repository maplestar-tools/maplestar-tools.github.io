# 在真正的 Windows 上走一次「技能測速」：假遊戲的 MP 數字固定時間變一次 → 在遊戲裡按快捷鍵 → 核對每秒幾次
# 只在 GitHub 手動產生測試檔時執行
param([string]$Exe, [string]$Out = "capture-test")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
Add-Type -Namespace T -Name S -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, int[] r); [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);'

# 假遊戲：每 every 秒扣 MP，另外每 1.7 秒自動回復一次；every = 0 時不變
$fake = @'
param([double]$every, [string]$log, [double]$cast)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form; $f.Text = "MapleStory Test"; $f.StartPosition = "Manual"; $f.Location = "40,40"; $f.ClientSize = "800,600"; $f.BackColor = "DimGray"
$l = New-Object Windows.Forms.Label; $l.SetBounds(100, 500, 160, 40); $l.BackColor = "Navy"; $l.ForeColor = "White"; $l.Font = New-Object Drawing.Font "Arial", 16; $f.Controls.Add($l)
$sw = [Diagnostics.Stopwatch]::StartNew()
$t = New-Object Windows.Forms.Timer; $t.Interval = 10
$regen = if ($every -gt 0.7) { 4 } else { 1.7 } # 慢的技能用遊戲實際的 4 秒，1.7 秒時三分之一都是回復，分不出來是正常的
$script:old = -1; $script:times = New-Object Collections.Generic.List[string]
$t.add_Tick({
    $s = $sw.Elapsed.TotalSeconds; $mp = 30000
    if ($every -gt 0) { $mp = 30000 - 37 * [Math]::Floor($s / $every) + 25 * [Math]::Floor($s / $regen) }
    # 測施放時間：第 7 秒放冷卻技能，隔 cast 秒接上主要技能
    if ($cast -gt 0) { $mp = 30000; if ($s -ge 7) { $mp -= 450 }; if ($s -ge 7 + $cast) { $mp -= 37 * (1 + [Math]::Floor(($s - 7 - $cast) / $every)) } }
    if ($mp -ne $script:old) {
        $script:old = $mp; $l.Text = "$mp"; $l.Refresh(); $script:times.Add($sw.Elapsed.TotalSeconds.ToString("0.000"))
        if ($s -gt 17 -and $log) { [IO.File]::WriteAllLines($log, $script:times); $script:log = "" } # 測完才寫，不影響速度
    }
})
$t.Start(); [Windows.Forms.Application]::Run($f)
'@
Set-Content "$Out/fake-mp.ps1" $fake
$dir = "$env:APPDATA\MapleToolbox"; New-Item -ItemType Directory -Force $dir | Out-Null
Set-Content "$dir\config.json" '{"Bosses":[{"Name":"A"}]}'

# 只跑這個測試時，前面沒有 capture-flow.ps1 幫忙開除錯埠，所以自己開
$key = "HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments"
New-Item -Force $key | Out-Null; Set-ItemProperty $key "MapleToolbox.exe" "--remote-debugging-port=9222 --remote-allow-origins=*"
Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 2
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
# 在網頁裡執行程式（和 capture-flow.ps1 一樣）
$script:id = 0
function Js($code) {
    $script:id++
    $msg = @{ id = $script:id; method = "Runtime.evaluate"; params = @{ expression = $code; returnByValue = $true } } | ConvertTo-Json -Depth 5 -Compress
    $ct = [Threading.CancellationTokenSource]::new(15000).Token
    $ws.SendAsync([ArraySegment[byte]][Text.Encoding]::UTF8.GetBytes($msg), [Net.WebSockets.WebSocketMessageType]::Text, $true, $ct).Wait()
    $buf = New-Object byte[] 65536; $sb = New-Object Text.StringBuilder
    do { $r = $ws.ReceiveAsync([ArraySegment[byte]]$buf, $ct).Result; [void]$sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $r.Count)) } until ($r.EndOfMessage)
    ($sb.ToString() | ConvertFrom-Json).result.result.value
}
# 等主視窗和網頁都好，接上除錯埠
function OpenApp {
    $script:main = $null
    for ($i = 0; $i -lt 30 -and !$main; $i++) { Start-Sleep 1; $app.Refresh(); if ($app.MainWindowHandle -ne 0) { $script:main = $AE::FromHandle($app.MainWindowHandle) } }
    $page = $null
    for ($i = 0; $i -lt 25 -and !$page; $i++) { Start-Sleep 1; try { $page = (Invoke-RestMethod http://127.0.0.1:9222/json) | Where-Object { $_.type -eq "page" -and $_.url -like "https://maplestar-tools.github.io/*" } | Select-Object -First 1 } catch { } }
    if (!$page) { throw "網站沒有載入" }
    $script:ws = [Net.WebSockets.ClientWebSocket]::new(); $ws.ConnectAsync($page.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait(); Start-Sleep 3
    Js "window.__speed = []; window.addEventListener('skill-speed', e => { if (e.detail.rate) window.__speed.push(e.detail.rate); else if (e.detail.sec) window.__sec = e.detail.sec; else window.__fail = e.detail.error; }); 0" | Out-Null
}
$game = $null
try {
    OpenApp
    # 網頁按「測速」：什麼都還沒設定時，先框選 MP，框好接著問快捷鍵
    $game = Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $Out/fake-mp.ps1 0" -PassThru; Start-Sleep 5
    [void](New-Object -ComObject WScript.Shell).AppActivate($app.Id); Start-Sleep 1
    Js "window.skillSpeed.open(false); 0" | Out-Null; Start-Sleep 4; Shot "setup-1"
    $r = New-Object int[] 4; [void][T.S]::GetWindowRect([T.S]::GetForegroundWindow(), $r)
    $cx = [int](($r[0] + $r[2]) / 2); $cy = [int](($r[1] + $r[3]) / 2)
    [Windows.Forms.Cursor]::Position = "$($cx - 200),$($cy - 60)"; Start-Sleep -Milliseconds 300; [T.S]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 300
    [Windows.Forms.Cursor]::Position = "$($cx + 200),$($cy + 60)"; Start-Sleep -Milliseconds 300; [T.S]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero); Start-Sleep 1
    [Windows.Forms.SendKeys]::SendWait("{ENTER}"); Start-Sleep 2; Shot "setup-2"
    [void](Find $AE::RootElement "Descendants" "設定快捷鍵")
    [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 3
    $k = Js "window.skillSpeed.key"; Write-Host "第一次按測速：快捷鍵 $k"; if ($k -ne "F9") { throw "框選和快捷鍵沒有一步一步設好" }
    $saved = Get-Content "$dir\config.json" -Raw | ConvertFrom-Json; if (!$saved.Game.MpBox) { throw "MP 的框沒有存" }
    Stop-Process -Id $game.Id -Force
    # 上面是隨便框的，換成剛好框住假遊戲 MP 的設定，重開再測
    Stop-Process -Id $app.Id -Force; Start-Sleep 2
    Set-Content "$dir\config.json" '{"Keys":{"speed":120},"Bosses":[{"Name":"A"}],"Game":{"MpBox":[0.125,0.83334,0.2,0.0666],"MpAspect":1.33333}}'
    Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 2
    $app = Start-Process $Exe -PassThru; OpenApp
    # 測速視窗沒開時看停在哪一頁：首頁不測，裝備計算才測（再按一次停止，網頁會收到原因）
    $game = Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $Out/fake-mp.ps1 0" -PassThru; Start-Sleep 5
    [void](New-Object -ComObject WScript.Shell).AppActivate("MapleStory Test"); Start-Sleep 1
    foreach ($tab in "home", "equip") {
        Js "window.__fail = ''; document.getElementById('btn-tab-$tab').click(); 0" | Out-Null
        [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 2; [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 2
        $why = Js "window.__fail || ''"; Write-Host "停在 $tab 按快捷鍵：$why"
        if (($why -like "*已停止*") -ne ($tab -eq "equip")) { throw "停在 $tab 時按快捷鍵的動作不對" }
    }
    Stop-Process -Id $game.Id -Force; Start-Sleep 1
    (Find $main "Descendants" "技能測速").GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    $win = Find $AE::RootElement "Children" "技能測速"
    foreach ($every in 0.6, 0.18, 0.12, 0.81, 0.0625, 0) {
        $game = Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $Out/fake-mp.ps1 $every $PWD/$Out/times.txt" -PassThru
        Start-Sleep 5
        [void](New-Object -ComObject WScript.Shell).AppActivate("MapleStory Test"); Start-Sleep 1
        $fg = [T.S]::GetForegroundWindow()
        [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 13
        if ([T.S]::GetForegroundWindow() -ne $fg) { throw "測速後離開了遊戲" }
        $all = Texts $win; Shot "speed-$every"
        Write-Host "every=$every 視窗內容：$($all -join ' | ')"
        # 印出詳細資料，和假遊戲自己記的時間對照，失敗時才知道是哪一邊的問題
        (Find $win "Descendants" "複製詳細資料").GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 1
        Write-Host "詳細資料：$([Windows.Forms.Clipboard]::GetText())"
        if (Test-Path "$Out/times.txt") { Write-Host "假遊戲改變的時間：$((Get-Content "$Out/times.txt") -join ' ')"; Remove-Item "$Out/times.txt" }
        $r = $all | Where-Object { $_ -match '^每秒 ([\d.]+) 次$' } | Select-Object -First 1
        if ($every -eq 0) {
            if ($r) { throw "MP 沒變卻有結果" }
            if (!($all -like "*沒有變化*")) { throw "沒有說明原因" }
        }
        else {
            # 遊戲最快的技能約每秒 8 次（0.12 秒）。每秒 16 次在 GitHub 的電腦上每次不到 3 張畫面，可以說不能確定，但不能給錯的數字
            if (!$r -and $every -lt 0.1 -and ($all -like "*不能確定*")) { Write-Host "每秒 16 次：不能確定（可以接受）"; Stop-Process -Id $game.Id -Force; Start-Sleep 1; continue }
            if (!$r) { throw "沒有測出結果" }
            $got = [double]($r -replace '[^\d.]', '')
            if ([Math]::Abs($got * $every - 1) -gt 0.03) { throw "速度不對：$got，應該是 $(1 / $every)" }
        }
        Stop-Process -Id $game.Id -Force; Start-Sleep 1
    }
    # 測到的結果要送到網頁（裝備計算的 DPM 估算會用）
    $rates = Js "(window.__speed || []).join(',')"; Write-Host "網頁收到的測速：$rates（應該是 1.67,5.56,8.33 開頭）"
    if (($rates -split ',' | Select-Object -First 3 | ForEach-Object { ([double]$_).ToString("0.00") }) -join ',' -ne "1.67,5.56,8.33") { throw "測速結果沒有送到網頁" }
    if ((Js "window.__fail || ''") -notlike "*沒有變化*") { throw "測不到的原因沒有送到網頁" }
    if (!(Js "window.skillSpeed && window.skillSpeed.key")) { throw "網頁不知道測速的快捷鍵" }
    # 測到一半再按一次要馬上停，之後還能重新測（MP 不變，不停的話要看滿 10 秒）
    $game = Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $Out/fake-mp.ps1 0" -PassThru; Start-Sleep 5
    [void](New-Object -ComObject WScript.Shell).AppActivate("MapleStory Test"); Start-Sleep 1
    foreach ($n in 1, 2) {
        [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 2
        if (!((Texts $win) -like "*測速中*")) { throw "第 $n 次沒有開始測" }
        [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 2
        if (!((Texts $win) -like "*已停止*")) { throw "第 $n 次再按一次沒有停止" }
    }
    Write-Host "再按一次停止：正常"; Stop-Process -Id $game.Id -Force; Start-Sleep 1
    # 放一下的冷卻技能要多久
    (Find $win "Descendants" "改測「放一下的冷卻技能」要多久") | Out-Null
    # 從網頁按「測速」要自動換成測放一次幾秒，不用自己打勾
    Js "window.skillSpeed.open(true); 0" | Out-Null; Start-Sleep 2
    if ((Find $win "Descendants" "改測「放一下的冷卻技能」要多久").GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Current.ToggleState -ne "On") { throw "沒有換成測放一次幾秒" }
    foreach ($cast in 0.72, 0.4) {
        $game = Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $Out/fake-mp.ps1 0.18 $PWD/$Out/times.txt $cast" -PassThru
        Start-Sleep 5
        [void](New-Object -ComObject WScript.Shell).AppActivate("MapleStory Test"); Start-Sleep 1
        [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 16
        $all = Texts $win; Shot "speed-cast-$cast"; Write-Host "cast=$cast 視窗內容：$($all -join ' | ')"
        (Find $win "Descendants" "複製詳細資料").GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 1
        Write-Host "詳細資料：$([Windows.Forms.Clipboard]::GetText())"
        $r = $all | Where-Object { $_ -match '^施放 ([\d.]+) 秒$' } | Select-Object -First 1
        if (!$r) { throw "沒有測出施放時間" }
        if ([Math]::Abs([double]($r -replace '[^\d.]', '') - $cast) -gt 0.051) { throw "施放時間不對：$r，應該是 $cast" }
        $sec = Js "window.__sec || 0"; Write-Host "網頁收到放一次 $sec 秒"; if ([Math]::Abs([double]$sec - $cast) -gt 0.051) { throw "放一次幾秒沒有送到網頁" }
        Stop-Process -Id $game.Id -Force; Start-Sleep 1
    }
    # 框選視窗打得開，按鈕是「確定」
    (Find $win "Descendants" "框選 MP").GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep 3; Shot "speed-pick"
    [void](Find (Find $AE::RootElement "Descendants" "確定") "Subtree" "確定")
    if ($app.HasExited) { throw "程式結束了" }
    Write-Host "技能測速：正常"
}
finally { foreach ($p in $app, $game) { if ($p -and !$p.HasExited) { Stop-Process -Id $p.Id -Force } } }
