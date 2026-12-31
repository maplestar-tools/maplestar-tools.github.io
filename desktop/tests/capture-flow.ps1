# 在真正的 Windows 上走一次「截遊戲畫面」：開一個假的遊戲視窗 → 網頁按鈕 → 框選視窗 → 圖片交回網頁
# 只在 GitHub 手動產生測試檔時執行。圖片在網頁端攔下來，不會送去辨識，也不會寫入資料
param([string]$Exe, [string]$Out = "capture-test")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

# 假遊戲：左半紅、右半藍，另一個程式開的，之後會被主視窗蓋住
$fake = @'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form; $f.Text = "MapleStory Test"; $f.StartPosition = "Manual"; $f.Location = "40,40"; $f.ClientSize = "800,600"; $f.BackColor = "Red"
$p = New-Object Windows.Forms.Panel; $p.Dock = "Right"; $p.Width = 400; $p.BackColor = "Blue"; $f.Controls.Add($p)
[Windows.Forms.Application]::Run($f)
'@
Set-Content "$Out/fake.ps1" $fake
$game = Start-Process powershell -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File $Out/fake.ps1" -PassThru
Start-Sleep 5

# 先存好上次框的範圍：畫面右半的上半部，應該整塊是藍色
$dir = "$env:APPDATA\MapleToolbox"; New-Item -ItemType Directory -Force $dir | Out-Null
Set-Content "$dir\config.json" '{"Keys":{"meter":120,"sale":119,"timer":118,"ruler":117,"reset":116},"Bosses":[{"Name":"A"}],"Game":{"SaleBox":[0.5,0,0.5,0.5]}}'
# 開除錯埠來操作網頁。用系統管理員執行時環境變數沒有作用，要寫在登錄檔；前一步留下的 WebView2 也要先關掉
$key = "HKLM:\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments"
New-Item -Force $key | Out-Null; Set-ItemProperty $key "MapleToolbox.exe" "--remote-debugging-port=9222 --remote-allow-origins=*"
Get-Process msedgewebview2 -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 2
$app = Start-Process $Exe -PassThru

function Shot($name) {
    $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
    $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen(0, 0, 0, 0, $bmp.Size); $bmp.Save("$PWD/$Out/$name.png"); $g.Dispose(); $bmp.Dispose()
}
$script:id = 0
function Js($code) {
    $script:id++
    $msg = @{ id = $script:id; method = "Runtime.evaluate"; params = @{ expression = $code; returnByValue = $true; awaitPromise = $true } } | ConvertTo-Json -Depth 5 -Compress
    $ct = [Threading.CancellationTokenSource]::new(15000).Token
    $ws.SendAsync([ArraySegment[byte]][Text.Encoding]::UTF8.GetBytes($msg), [Net.WebSockets.WebSocketMessageType]::Text, $true, $ct).Wait()
    $buf = New-Object byte[] 65536; $sb = New-Object Text.StringBuilder
    do { $r = $ws.ReceiveAsync([ArraySegment[byte]]$buf, $ct).Result; [void]$sb.Append([Text.Encoding]::UTF8.GetString($buf, 0, $r.Count)) } until ($r.EndOfMessage)
    $o = $sb.ToString() | ConvertFrom-Json
    if ($o.result.exceptionDetails) { throw "網頁錯誤：$($o.result.exceptionDetails | ConvertTo-Json -Depth 6)" }
    $o.result.result.value
}

try {
    $page = $null
    for ($i = 0; $i -lt 25 -and !$page; $i++) {
        Start-Sleep 1
        try { $page = (Invoke-RestMethod http://127.0.0.1:9222/json) | Where-Object { $_.type -eq "page" -and $_.url -like "https://maplestar-tools.github.io/*" } | Select-Object -First 1 } catch { $why = $_ }
    }
    if (!$page) {
        # 分得出來是沒裝 WebView2、沒開除錯埠，還是網站沒開
        Write-Host "連線錯誤：$why"
        $app.Refresh(); Write-Host "程式還在：$(!$app.HasExited)，標題：$($app.MainWindowTitle)"
        Write-Host "WebView2 版本：$((Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue).pv)"
        Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Select-Object -First 1 | ForEach-Object { Write-Host "命令列：$($_.CommandLine)" }
        try { Invoke-RestMethod http://127.0.0.1:9222/json | ForEach-Object { Write-Host "頁面：$($_.type) $($_.url)" } } catch { }
        throw "網站沒有載入"
    }
    $ws = [Net.WebSockets.ClientWebSocket]::new()
    $ws.ConnectAsync($page.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
    Start-Sleep 3
    if (!(Js "!!document.getElementById('btn-capture-drops') && !!document.getElementById('btn-capture-pick')")) { throw "團隊分紅沒有「截遊戲畫面」按鈕" }
    # 攔下貼上事件，量圖片的大小和顏色
    Js @'
window.addEventListener('paste', async e => { e.stopImmediatePropagation(); e.preventDefault();
  const bmp = await createImageBitmap(e.clipboardData.files[0]), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const x = c.getContext('2d'); x.drawImage(bmp, 0, 0); window.__got = [bmp.width, bmp.height, ...x.getImageData(20, 20, 1, 1).data].join(','); }, true);
document.getElementById('btn-tab-money').click(); const b = document.getElementById('btn-capture-drops'); b.disabled = false; b.scrollIntoView({ block: 'center' }); 0
'@ | Out-Null
    Start-Sleep 1; Shot "1-網頁"
    Js "document.getElementById('btn-capture-drops').click(); 0" | Out-Null
    Start-Sleep 5; Shot "2-框選"
    [Windows.Forms.SendKeys]::SendWait("{ENTER}")
    Start-Sleep 3; Shot "3-送出後"
    $got = Js "window.__got || ''"
    Write-Host "網頁收到：$got（應該是 400,300,0,0,255,255）"
    if ($got -ne "400,300,0,0,255,255") { throw "截圖不正確" }

    # 第二次不用框選，要直接收到一樣的圖，而且沒有跳出視窗
    Js "window.__got = ''; document.getElementById('btn-capture-drops').click(); 0" | Out-Null
    Start-Sleep 3; Shot "4-直接辨識"
    $got = Js "window.__got || ''"
    Write-Host "第二次收到：$got"
    if ($got -ne "400,300,0,0,255,255") { throw "第二次沒有直接辨識" }

    # 按「重新框選」不會直接送出
    Js "window.__got = ''; document.getElementById('btn-capture-pick').disabled = false; document.getElementById('btn-capture-pick').click(); 0" | Out-Null
    Start-Sleep 3; Shot "5-重新框選"
    if (Js "window.__got || ''") { throw "重新框選不應該直接送出" }
    [Windows.Forms.SendKeys]::SendWait("{ENTER}"); Start-Sleep 2
    if ((Js "window.__got || ''") -ne "400,300,0,0,255,255") { throw "重新框選後沒有收到圖" }
    Write-Host "重新框選：正常"

    # 狩獵測量器：範圍和販售分開記，沒框過要先開框選視窗；從別的分頁送來時要切到經驗計算
    if (!(Js "!!document.getElementById('btn-capture-meter') && !!document.getElementById('btn-capture-meter-pick')")) { throw "經驗計算沒有「截遊戲畫面」按鈕" }
    Js "window.__got = ''; document.getElementById('btn-capture-meter').click(); 0" | Out-Null
    Start-Sleep 4; Shot "6-測量器框選"
    if (Js "window.__got || ''") { throw "測量器還沒框過，不應該直接送出" }
    # 用滑鼠框一塊，按 Enter 送出
    Add-Type -Namespace T -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, int[] r); [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);'
    $r = New-Object int[] 4; [void][T.U]::GetWindowRect([T.U]::GetForegroundWindow(), $r)
    $cx = [int](($r[0] + $r[2]) / 2); $cy = [int](($r[1] + $r[3]) / 2)
    [Windows.Forms.Cursor]::Position = "$($cx + 40),$($cy - 60)"; Start-Sleep -Milliseconds 300; [T.U]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 300
    [Windows.Forms.Cursor]::Position = "$($cx + 200),$($cy + 60)"; Start-Sleep -Milliseconds 300; [T.U]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero); Start-Sleep 1
    Shot "7-測量器框好"
    [Windows.Forms.SendKeys]::SendWait("{ENTER}"); Start-Sleep 3; Shot "8-測量器送出後"
    $first = Js "window.__got || ''"
    Write-Host "測量器收到：$first（應該是藍色）"
    if ($first -notlike "*,0,0,255,255") { throw "測量器截圖不正確" }
    if (!(Js "document.getElementById('exp-calc').classList.contains('active')")) { throw "沒有切到經驗計算" }
    Js "window.__got = ''; document.getElementById('btn-capture-meter').click(); 0" | Out-Null
    Start-Sleep 3
    if ((Js "window.__got || ''") -ne $first) { throw "測量器第二次沒有直接辨識" }
    # 販售的範圍不能被測量器改掉
    Js "window.__got = ''; document.getElementById('btn-capture-drops').disabled = false; document.getElementById('btn-capture-drops').click(); 0" | Out-Null
    Start-Sleep 3
    if ((Js "window.__got || ''") -ne "400,300,0,0,255,255") { throw "販售的範圍被改掉了" }
    Write-Host "測量器：正常"

    # 設定好的按鍵顯示在按鈕上
    $t = Js "document.getElementById('btn-capture-meter').textContent + document.getElementById('btn-capture-drops').textContent"
    Write-Host "按鈕文字：$t"
    if ($t -notlike "*（F9）*（F9）") { throw "按鈕上沒有顯示快捷鍵" }

    # 快捷鍵（F9）：工具箱在最上層時不觸發；在遊戲裡按會截圖，而且不會離開遊戲
    Js "window.__got = ''; 0" | Out-Null
    [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 2
    if (Js "window.__got || ''") { throw "工具箱在最上層時不應該觸發" }
    # 三個功能共用一個鍵，看停在哪一頁：先停在首頁，不應該截圖
    Js "document.getElementById('btn-tab-home').click(); 0" | Out-Null
    $gh = (Get-Process powershell | Where-Object { $_.MainWindowTitle -eq "MapleStory Test" } | Select-Object -First 1).MainWindowHandle
    [void](New-Object -ComObject WScript.Shell).AppActivate("MapleStory Test"); Start-Sleep 1
    if ([T.U]::GetForegroundWindow() -ne $gh) { throw "測試沒有切到假遊戲" }
    [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 2
    if (Js "window.__got || ''") { throw "停在首頁時不應該截圖" }
    Js "document.getElementById('btn-tab-exp').click(); 0" | Out-Null
    [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 3; Shot "8b-快捷鍵"
    $got = Js "window.__got || ''"
    Write-Host "快捷鍵收到：$got"
    if ($got -ne $first) { throw "快捷鍵沒有截圖" }
    if ([T.U]::GetForegroundWindow() -ne $gh) { throw "按快捷鍵後離開了遊戲" }
    # 還在等辨識結果時不重複截；網頁回報後可以再截
    Js "window.__got = ''; 0" | Out-Null
    [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 2
    if (Js "window.__got || ''") { throw "還在等結果時不應該再截" }
    Js "{ const m = document.getElementById('btn-paste-meter'); m.disabled = true; setTimeout(() => { m.disabled = false; }, 200); } 0" | Out-Null; Start-Sleep 1
    [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 3
    if ((Js "window.__got || ''") -ne $first) { throw "回報後沒有再截" }
    Js "{ const m = document.getElementById('btn-paste-meter'); m.disabled = true; setTimeout(() => { m.disabled = false; }, 200); } 0" | Out-Null; Start-Sleep 1

    # 停在團隊分紅時同一個鍵截販售：沒選王時不送，原因留在頁面上；可以截的時候收到販售的範圍
    Js "window.__got = ''; document.getElementById('btn-tab-money').click(); document.getElementById('btn-paste-drops').disabled = true; 0" | Out-Null
    [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 3
    if (Js "window.__got || ''") { throw "沒選王時不應該送出" }
    if ((Js "document.getElementById('paste-notice').innerText") -notlike "*請先選擇王*") { throw "沒選王時沒有提醒" }
    Js "document.getElementById('btn-paste-drops').disabled = false; 0" | Out-Null
    [Windows.Forms.SendKeys]::SendWait("{F9}"); Start-Sleep 3
    $got = Js "window.__got || ''"
    Write-Host "販售快捷鍵收到：$got"
    if ($got -ne "400,300,0,0,255,255") { throw "販售快捷鍵沒有截圖" }
    if ([T.U]::GetForegroundWindow() -ne $gh) { throw "按販售快捷鍵後離開了遊戲" }

    # 開關打王計時（F7）、血條刻度（F6）、重置（F5，沒開計時也不能出錯）
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    function Wins { @([Windows.Automation.AutomationElement]::RootElement.FindAll("Children", (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ProcessIdProperty), $app.Id)) | ForEach-Object { $_.Current.Name }) }
    $n = (Wins).Count
    foreach ($k in "{F7}", "{F6}") {
        [Windows.Forms.SendKeys]::SendWait($k); Start-Sleep 2; $on = Wins; Shot "8c-$($k.Trim('{}'))"
        Write-Host "$k 開啟後的視窗：$($on -join '、')"
        if ($on.Count -ne $n + 1) { throw "$k 沒有開啟視窗" }
        if ([T.U]::GetForegroundWindow() -ne $gh) { throw "按 $k 後離開了遊戲" }
        [Windows.Forms.SendKeys]::SendWait("{F5}"); Start-Sleep 1
        [Windows.Forms.SendKeys]::SendWait($k); Start-Sleep 2
        if ((Wins).Count -ne $n) { throw "$k 沒有關閉視窗" }
        if ([T.U]::GetForegroundWindow() -ne $gh) { throw "用 $k 關閉後離開了遊戲" }
    }
    if ($app.HasExited) { throw "程式結束了" }
    Write-Host "快捷鍵：正常"
}
finally {
    Shot "9-結束"
    foreach ($p in $app, $game) { if (!$p.HasExited) { Stop-Process -Id $p.Id -Force } }
}
