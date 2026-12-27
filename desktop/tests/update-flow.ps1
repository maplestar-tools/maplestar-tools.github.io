# 在真正的 Windows 上走一次「設定」裡的檢查更新：連不上 → 已經是最新 → 有新版 → 下載好
# 用 UPDATE_TEST 另外編譯一份，連本機的假下載頁，不碰 GitHub。只在手動執行時跑
param([string]$Out = "capture-test")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
$dir = "$env:RUNNER_TEMP\update-test"; $web = "$dir\web"; New-Item -ItemType Directory -Force $web | Out-Null
dotnet publish desktop/MapleToolbox.csproj -c Release -o "$dir\app" -p:PublishSingleFile=true -p:DefineConstants=UPDATE_TEST | Out-Host
if ($LASTEXITCODE) { throw "編譯失敗" }
$exe = "$dir\app\MapleToolbox.exe"; Copy-Item $exe "$web\MapleToolbox.exe"
$size = (Get-Item $exe).Length; $sha = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
function Publish($v) { Set-Content "$web\latest" ('{"tag_name":"desktop-v' + $v + '","body":"test","assets":[{"name":"MapleToolbox.exe","size":' + $size + ',"digest":"sha256:' + $sha + '","browser_download_url":"http://127.0.0.1:8123/MapleToolbox.exe"}]}') }
$server = Start-Process python -ArgumentList "-m http.server 8123 --bind 127.0.0.1 --directory `"$web`"" -PassThru
$env:UPDATE_API = "http://127.0.0.1:8123/latest"
$cfg = "$env:APPDATA\MapleToolbox"; New-Item -ItemType Directory -Force $cfg | Out-Null
Set-Content "$cfg\config.json" '{"Bosses":[{"Name":"A"}]}'
Start-Sleep 2
$app = Start-Process $exe -PassThru
$AE = [Windows.Automation.AutomationElement]; $PC = [Windows.Automation.PropertyCondition]
function Find($from, $scope, $name) {
    $c = New-Object Windows.Automation.AndCondition (New-Object $PC $AE::NameProperty, $name), (New-Object $PC $AE::ProcessIdProperty, $app.Id)
    for ($i = 0; $i -lt 40; $i++) { $e = $from.FindFirst($scope, $c); if ($e) { return $e }; Start-Sleep -Milliseconds 500 }
    throw "找不到「$name」"
}
function Press($win, $name) { (Find $win "Descendants" $name).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }
try {
    $main = $null
    for ($i = 0; $i -lt 30 -and !$main; $i++) { Start-Sleep 1; $app.Refresh(); if ($app.MainWindowHandle -ne 0) { $main = $AE::FromHandle($app.MainWindowHandle) } }
    $v = ([xml](Get-Content desktop/MapleToolbox.csproj -Raw)).SelectSingleNode("//Version").InnerText -replace '\.0$', ''
    Start-Sleep 3; Press $main "設定"; $set = Find $AE::RootElement "Children" "設定"
    [void](Find $set "Descendants" "目前版本 $v")
    $b = $set.Current.BoundingRectangle; $bmp = New-Object Drawing.Bitmap ([int]$b.Width), ([int]$b.Height)
    $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen([int]$b.X, [int]$b.Y, 0, 0, $bmp.Size); $bmp.Save("$PWD/$Out/u1-設定.png")
    Press $set "檢查更新"; [void](Find $set "Descendants" "目前版本 $v　查不到，請確認網路後再試一次"); Write-Host "連不上：正常"
    Publish "1.0.0"; Press $set "檢查更新"; [void](Find $set "Descendants" "目前版本 $v　已經是最新版"); Write-Host "已經是最新：正常"
    Publish "99.0.0"; Press $set "檢查更新"; [void](Find $set "Descendants" "目前版本 $v　有新版 99.0"); [void](Find $main "Descendants" "有新版 99.0：test"); Write-Host "有新版：正常"
    Press $set "更新"; [void](Find $set "Descendants" "目前版本 $v　新版準備好了，重新開啟就會更新（計時會中斷）"); [void](Find $set "Descendants" "重新開啟"); Write-Host "下載：正常"
}
finally { foreach ($p in $app, $server) { if (!$p.HasExited) { Stop-Process -Id $p.Id -Force } } }
