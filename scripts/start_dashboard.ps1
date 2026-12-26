param(
  [switch]$NoBrowser,
  [switch]$UseReverse,
  [switch]$EnsureFirewall,
  [switch]$StayAwakeWhileCharging
)

$root = Split-Path -Parent $PSScriptRoot
$cfgPath = Join-Path $root 'config.json'
if (-not (Test-Path $cfgPath)) {
  Copy-Item (Join-Path $root 'config.example.json') $cfgPath
  Write-Host "[INFO] 已从 config.example.json 初始化本地 config.json"
}

$cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
$port = if ($cfg.port) { $cfg.port } else { 8788 }

# 可选：开放入站端口以允许同一 Wi-Fi / 局域网内的墨水屏直连
if ($EnsureFirewall) {
  try {
    $ruleName = "ReaderPad Local HTTP ($port)"
    $existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
    if (-not $existing) {
      New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Any | Out-Null
      Write-Host "[OK] 已添加防火墙入站放行规则: TCP $port"
    }
  } catch {
    Write-Warning "添加防火墙规则失败（可能需要管理员权限）: $($_.Exception.Message)"
  }
}

# 1. 确保本地 Node 服务运行
$healthy = $false
try {
  $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 2
  if ($resp.ok) { $healthy = $true }
} catch {}

if (-not $healthy) {
  Write-Host "[INFO] 启动 ReaderPad 服务 (端口 $port)..."
  Start-Process -FilePath "node" -ArgumentList "`"$root\server.mjs`"" -WorkingDirectory $root -WindowStyle Minimized
  Start-Sleep -Seconds 2
}

$lanHost = ($cfg.hosts | Where-Object { $_.id -eq $cfg.hostId } | Select-Object -First 1).url
Write-Host "[INFO] 本机看板地址: $(if ($lanHost) { $lanHost } else { "http://127.0.0.1:$port/" })"

# 2. 若配置了无线 ADB，尝试连接并可选在设备端打开
if ($cfg.adb -and $cfg.adb.wifiIp) {
  $adb = if ($cfg.adb.adbPath -and (Test-Path $cfg.adb.adbPath)) { $cfg.adb.adbPath } else { (Get-Command adb -ErrorAction SilentlyContinue).Source }
  if ($adb) {
    & (Join-Path $PSScriptRoot 'wireless_adb.ps1')
    $wifiTarget = "$($cfg.adb.wifiIp):$($cfg.adb.wifiPort)"
    if ($StayAwakeWhileCharging) {
      & $adb -s $wifiTarget shell settings put global stay_on_while_plugged_in 7 2>$null | Out-Null
      Write-Host "[OK] 已开启设备系统级充电常亮 (stay_on_while_plugged_in=7)"
    }
    & $adb -s $wifiTarget reverse "tcp:$port" "tcp:$port" 2>$null | Out-Null
    $targetUrl = if ($UseReverse -or -not $lanHost) { "http://127.0.0.1:$port/" } else { $lanHost }
    if (-not $NoBrowser) {
      & $adb -s $wifiTarget shell am start -a android.intent.action.VIEW -d "$targetUrl" 2>$null | Out-Null
    }
  }
}
