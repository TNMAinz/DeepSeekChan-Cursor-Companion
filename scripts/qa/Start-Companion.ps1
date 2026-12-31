param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [Parameter(Mandatory = $true)][string]$AppDataRoot,
  [Parameter(Mandatory = $true)][string]$DiagPath,
  [string]$QaLogPath = "",
  [int]$DebugPort = 0,
  [string]$SettingsFile = "",
  [string]$WebViewDataDir = "",
  [int]$ReadyTimeoutSec = 25,
  [string]$LaunchInfoPath = "",
  [switch]$HideConsole
)

$ErrorActionPreference = "Stop"
$exePath = (Resolve-Path $Exe).Path
$appDataRoot = [System.IO.Path]::GetFullPath($AppDataRoot)
$settingsDir = Join-Path $appDataRoot "DeepSeekChanCursor"
New-Item -ItemType Directory -Force -Path $settingsDir | Out-Null
if ($SettingsFile -and (Test-Path $SettingsFile)) {
  Copy-Item -Force $SettingsFile (Join-Path $settingsDir "settings.json")
}
$diagPath = [System.IO.Path]::GetFullPath($DiagPath)
$diagDir = Split-Path -Parent $diagPath
if ($diagDir) { New-Item -ItemType Directory -Force -Path $diagDir | Out-Null }
if (Test-Path $diagPath) { Remove-Item -Force $diagPath }
if ($QaLogPath) {
  $QaLogPath = [System.IO.Path]::GetFullPath($QaLogPath)
  if (Test-Path $QaLogPath) { Remove-Item -Force $QaLogPath }
}
if ($WebViewDataDir) {
  $WebViewDataDir = [System.IO.Path]::GetFullPath($WebViewDataDir)
  New-Item -ItemType Directory -Force -Path $WebViewDataDir | Out-Null
}

$saved = @{
  APPDATA = $env:APPDATA
  DEEPSEEK_DIAGNOSTICS_PATH = $env:DEEPSEEK_DIAGNOSTICS_PATH
  DEEPSEEK_QA_LOG_PATH = $env:DEEPSEEK_QA_LOG_PATH
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
  WEBVIEW2_USER_DATA_FOLDER = $env:WEBVIEW2_USER_DATA_FOLDER
}
try {
  $env:APPDATA = $appDataRoot
  $env:DEEPSEEK_DIAGNOSTICS_PATH = $diagPath
  if ($QaLogPath) { $env:DEEPSEEK_QA_LOG_PATH = $QaLogPath } else { Remove-Item Env:DEEPSEEK_QA_LOG_PATH -ErrorAction SilentlyContinue }
  if ($DebugPort -gt 0) {
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$DebugPort --remote-allow-origins=*"
  } else {
    Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue
  }
  if ($WebViewDataDir) { $env:WEBVIEW2_USER_DATA_FOLDER = $WebViewDataDir } else { Remove-Item Env:WEBVIEW2_USER_DATA_FOLDER -ErrorAction SilentlyContinue }

  $startParams = @{ FilePath = $exePath; WorkingDirectory = (Split-Path -Parent $exePath); PassThru = $true }
  if ($HideConsole) { $startParams.WindowStyle = "Hidden" }
  $process = Start-Process @startParams
} finally {
  $env:APPDATA = $saved.APPDATA
  if ($null -ne $saved.DEEPSEEK_DIAGNOSTICS_PATH) { $env:DEEPSEEK_DIAGNOSTICS_PATH = $saved.DEEPSEEK_DIAGNOSTICS_PATH } else { Remove-Item Env:DEEPSEEK_DIAGNOSTICS_PATH -ErrorAction SilentlyContinue }
  if ($null -ne $saved.DEEPSEEK_QA_LOG_PATH) { $env:DEEPSEEK_QA_LOG_PATH = $saved.DEEPSEEK_QA_LOG_PATH } else { Remove-Item Env:DEEPSEEK_QA_LOG_PATH -ErrorAction SilentlyContinue }
  if ($null -ne $saved.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS) { $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = $saved.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS } else { Remove-Item Env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS -ErrorAction SilentlyContinue }
  if ($null -ne $saved.WEBVIEW2_USER_DATA_FOLDER) { $env:WEBVIEW2_USER_DATA_FOLDER = $saved.WEBVIEW2_USER_DATA_FOLDER } else { Remove-Item Env:WEBVIEW2_USER_DATA_FOLDER -ErrorAction SilentlyContinue }
}

$deadline = (Get-Date).AddSeconds($ReadyTimeoutSec)
$ready = $false
$lastModelEvent = ""
while ((Get-Date) -lt $deadline) {
  if ($process.HasExited) { break }
  if (Test-Path $diagPath) {
    $content = Get-Content -Raw -Path $diagPath -ErrorAction SilentlyContinue
    if ($content -match '"event":"model-loaded"') { $ready = $true; $lastModelEvent = "model-loaded"; break }
    if ($content -match '"event":"model-error"') { $lastModelEvent = "model-error"; break }
  }
  Start-Sleep -Milliseconds 250
}

$info = [pscustomobject]@{
  pid = $process.Id
  alive = -not $process.HasExited
  ready = $ready
  modelEvent = $lastModelEvent
  exe = $exePath
  appDataRoot = $appDataRoot
  settingsPath = (Join-Path $settingsDir "settings.json")
  diagnosticsPath = $diagPath
  qaLogPath = $QaLogPath
  debugPort = $DebugPort
  webViewDataDir = $WebViewDataDir
}
if ($LaunchInfoPath) {
  $info | ConvertTo-Json | Set-Content -Encoding UTF8 -Path $LaunchInfoPath
}
$info | ConvertTo-Json
