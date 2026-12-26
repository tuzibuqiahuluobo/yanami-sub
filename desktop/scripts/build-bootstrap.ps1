[CmdletBinding()]
param(
    [string]$VenvPath = "",
    [string]$OutputDirectory = "",
    [string]$Version = "",
    [string]$UpstreamDirectory = "",
    [string]$LauncherConfigPath = "",
    [string]$TrustedKeysPath = "",
    [switch]$AllowExampleUpdateConfig,
    [switch]$SkipFrontend
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "native-command.ps1")
. (Join-Path $PSScriptRoot "source-tree.ps1")
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
if (-not $Version) {
    $Version = (
        Get-Content -LiteralPath (Join-Path $RepoRoot "VERSION") -Raw
    ).Trim()
}
$CoreSource = Get-VerifiedCoreSource -RepoRoot $RepoRoot -CoreRoot $UpstreamDirectory
$CoreRoot = $CoreSource.Root
Get-CleanSourceCommit -Path $RepoRoot | Out-Null
$IconPath = Join-Path $RepoRoot "desktop\assets\yanami-sub.ico"
$LauncherVersionTemplate = Join-Path $RepoRoot "desktop\assets\yanami-sub-version.txt"
$UpdaterVersionTemplate = Join-Path $RepoRoot "desktop\assets\yanami-sub-updater-version.txt"
foreach (
    $BrandAsset in @(
        $IconPath,
        $LauncherVersionTemplate,
        $UpdaterVersionTemplate
    )
) {
    if (-not (Test-Path -LiteralPath $BrandAsset -PathType Leaf)) {
        throw "Yanami Sub brand asset not found: $BrandAsset"
    }
}

function Remove-BuildChild {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    $ResolvedOutput = $OutputDirectory.TrimEnd(
        [System.IO.Path]::DirectorySeparatorChar,
        [System.IO.Path]::AltDirectorySeparatorChar
    )
    $FullPath = [System.IO.Path]::GetFullPath($Path)
    $ExpectedPrefix = $ResolvedOutput + [System.IO.Path]::DirectorySeparatorChar
    if (
        -not $FullPath.StartsWith(
            $ExpectedPrefix,
            [System.StringComparison]::OrdinalIgnoreCase
        )
    ) {
        throw "Refusing to remove a path outside the build directory: $FullPath"
    }
    if (Test-Path -LiteralPath $FullPath) {
        Remove-Item -LiteralPath $FullPath -Recurse -Force
    }
}

function New-VersionResource {
    param(
        [Parameter(Mandatory = $true)]
        [string]$TemplatePath,
        [Parameter(Mandatory = $true)]
        [string]$DestinationPath,
        [Parameter(Mandatory = $true)]
        [string]$Version
    )

    if ($Version -notmatch "^(?<core>\d+(?:\.\d+){0,3})(?:-[0-9A-Za-z.-]+|\.post\d+)?$") {
        throw "Invalid Yanami Sub release version: $Version"
    }
    $Parts = @($Matches.core.Split(".") | ForEach-Object { [int]$_ })
    while ($Parts.Count -lt 4) {
        $Parts += 0
    }
    if ($Parts | Where-Object { $_ -gt 65535 }) {
        throw "Version components must fit the Windows version resource: $Version"
    }

    $Quad = $Parts -join ", "
    $FileVersion = $Parts -join "."
    $Content = Get-Content -LiteralPath $TemplatePath -Raw -Encoding UTF8
    $Content = [regex]::Replace(
        $Content,
        "filevers=\([^)]+\)",
        "filevers=($Quad)"
    )
    $Content = [regex]::Replace(
        $Content,
        "prodvers=\([^)]+\)",
        "prodvers=($Quad)"
    )
    $Content = [regex]::Replace(
        $Content,
        "StringStruct\('FileVersion', '[^']*'\)",
        "StringStruct('FileVersion', '$FileVersion')"
    )
    $Content = [regex]::Replace(
        $Content,
        "StringStruct\('ProductVersion', '[^']*'\)",
        "StringStruct('ProductVersion', '$Version')"
    )
    [System.IO.File]::WriteAllText(
        $DestinationPath,
        $Content,
        (New-Object System.Text.UTF8Encoding($false))
    )
}

if (-not $VenvPath) {
    if ($env:YANAMI_SUB_VENV) {
        $VenvPath = $env:YANAMI_SUB_VENV
    }
    else {
        $VenvPath = Join-Path $RepoRoot ".venv-desktop"
    }
}
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $RepoRoot "dist\bootstrap"
}
if (-not $LauncherConfigPath) {
    $LauncherConfigPath = Join-Path $RepoRoot "desktop\resources\launcher.json"
}
if (-not $TrustedKeysPath) {
    $TrustedKeysPath = Join-Path $RepoRoot "desktop\resources\trusted-update-keys.json"
}
if ($AllowExampleUpdateConfig) {
    if (-not (Test-Path -LiteralPath $LauncherConfigPath -PathType Leaf)) {
        $LauncherConfigPath = Join-Path $RepoRoot "desktop\resources\launcher.example.json"
    }
    if (-not (Test-Path -LiteralPath $TrustedKeysPath -PathType Leaf)) {
        $TrustedKeysPath = Join-Path $RepoRoot "desktop\resources\trusted-update-keys.example.json"
    }
}
if (-not (Test-Path -LiteralPath $LauncherConfigPath -PathType Leaf)) {
    throw "Launcher update config not found: $LauncherConfigPath"
}
if (-not (Test-Path -LiteralPath $TrustedKeysPath -PathType Leaf)) {
    throw "Trusted update keys not found: $TrustedKeysPath"
}

$VenvPath = [System.IO.Path]::GetFullPath($VenvPath)
$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
$OutputRoot = [System.IO.Path]::GetPathRoot($OutputDirectory)
if (
    $OutputDirectory.TrimEnd(
        [System.IO.Path]::DirectorySeparatorChar,
        [System.IO.Path]::AltDirectorySeparatorChar
    ) -eq $OutputRoot.TrimEnd(
        [System.IO.Path]::DirectorySeparatorChar,
        [System.IO.Path]::AltDirectorySeparatorChar
    )
) {
    throw "The build output directory cannot be a drive root."
}
if ($OutputDirectory -match "[^\u0000-\u007F]") {
    throw @"
PyInstaller build paths must contain ASCII characters only on Windows.
Use -OutputDirectory with a path such as G:\yanami-sub-build\current.
The source repository may remain in its current Unicode path.
"@
}

# Prefer env-root python.exe (conda) over Scripts\ (venv). A Scripts hardlink
# into a conda env breaks prefix detection and resolves to the base env.
$Python = $null
foreach ($Candidate in @(
        (Join-Path $VenvPath "python.exe"),
        (Join-Path $VenvPath "Scripts\python.exe")
    )) {
    if (Test-Path -LiteralPath $Candidate -PathType Leaf) {
        $Python = $Candidate
        break
    }
}
if (-not $Python) {
    throw "Desktop Python environment not found under: $VenvPath"
}
Assert-PythonCoreSource -Python $Python -CoreSource $CoreSource
if (-not $SkipFrontend) {
    & (Join-Path $PSScriptRoot "build-frontend.ps1") -PythonPath $Python
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null

$StageDirectory = Join-Path $OutputDirectory ".pyinstaller-stage"
$DistDirectory = Join-Path $OutputDirectory ".pyinstaller-dist"
$WorkDirectory = Join-Path $OutputDirectory ".pyinstaller-work"
$SpecDirectory = Join-Path $OutputDirectory ".pyinstaller-spec"
$VersionResourceDirectory = Join-Path $OutputDirectory ".version-resources"
$LauncherDist = Join-Path $OutputDirectory "Yanami Sub.dist"
foreach (
    $BuildChild in @(
        $StageDirectory,
        $DistDirectory,
        $WorkDirectory,
        $SpecDirectory,
        $VersionResourceDirectory,
        $LauncherDist
    )
) {
    Remove-BuildChild -Path $BuildChild
}

New-Item -ItemType Directory -Force -Path $VersionResourceDirectory | Out-Null
$LauncherVersionFile = Join-Path $VersionResourceDirectory "Yanami Sub.txt"
New-VersionResource `
    -TemplatePath $LauncherVersionTemplate `
    -DestinationPath $LauncherVersionFile `
    -Version $Version
$UpdaterVersionFile = Join-Path $VersionResourceDirectory "Yanami Sub Updater.txt"
New-VersionResource `
    -TemplatePath $UpdaterVersionTemplate `
    -DestinationPath $UpdaterVersionFile `
    -Version $Version
$StageDesktop = Join-Path $StageDirectory "desktop"
New-Item -ItemType Directory -Force -Path $StageDesktop | Out-Null
foreach ($EntryPoint in @("__init__.py", "YanamiSub.py", "YanamiSubUpdater.py")) {
    Copy-Item `
        -LiteralPath (Join-Path $RepoRoot "desktop\$EntryPoint") `
        -Destination $StageDesktop `
        -Force
}
Copy-TrackedTree -RepoRoot $RepoRoot -RelativeRoot "desktop/backend" `
    -Destination (Join-Path $StageDesktop "backend") -PythonOnly
# The shared provisioning package lives under src/ but must be importable from
# the stage: PyInstaller resolves imports via --paths, not the build venv's
# editable install.
Copy-TrackedTree -RepoRoot $CoreRoot -RelativeRoot "src/finesub_bootstrap" `
    -Destination (Join-Path $StageDirectory "finesub_bootstrap") -PythonOnly

$PreviousPyInstallerConfig = $env:PYINSTALLER_CONFIG_DIR
$env:PYINSTALLER_CONFIG_DIR = Join-Path $OutputDirectory ".pyinstaller-cache"
try {
    $CommonArgs = @(
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--windowed",
        # NumPy is used by speech workers and tests, not the frozen bootstrap.
        "--exclude-module=numpy",
        "--distpath=$DistDirectory",
        "--specpath=$SpecDirectory",
        "--paths=$StageDirectory"
    )

    $LauncherStdout = Join-Path $OutputDirectory "YanamiSub.pyinstaller.log"
    $LauncherStderr = Join-Path $OutputDirectory "YanamiSub.pyinstaller.err.log"
    $LauncherArgs = $CommonArgs + @(
        "--name=Yanami Sub",
        "--workpath=$(Join-Path $WorkDirectory 'Yanami Sub')",
        "--icon=$IconPath",
        "--version-file=$LauncherVersionFile",
        "--add-data=$IconPath;.",
        # yt-dlp is tested in the build venv, but only the managed worker runtime should load it.
        "--exclude-module=yt_dlp",
        "--exclude-module=desktop.backend.launcher.biliup",
        "--exclude-module=desktop.backend.launcher.transfer",
        "--exclude-module=desktop.backend.launcher.premiere",
        "--exclude-module=desktop.backend.launcher.premiere_mcp",
        "--exclude-module=desktop.backend.launcher.pr_styles",
        "--exclude-module=desktop.backend.launcher.video_studio",
        "--exclude-module=desktop.backend.worker.flowocr_tool",
        "--exclude-module=desktop.backend.common.channels",
        "--hidden-import=desktop.backend.common.channel_rules",
        "--hidden-import=desktop.backend.resources.python_interpreter",
        "--hidden-import=finesub_bootstrap.downloader",
        "--hidden-import=finesub_bootstrap.processes",
        "--hidden-import=pystray._win32",
        "--hidden-import=socksio",
        "--hidden-import=webview.platforms.winforms",
        "--hidden-import=webview.platforms.edgechromium",
        "--hidden-import=webview.platforms.win32",
        (Join-Path $StageDesktop "YanamiSub.py")
    )
    $LauncherExitCode = Invoke-NativeCommand `
        -FilePath $Python `
        -ArgumentList $LauncherArgs `
        -StdoutPath $LauncherStdout `
        -StderrPath $LauncherStderr `
        -RedactSensitiveEnvironment
    if ($LauncherExitCode -ne 0) {
        Get-Content -LiteralPath $LauncherStderr -Tail 80
        throw "Yanami Sub launcher build failed."
    }

    # A full update replaces the running install, so whatever performs it cannot
    # be the process being replaced. GitHubUpdateService copies this directory
    # aside and runs the copy; without it _install_full stops at "Installed
    # updater runtime is missing" and only app deltas can ever install.
    $UpdaterStdout = Join-Path $OutputDirectory "YanamiSubUpdater.pyinstaller.log"
    $UpdaterStderr = Join-Path $OutputDirectory "YanamiSubUpdater.pyinstaller.err.log"
    $UpdaterArgs = $CommonArgs + @(
        "--name=Yanami Sub Updater",
        "--workpath=$(Join-Path $WorkDirectory 'Yanami Sub Updater')",
        "--icon=$IconPath",
        "--version-file=$UpdaterVersionFile",
        (Join-Path $StageDesktop "YanamiSubUpdater.py")
    )
    $UpdaterExitCode = Invoke-NativeCommand `
        -FilePath $Python `
        -ArgumentList $UpdaterArgs `
        -StdoutPath $UpdaterStdout `
        -StderrPath $UpdaterStderr `
        -RedactSensitiveEnvironment
    if ($UpdaterExitCode -ne 0) {
        Get-Content -LiteralPath $UpdaterStderr -Tail 80
        throw "Yanami Sub updater build failed."
    }
}
finally {
    if ($null -eq $PreviousPyInstallerConfig) {
        Remove-Item Env:PYINSTALLER_CONFIG_DIR -ErrorAction SilentlyContinue
    }
    else {
        $env:PYINSTALLER_CONFIG_DIR = $PreviousPyInstallerConfig
    }
}

Move-Item `
    -LiteralPath (Join-Path $DistDirectory "Yanami Sub") `
    -Destination $LauncherDist

# Share identical native dependencies on disk. The updater runs from a private
# copy materialized before the main application exits, never from the live DLLs.
$UpdaterSource = Join-Path $DistDirectory "Yanami Sub Updater"
$UpdaterTarget = Join-Path $LauncherDist "updater"
$Shared = @{}
foreach ($File in Get-ChildItem -LiteralPath $UpdaterSource -Recurse -File) {
    $Rel = $File.FullName.Substring($UpdaterSource.Length + 1)
    $Other = Join-Path $LauncherDist $Rel
    if ($Rel.StartsWith("_internal\") -and (Test-Path -LiteralPath $Other -PathType Leaf)) {
        $Hash = (Get-FileHash -LiteralPath $File.FullName).Hash
        if ($Hash -eq (Get-FileHash -LiteralPath $Other).Hash) {
            $Shared[$Rel.Replace("\","/")] = $Hash
            continue
        }
    }
    $Dest = Join-Path $UpdaterTarget $Rel
    New-Item -ItemType Directory -Path (Split-Path $Dest) -Force | Out-Null
    Copy-Item -LiteralPath $File.FullName -Destination $Dest
}
$Shared | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $UpdaterTarget "shared.json") -Encoding UTF8

& (Join-Path $PSScriptRoot "package-bootstrap.ps1") `
    -RepoRoot $RepoRoot `
    -CoreRoot $CoreRoot `
    -OutputDirectory $OutputDirectory `
    -Version $Version `
    -LauncherConfigPath $LauncherConfigPath `
    -TrustedKeysPath $TrustedKeysPath

if ((Get-ChildItem -LiteralPath $LauncherDist -File -Recurse | Measure-Object Length -Sum).Sum -ge 100000000) {
    throw "Base installation exceeds the 100 MB limit."
}

foreach (
    $BuildChild in @(
        $StageDirectory,
        $DistDirectory,
        $WorkDirectory,
        $SpecDirectory,
        $VersionResourceDirectory,
        (Join-Path $OutputDirectory ".pyinstaller-cache")
    )
) {
    Remove-BuildChild -Path $BuildChild
}

Write-Host "Yanami Sub Windows build completed: $LauncherDist"
