param(
  [string]$ConfigPath = (Join-Path $PSScriptRoot '..\config.json')
)

if (-not (Test-Path $ConfigPath)) {
  Write-Warning "未找到 $ConfigPath，请先复制 config.example.json 为 config.json 并填入设备信息。"
  exit 1
}

$cfg = Get-Content $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
$adb = $cfg.adb.adbPath
if (-not $adb -or -not (Test-Path $adb)) {
  $adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
}
if (-not $adb) {
  Write-Error "未找到 adb 可执行文件，请在 config.json 中确认 adb.adbPath 或加入 PATH。"
  exit 1
}

$wifiIp = $cfg.adb.wifiIp
$wifiPort = if ($cfg.adb.wifiPort) { $cfg.adb.wifiPort } else { 5555 }
if (-not $wifiIp) {
  Write-Warning "config.json 未配置 adb.wifiIp，跳过无线 ADB 连接。"
  exit 0
}

$wifiTarget = "${wifiIp}:${wifiPort}"
$usbSerial = $cfg.adb.usbSerial

$devices = & $adb devices
if ($devices -match [regex]::Escape($wifiTarget) -and $devices -notmatch "$([regex]::Escape($wifiTarget))\s+offline") {
  Write-Host "[OK] 无线 ADB 已连接: $wifiTarget"
  exit 0
}

Write-Host "[INFO] 尝试直连无线 ADB: $wifiTarget ..."
$conn = & $adb connect $wifiTarget
Write-Host $conn

if ($conn -match 'connected to') {
  Write-Host "[OK] 无线 ADB 连接成功: $wifiTarget"
  exit 0
}

if ($usbSerial -and ($devices -match [regex]::Escape($usbSerial))) {
  Write-Host "[INFO] 检测到 USB 设备，正在切换到 tcpip $wifiPort ..."
  & $adb -s $usbSerial tcpip $wifiPort
  Start-Sleep -Seconds 2
  & $adb connect $wifiTarget
  & $adb devices -l
  exit 0
}

Write-Warning "无线 ADB 暂未连上，请确认墨水屏与电脑处于同一 Wi-Fi。"
exit 1
