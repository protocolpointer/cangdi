<#
    Builds the APK without Gradle: aapt2 -> javac -> d8 -> zip surgery -> zipalign -> apksigner.

    Signing material is never part of this repository:
      APK_KEYSTORE  path to the .p12 / .jks  (default: <repo>\keystore\release.p12, git-ignored)
      APK_KS_PASS   keystore password        (required unless -Unsigned)

    Examples:
      $env:APK_KS_PASS = '...'          # or set it in your shell profile
      powershell -ExecutionPolicy Bypass -File build.ps1
      powershell -ExecutionPolicy Bypass -File build.ps1 -Unsigned
#>
param(
    [switch]$SkipClean,
    [switch]$Unsigned
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSCommandPath
$app  = Join-Path $root 'app'
$out  = Join-Path $root 'build'
$dist = Join-Path $root 'dist'

function Resolve-First {
    param([string[]]$Candidates)
    foreach ($candidate in $Candidates) {
        if ([string]::IsNullOrWhiteSpace($candidate)) { continue }
        $item = Get-Item $candidate -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($item) { return $item.FullName }
    }
    return $null
}

function Assert-Ok {
    param([int]$Code, [string]$Label)
    if ($Code -ne 0) { throw "$Label failed (exit $Code)" }
}

# ---- toolchain discovery ---------------------------------------------------
$jdk = Resolve-First @($env:JAVA_HOME, "$root\tools\x\jdk*")
if (-not $jdk) { throw 'JDK not found. Run tools\setup.ps1 first, or set JAVA_HOME.' }

$bt = Resolve-First @($env:ANDROID_BUILD_TOOLS, "$root\tools\x\build-tools-*\android-*")
if (-not $bt) { throw 'build-tools not found. Run tools\setup.ps1 first, or set ANDROID_BUILD_TOOLS.' }

$plat = Resolve-First @($env:ANDROID_PLATFORM, "$root\tools\x\platform-*\android-*")
if (-not $plat) { throw 'Android platform not found. Run tools\setup.ps1 first, or set ANDROID_PLATFORM.' }

$java       = Join-Path $jdk 'bin\java.exe'
$javac      = Join-Path $jdk 'bin\javac.exe'
$jar        = Join-Path $jdk 'bin\jar.exe'
$aapt2      = Join-Path $bt 'aapt2.exe'
$zipalign   = Join-Path $bt 'zipalign.exe'
$d8Jar      = Join-Path $bt 'lib\d8.jar'
$signerJar  = Join-Path $bt 'lib\apksigner.jar'
$androidJar = Join-Path $plat 'android.jar'

Write-Host "JDK        : $jdk"
Write-Host "build-tools: $bt"
Write-Host "platform   : $plat"

# ---- version + label come from the manifest / strings, not from this script --
$manifestXml = Get-Content (Join-Path $app 'AndroidManifest.xml') -Raw
$versionCode = [regex]::Match($manifestXml, 'android:versionCode="(\d+)"').Groups[1].Value
$versionName = [regex]::Match($manifestXml, 'android:versionName="([^"]+)"').Groups[1].Value
if (-not $versionCode -or -not $versionName) { throw 'Could not read versionCode/versionName from AndroidManifest.xml' }

$stringsXml = Get-Content (Join-Path $app 'res\values\strings.xml') -Raw -Encoding UTF8
$appLabel = [regex]::Match($stringsXml, '<string name="app_name">([^<]+)</string>').Groups[1].Value
if (-not $appLabel) { throw 'Could not read app_name from res\values\strings.xml' }

# ASCII artifact name: non-ASCII filenames get mangled by some upload paths
# (the v1.4 GitHub release asset ended up as "-v1.4.apk").
$apkBase  = 'cangdi'
$apkName  = if ($Unsigned) { "$apkBase-v$versionName-unsigned.apk" } else { "$apkBase-v$versionName.apk" }
$finalApk = Join-Path $dist $apkName

# ---- signing material ------------------------------------------------------
if (-not $Unsigned) {
    $ks = if ($env:APK_KEYSTORE) { $env:APK_KEYSTORE } else { Join-Path $root 'keystore\release.p12' }
    $ksPass = $env:APK_KS_PASS
    if (-not (Test-Path $ks)) {
        throw "Keystore not found: $ks`nGenerate one (see docs/BUILD.md) or build with -Unsigned."
    }
    if ([string]::IsNullOrEmpty($ksPass)) {
        throw 'APK_KS_PASS is not set. Export the keystore password, or build with -Unsigned.'
    }
}

# ---- build -----------------------------------------------------------------
if (-not $SkipClean) { Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Force -Path $out, $dist,
    (Join-Path $out 'gen'), (Join-Path $out 'classes'), (Join-Path $out 'dex') | Out-Null

Write-Host '[1/8] aapt2 compile resources' -ForegroundColor Cyan
& $aapt2 compile --dir (Join-Path $app 'res') -o (Join-Path $out 'res.zip')
Assert-Ok $LASTEXITCODE 'aapt2 compile'

Write-Host '[2/8] aapt2 link' -ForegroundColor Cyan
& $aapt2 link `
    -o (Join-Path $out 'app-unsigned.apk') `
    -I $androidJar `
    --manifest (Join-Path $app 'AndroidManifest.xml') `
    --java (Join-Path $out 'gen') `
    --min-sdk-version 26 `
    --target-sdk-version 34 `
    --version-code $versionCode `
    --version-name $versionName `
    --auto-add-overlay `
    (Join-Path $out 'res.zip')
Assert-Ok $LASTEXITCODE 'aapt2 link'

Write-Host '[3/8] javac' -ForegroundColor Cyan
$sources = @()
$sources += Get-ChildItem -Recurse -Filter *.java (Join-Path $app 'java') | ForEach-Object { $_.FullName }
$sources += Get-ChildItem -Recurse -Filter R.java (Join-Path $out 'gen') | ForEach-Object { $_.FullName }
$argFile = Join-Path $out 'javac.args'
$sources | ForEach-Object { '"' + ($_ -replace '\\', '\\') + '"' } | Set-Content -Encoding ASCII $argFile
& $javac -encoding UTF-8 -source 8 -target 8 -bootclasspath $androidJar -classpath $androidJar `
    -d (Join-Path $out 'classes') "@$argFile"
Assert-Ok $LASTEXITCODE 'javac'

Write-Host '[4/8] jar classes' -ForegroundColor Cyan
& $jar cf (Join-Path $out 'classes.jar') -C (Join-Path $out 'classes') .
Assert-Ok $LASTEXITCODE 'jar'

Write-Host '[5/8] d8 dex' -ForegroundColor Cyan
& $java -cp $d8Jar com.android.tools.r8.D8 --release --min-api 26 --lib $androidJar `
    --output (Join-Path $out 'dex') (Join-Path $out 'classes.jar')
Assert-Ok $LASTEXITCODE 'd8'

Write-Host '[6/8] inject classes.dex' -ForegroundColor Cyan
& node (Join-Path $root 'tools\add-dex.js') (Join-Path $out 'app-unsigned.apk') `
    (Join-Path $out 'dex\classes.dex') (Join-Path $out 'app-with-dex.apk')
Assert-Ok $LASTEXITCODE 'add-dex'

Write-Host '[7/8] zipalign' -ForegroundColor Cyan
& $zipalign -f -p 4 (Join-Path $out 'app-with-dex.apk') (Join-Path $out 'app-aligned.apk')
Assert-Ok $LASTEXITCODE 'zipalign'

if ($Unsigned) {
    Write-Host '[8/8] unsigned build (skipping apksigner)' -ForegroundColor Yellow
    Copy-Item (Join-Path $out 'app-aligned.apk') $finalApk -Force
} else {
    Write-Host '[8/8] sign' -ForegroundColor Cyan
    & $java -jar $signerJar sign `
        --ks $ks --ks-pass "pass:$ksPass" --key-pass "pass:$ksPass" `
        --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true `
        --out $finalApk (Join-Path $out 'app-aligned.apk')
    Assert-Ok $LASTEXITCODE 'apksigner sign'

    & $java -jar $signerJar verify --print-certs $finalApk
    Assert-Ok $LASTEXITCODE 'apksigner verify'
}

$badging = & $aapt2 dump badging $finalApk
$badging | Select-Object -First 6

$hash = (Get-FileHash $finalApk -Algorithm SHA256).Hash
$size = (Get-Item $finalApk).Length
Write-Host ''
Write-Host "APK: $finalApk" -ForegroundColor Green
Write-Host ("size: {0:N0} bytes" -f $size) -ForegroundColor Green
Write-Host "sha256: $hash" -ForegroundColor Green
exit 0
