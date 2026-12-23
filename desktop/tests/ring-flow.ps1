# 在真正的 Windows 上畫倒數圓環：弧線太短時 Windows 會丟例外，確認程式用的最小角度在各種縮放、位置都畫得出來
# 只在 GitHub 手動產生測試檔時執行。最小角度直接讀 Core/TimerCard.cs 的 MinSweep
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$src = Get-Content "$PSScriptRoot/../Core/TimerCard.cs" -Raw
$min = if ($src -match 'MinSweep = ([\d.]+)') { [double]$Matches[1] } else { 0 }
function Bad($sweep) {
    $n = 0; $all = 0
    foreach ($s in 0.5, 0.75, 1, 1.15, 1.25, 1.5, 2, 2.5, 3.75) { foreach ($x in 17, 125, 233.5, 860) {
        $all++
        $bmp = New-Object Drawing.Bitmap ([int](1000 * $s)), ([int](170 * $s)), ([Drawing.Imaging.PixelFormat]::Format32bppPArgb)
        $g = [Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = "AntiAlias"; $g.ScaleTransform($s, $s)
        $ring = New-Object Drawing.RectangleF $x, 66, 66, 66
        $grad = New-Object Drawing.Drawing2D.LinearGradientBrush ([Drawing.RectangleF]::Inflate($ring, 6, 6)), ([Drawing.Color]::Orange), ([Drawing.Color]::Red), ([single]90)
        $pen = New-Object Drawing.Pen $grad, 7; $pen.StartCap = "Round"; $pen.EndCap = "Round"
        try { $g.DrawArc($pen, $ring, [single]-90, [single]$sweep) } catch { $n++; $script:why = $_.Exception.GetBaseException().Message }
        $pen.Dispose(); $grad.Dispose(); $g.Dispose(); $bmp.Dispose()
    } }
    "$n/$all"
}
foreach ($a in 1e-7, 1e-6, 1e-5, 1e-4, 5e-4, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 359.99, 360) { Write-Host "角度 $a 畫不出來：$(Bad $a) $why"; $why = "" }
if ($min -gt 0) {
    foreach ($a in @($min) + (1..60 | ForEach-Object { $min + $_ * 0.05 })) { if ((Bad $a) -notlike "0/*") { throw "角度 $a 畫不出來：$why" } }
    Write-Host "最小角度 $min 以上都畫得出來"
}
