<#
    Downloads the pinned build toolchain into tools\x (git-ignored).

    Temurin JDK 17.0.21.1+2 / Android platform 35 / build-tools 34.0.0
    Archives are verified against the SHA-256 values pinned below.

    Requires: Node.js 18+, Windows (tar.exe ships with Windows 10+).
#>
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
$dest = Join-Path $root 'tools\x'
$dl   = Join-Path $root 'tools\download.js'

$items = @(
    @{
        name = 'jdk17'
        url  = 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk'
        sha  = 'EAFBA0944F777ABDC74D5AAD16049C9B5A1275B6CE99E2939BA9F7F3E6F08C87'
    },
    @{
        name = 'platform-35'
        url  = 'https://dl.google.com/android/repository/platform-35_r02.zip'
        sha  = '0988CACAD01B38A18A47BAC14A0695F246BC76C1B06C0EEB8EB0DC825AB0C8E0'
    },
    @{
        name = 'build-tools-34'
        url  = 'https://dl.google.com/android/repository/build-tools_r34-windows.zip'
        sha  = '9BE665AD74EF22BF0E489B37DB465074484DF79B95F26D759945D5C25A47B326'
    }
)

New-Item -ItemType Directory -Force -Path $dest | Out-Null

foreach ($item in $items) {
    $zip = Join-Path $dest ($item.name + '.zip')
    $dir = Join-Path $dest $item.name

    if ((Test-Path $dir) -and -not $Force) {
        Write-Host "skip $($item.name): already extracted" -ForegroundColor DarkGray
        continue
    }

    if (-not (Test-Path $zip) -or $Force) {
        Write-Host "download $($item.name)" -ForegroundColor Cyan
        & node $dl $zip $item.url
        if ($LASTEXITCODE -ne 0) { throw "Download failed: $($item.url)" }
    }

    $actual = (Get-FileHash $zip -Algorithm SHA256).Hash
    if ($actual -ne $item.sha) {
        throw "SHA-256 mismatch for $($item.name):`n  expected $($item.sha)`n  actual   $actual"
    }

    Write-Host "extract $($item.name)" -ForegroundColor Cyan
    Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    tar -xf $zip -C $dir
    if ($LASTEXITCODE -ne 0) { throw "extract failed: $zip" }
}

Write-Host ''
Write-Host 'Toolchain ready. Next: set APK_KS_PASS and run build.ps1' -ForegroundColor Green
Write-Host 'See docs/BUILD.md for keystore creation.'
