param(
  [string]$SdkRoot = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }),
  [string]$JavaHome = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { "" }),
  [switch]$Install
)

$ErrorActionPreference = "Stop"

$appDir = $PSScriptRoot
$root = Split-Path -Parent $appDir
$buildDir = Join-Path $appDir "build"
if (Test-Path $buildDir) { Remove-Item -Recurse -Force $buildDir }
New-Item -ItemType Directory -Force -Path "$buildDir\gen\com\readerpad\inkdaily", "$buildDir\obj", "$buildDir\dex", "$buildDir\compiled_res" | Out-Null

# 自动探测 JDK
if (-not $JavaHome) {
  $javacCmd = Get-Command javac -ErrorAction SilentlyContinue
  if ($javacCmd) {
    $JavaHome = Split-Path -Parent (Split-Path -Parent $javacCmd.Source)
  } else {
    $candidates = @(
      "D:\Dev\Java\jdks\*",
      "C:\Program Files\Eclipse Adoptium\jdk-17*",
      "C:\Program Files\Java\jdk-17*",
      "C:\Program Files\Android\Android Studio\jbr"
    )
    foreach ($pat in $candidates) {
      $hit = Get-Item $pat -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($hit -and (Test-Path (Join-Path $hit.FullName "bin\javac.exe"))) {
        $JavaHome = $hit.FullName
        break
      }
    }
  }
}
if (-not $JavaHome) { throw "未找到 JDK，请设置 JAVA_HOME 或传入 -JavaHome 参数。" }

# 自动探测 Android Build-Tools（优先 34.x）
$buildToolsRoot = Join-Path $SdkRoot "build-tools"
$buildTools = Get-ChildItem $buildToolsRoot -Directory -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
$androidJar = Join-Path $SdkRoot "platforms\android-34\android.jar"
if (-not (Test-Path $androidJar)) {
  $androidJar = Get-ChildItem (Join-Path $SdkRoot "platforms") -Filter "android.jar" -Recurse -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}

$aapt2 = Join-Path $buildTools "aapt2.exe"
$d8 = Join-Path $buildTools "d8.bat"
$zipalign = Join-Path $buildTools "zipalign.exe"
$apksigner = Join-Path $buildTools "apksigner.bat"
$javac = Join-Path $JavaHome "bin\javac.exe"
$keytool = Join-Path $JavaHome "bin\keytool.exe"
$env:JAVA_HOME = $JavaHome

foreach ($tool in @($aapt2, $d8, $zipalign, $apksigner, $javac, $keytool, $androidJar)) {
  if (-not $tool -or -not (Test-Path $tool)) { throw "Missing build dependency: $tool" }
}

# 从本地（已 gitignore）config.json 生成 BuildHosts.java，避免把私人局域网 IP 写进源码仓库
$cfgPath = Join-Path $root "config.json"
if (-not (Test-Path $cfgPath)) { $cfgPath = Join-Path $root "config.example.json" }
$cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json

$hostUrls = @()
$officeUrl = ""
$homeUrl = ""
foreach ($h in $cfg.hosts) {
  if ($h.url -and ($h.url -match '^https?://')) {
    $hostUrls += $h.url.TrimEnd('/')
    if ($h.id -eq "office" -and -not $officeUrl) { $officeUrl = $h.url.TrimEnd('/') }
    if ($h.id -eq "home" -and -not $homeUrl) { $homeUrl = $h.url.TrimEnd('/') }
  }
}
if ($hostUrls.Count -eq 0) {
  $hostUrls = @("http://home.local:8788", "http://127.0.0.1:8788")
}
$javaArrayItems = ($hostUrls | ForEach-Object { "        `"$_`"" }) -join ",`n"
$buildHostsJava = @"
package com.readerpad.inkdaily;

final class BuildHosts {
    static final String OFFICE_URL = "$officeUrl";
    static final String HOME_URL = "$homeUrl";
    static final String[] DEFAULT_HOSTS = new String[]{
$javaArrayItems
    };
}
"@
[System.IO.File]::WriteAllText("$buildDir\gen\com\readerpad\inkdaily\BuildHosts.java", $buildHostsJava, [System.Text.UTF8Encoding]::new($false))
Write-Host "[0/6] Generated BuildHosts.java from $(Split-Path -Leaf $cfgPath) ($($hostUrls.Count) hosts)"

Write-Host "[1/6] Generating icons..."
python (Join-Path $appDir "generate_icons.py")

Write-Host "[2/6] Compiling resources with aapt2..."
& $aapt2 compile --dir (Join-Path $appDir "res") -o "$buildDir\compiled_res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "[3/6] Linking resources and generating R.java..."
& $aapt2 link -o "$buildDir\unsigned.apk" `
  -I $androidJar `
  --manifest (Join-Path $appDir "AndroidManifest.xml") `
  -A (Join-Path $appDir "assets") `
  --java "$buildDir\gen" `
  --auto-add-overlay `
  "$buildDir\compiled_res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "[4/6] Compiling Java sources..."
$javaFiles = @(
  Get-ChildItem -Path (Join-Path $appDir "src") -Filter "*.java" -Recurse | Select-Object -ExpandProperty FullName
  Get-ChildItem -Path "$buildDir\gen" -Filter "*.java" -Recurse | Select-Object -ExpandProperty FullName
)
& $javac -source 11 -target 11 -encoding UTF-8 -cp $androidJar -d "$buildDir\obj" $javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "[5/6] Dexing and packaging APK..."
$classFiles = Get-ChildItem -Path "$buildDir\obj" -Filter "*.class" -Recurse | Select-Object -ExpandProperty FullName
& $d8 --min-api 26 --lib $androidJar --output "$buildDir\dex" $classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

python -c "import zipfile; z=zipfile.ZipFile(r'$buildDir\unsigned.apk','a'); z.write(r'$buildDir\dex\classes.dex','classes.dex'); z.close()"
if ($LASTEXITCODE -ne 0) { throw "Failed to add classes.dex" }

& $zipalign -f -p 4 "$buildDir\unsigned.apk" "$buildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host "[6/6] Signing APK..."
$keystore = Join-Path $appDir "readerpad-release.jks"
$ksPass = if ($env:READERPAD_KEYSTORE_PASS) { $env:READERPAD_KEYSTORE_PASS } else { "readerpad123" }
if (-not (Test-Path $keystore)) {
  & $keytool -genkeypair -v -keystore $keystore -storepass $ksPass -keypass $ksPass `
    -alias readerpad -keyalg RSA -keysize 2048 -validity 10000 `
    -dname "CN=ReaderPad, O=Local, C=CN"
  if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

$outApk = Join-Path $root "ReaderPad-InkDaily.apk"
& $apksigner sign --ks $keystore --ks-pass "pass:$ksPass" --key-pass "pass:$ksPass" `
  --out $outApk "$buildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

& $apksigner verify $outApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

$sizeKB = [Math]::Round((Get-Item $outApk).Length / 1024, 1)
Write-Host "[OK] Built APK: $outApk ($sizeKB KB)"

if ($Install) {
  $adb = if ($cfg.adb.adbPath -and (Test-Path $cfg.adb.adbPath)) { $cfg.adb.adbPath } else { (Get-Command adb -ErrorAction SilentlyContinue).Source }
  $wifiTarget = "$($cfg.adb.wifiIp):$($cfg.adb.wifiPort)"
  Write-Host "[INFO] Installing onto $wifiTarget ..."
  & $adb -s $wifiTarget install -r $outApk
  if ($LASTEXITCODE -ne 0) { throw "adb install failed" }
  Write-Host "[OK] Installed com.readerpad.inkdaily on $wifiTarget"
}
