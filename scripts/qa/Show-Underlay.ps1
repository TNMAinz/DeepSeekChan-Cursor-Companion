param(
  [int]$X = 350,
  [int]$Y = 200,
  [int]$Width = 900,
  [int]$Height = 600,
  [Parameter(Mandatory = $true)][string]$LogPath,
  [Parameter(Mandatory = $true)][string]$ReadyPath
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$logPath = [System.IO.Path]::GetFullPath($LogPath)
$readyPath = [System.IO.Path]::GetFullPath($ReadyPath)
foreach ($p in @($logPath, $readyPath)) {
  if (Test-Path $p) { Remove-Item -Force $p }
}

function Write-Log([string]$line) {
  $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  Add-Content -Path $logPath -Value ("{0} {1}" -f $stamp, $line)
}

$form = New-Object System.Windows.Forms.Form
$form.Text = "DeepSeek-chan QA Underlay"
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Location = New-Object System.Drawing.Point($X, $Y)
$form.Size = New-Object System.Drawing.Size($Width, $Height)
$form.ShowInTaskbar = $false
$form.TopMost = $false
$form.BackColor = [System.Drawing.Color]::FromArgb(14, 122, 96)
$form.KeyPreview = $true

$form.Add_Paint({
  param($sender, $eventArgs)
  $g = $eventArgs.Graphics
  $bg = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(14, 122, 96))
  $g.FillRectangle($bg, 0, 0, $sender.Width, $sender.Height)
  $bg.Dispose()
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(210, 255, 255, 255)), 2
  $g.DrawRectangle($pen, 8, 8, $sender.Width - 17, $sender.Height - 17)
  $pen.Dispose()
  $font = New-Object System.Drawing.Font("Segoe UI", 15, [System.Drawing.FontStyle]::Bold)
  $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(240, 255, 255, 255))
  $g.DrawString("QA UNDERLAY - clicks and wheel should land here", $font, $brush, 28, 24)
  $font.Dispose()
  $brush.Dispose()
})

$form.Add_MouseDown({
  param($sender, $eventArgs)
  Write-Log ("down button={0} x={1} y={2} clicks={3}" -f $eventArgs.Button, $eventArgs.X, $eventArgs.Y, $eventArgs.Clicks)
})
$form.Add_MouseUp({
  param($sender, $eventArgs)
  Write-Log ("up button={0} x={1} y={2}" -f $eventArgs.Button, $eventArgs.X, $eventArgs.Y)
})
$form.Add_MouseWheel({
  param($sender, $eventArgs)
  Write-Log ("wheel delta={0} x={1} y={2}" -f $eventArgs.Delta, $eventArgs.X, $eventArgs.Y)
})
$form.Add_Shown({
  $form.Activate()
  Set-Content -Path $readyPath -Value ("ready pid={0}" -f $PID)
  Write-Log ("underlay-ready x={0} y={1} width={2} height={3}" -f $X, $Y, $Width, $Height)
})

Write-Log ("underlay-start pid={0}" -f $PID)
[System.Windows.Forms.Application]::Run($form)
