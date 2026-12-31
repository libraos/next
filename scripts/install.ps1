# Installs the LibraOS Next CLI from a release archive on a mirror on Windows. Needs
# only PowerShell 5.1+; no Node, npm, or compiler. This build has no default
# release source, so T3CODE_RELEASE_BASE_URL and T3CODE_VERSION are required.
#
# Environment:
#   T3CODE_VERSION           exact version to install (required)
#   T3CODE_HOME              T3 home directory (default: ~\.t3)
#   T3CODE_INSTALL_BIN_DIR   where the commands go (default: ~\.local\bin)
#   T3CODE_RELEASE_BASE_URL  mirror laid out as releases/download (required)
#
# The archive is unpacked into $T3CODE_HOME\runtime\versions\<version>, the
# same layout `libraos service install` uses, so the service reuses this download.
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$baseUrl = if ($env:T3CODE_RELEASE_BASE_URL) { $env:T3CODE_RELEASE_BASE_URL.TrimEnd("/") } else { "" }
$t3Home = if ($env:T3CODE_HOME) { $env:T3CODE_HOME } else { Join-Path $HOME ".t3" }
$binDir = if ($env:T3CODE_INSTALL_BIN_DIR) { $env:T3CODE_INSTALL_BIN_DIR } else { Join-Path $HOME ".local\bin" }
# Absolute, so PATH never gets a folder that changes with the working directory.
$binDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($binDir)

function Fail([string] $message) {
  Write-Error "libraos install: $message"
  exit 1
}

$terminal = -not [Console]::IsErrorRedirected -and $env:TERM -ne "dumb"
$interactive = $terminal -and $Host.UI.SupportsVirtualTerminal
if ($interactive) {
  # Legacy code pages may support ANSI escapes but not the bar glyphs.
  $glyphs = -join [char[]](0x25A0, 0x00B7)
  $encoding = [Console]::Error.Encoding
  $interactive = $encoding.GetString($encoding.GetBytes($glyphs)) -eq $glyphs
}
$esc = [char]27
$reset = $bold = $muted = $accent = $green = ""
if ($interactive -and -not $env:NO_COLOR) {
  $reset = "$esc[0m"; $bold = "$esc[1m"; $muted = "$esc[2m"
  $accent = "$esc[94m"; $green = "$esc[32m"
}
function Step([string] $message) {
  if ($interactive) { [Console]::Error.Write("`r$esc[2K  $muted$message$reset") }
  else { [Console]::Error.WriteLine("  $message") }
}
function Draw-Download([long] $bytes, [long] $total) {
  if (-not $interactive) { return }
  $columns = [Console]::WindowWidth
  if ($columns -le 0) { $columns = 80 }
  if ($total -gt 0 -and $columns -ge 9) {
    $percent = [Math]::Min(100, [Math]::Floor($bytes * 100.0 / $total))
    $width = [Math]::Min(32, $columns - 8)
    $filled = [int][Math]::Floor($percent * $width / 100)
    $bar = ([string][char]0x25A0) * $filled
    $rest = ([string][char]0x00B7) * ($width - $filled)
    $sizes = ("  {0:F1} / {1:F1} MB" -f ($bytes / 1MB), ($total / 1MB))
    if ($width + 7 + $sizes.Length -ge $columns) { $sizes = "" }
    [Console]::Error.Write(("`r$esc[2K  $accent$bar$reset$muted$rest$reset {0,3}%" -f $percent) + "$muted$sizes$reset")
  } else {
    $line = if ($columns -ge 32) { "  Downloading  {0:F1} MB" -f ($bytes / 1MB) } else { "  {0:F1} MB" -f ($bytes / 1MB) }
    [Console]::Error.Write("`r$esc[2K" + $line.Substring(0, [Math]::Min($line.Length, $columns - 1)))
  }
}
# Waits 1, 2, then 4 s before retrying a 408, 429, 5xx, or network error (status 0).
# Retry-After is ignored so a throttled GitHub cannot stall the install for minutes.
function Wait-Retry([int] $status, [int] $attempt) {
  if ($attempt -ge 4 -or ($status -ge 400 -and $status -lt 500 -and $status -ne 408 -and $status -ne 429)) { return $false }
  Start-Sleep -Seconds ([Math]::Pow(2, $attempt - 1))
  return $true
}
function Invoke-Retrying([scriptblock] $request) {
  for ($attempt = 1; ; $attempt++) {
    try { return & $request }
    catch { if (-not (Wait-Retry ([int]$_.Exception.Response.StatusCode) $attempt)) { throw } }
  }
}
function Fetch([string] $uri, [string] $destination, [switch] $progress) {
  if (-not $progress -or -not $interactive) {
    $ProgressPreference = if ($progress -and $terminal) { "Continue" } else { "SilentlyContinue" }
    Invoke-Retrying { Invoke-WebRequest -Uri $uri -OutFile $destination -UseBasicParsing }
    return
  }
  Add-Type -AssemblyName System.Net.Http
  $client = New-Object System.Net.Http.HttpClient
  $response = $source = $file = $null
  try {
    for ($attempt = 1; ; $attempt++) {
      try { $response = $client.GetAsync($uri, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult() }
      catch { if (Wait-Retry 0 $attempt) { continue } throw }
      if ($response.IsSuccessStatusCode -or -not (Wait-Retry ([int]$response.StatusCode) $attempt)) { break }
      $response.Dispose()
    }
    $response.EnsureSuccessStatusCode() | Out-Null
    $source = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $file = [IO.File]::Create($destination)
    $buffer = New-Object byte[] 65536
    $bytes = 0L
    $clock = [Diagnostics.Stopwatch]::StartNew()
    Draw-Download 0 $response.Content.Headers.ContentLength
    while (($count = $source.Read($buffer, 0, $buffer.Length)) -gt 0) {
      $file.Write($buffer, 0, $count)
      $bytes += $count
      if ($clock.ElapsedMilliseconds -ge 100) {
        Draw-Download $bytes $response.Content.Headers.ContentLength
        $clock.Restart()
      }
    }
    Draw-Download $bytes $bytes
    [Console]::Error.WriteLine()
  } finally {
    if ($file) { $file.Dispose() }
    if ($source) { $source.Dispose() }
    if ($response) { $response.Dispose() }
    $client.Dispose()
  }
}
if ($interactive) {
  [Console]::Error.WriteLine("`n  ${bold}LibraOS Next$reset`n  ${muted}CLI installer$reset`n")
}
Step "Finding your release..."

# PROCESSOR_ARCHITEW6432 bypasses WOW64 emulation; 5.1 hosts can lack RuntimeInformation's required .NET version.
$rawArch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
$arch = switch ($rawArch) {
  "AMD64" { "x64" }
  "ARM64" { "arm64" }
  default { Fail "unsupported architecture $rawArch" }
}

$channel = if ($env:T3CODE_CHANNEL) { $env:T3CODE_CHANNEL } else { "stable" }
$version = $env:T3CODE_VERSION
if (-not $baseUrl) { Fail "this build has no release source; set T3CODE_RELEASE_BASE_URL to a release mirror" }
if (-not $version) { Fail "set T3CODE_VERSION to the exact version to install" }
if ($version -match '-preview\.') {
  Write-Warning "LibraOS Next $version is a preview build. Preview builds are cut by maintainers from unreleased branches to exercise the release pipeline. They can be broken, receive no fixes, and are never offered as updates. Set T3CODE_CHANNEL=stable (the default) for a supported build."
  if ($channel -ne "preview" -and -not $env:T3CODE_VERSION) {
    Fail "refusing a preview build that was not explicitly requested"
  }
}

$stem = "libraos-next-$version-win32-$arch"
$archive = "$stem.zip"
$versionsDir = Join-Path $t3Home "runtime\versions"
$targetDir = Join-Path $versionsDir $version
$marker = Join-Path $targetDir ".install-complete"

if ((Test-Path -LiteralPath (Join-Path $targetDir "t3.exe") -PathType Leaf) -and
    (Test-Path -LiteralPath $marker -PathType Leaf) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq $version)) {
  Step "Version $version is already downloaded."
} else {
  New-Item -ItemType Directory -Force -Path $versionsDir | Out-Null
  $staging = Join-Path $versionsDir (".staging-" + [System.IO.Path]::GetRandomFileName())
  New-Item -ItemType Directory -Path $staging | Out-Null
  try {
    if ($interactive) { [Console]::Error.Write("`r$esc[2K") }
    [Console]::Error.WriteLine("  ${muted}Installing$reset LibraOS Next $bold$version$reset`n")
    Step "Downloading..."
    try {
      Fetch "$baseUrl/v$version/SHA256SUMS" (Join-Path $staging "SHA256SUMS")
    } catch {
      $status = $_.Exception.Response.StatusCode.value__
      if ($status -eq 404) {
        Fail "LibraOS Next $version has no release archive for win32-$arch"
      }
      throw
    }
    Fetch "$baseUrl/v$version/$archive" (Join-Path $staging $archive) -progress

    Step "Verifying the download..."

    $expected = (Get-Content (Join-Path $staging "SHA256SUMS") | Where-Object { $_ -match "\s\*?$([regex]::Escape($archive))$" } | Select-Object -First 1)
    if (-not $expected) { Fail "$archive is not listed in SHA256SUMS" }
    $expected = ($expected -split "\s+")[0].ToLowerInvariant()
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $staging $archive)).Hash.ToLowerInvariant()
    if ($actual -ne $expected) { Fail "checksum mismatch for $archive" }

    Step "Extracting LibraOS Next..."
    # The archive module reads the global preference, not the caller's local scope.
    $savedProgress = $global:ProgressPreference
    try {
      $global:ProgressPreference = "SilentlyContinue"
      Expand-Archive -Path (Join-Path $staging $archive) -DestinationPath $staging -Force
    } finally { $global:ProgressPreference = $savedProgress }
    Get-ChildItem (Join-Path $staging $stem) | Move-Item -Destination $staging
    Remove-Item (Join-Path $staging $stem), (Join-Path $staging $archive), (Join-Path $staging "SHA256SUMS") -Recurse -Force

    & (Join-Path $staging "t3.exe") --version | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail "the downloaded executable does not run" }
    Set-Content -Path (Join-Path $staging ".install-complete") -Value $version -NoNewline

    if (Test-Path $targetDir) { Remove-Item $targetDir -Recurse -Force }
    Move-Item $staging $targetDir
  } catch {
    if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }
    throw
  }
}

Step "Setting up the libraos command..."
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
$launchers = Join-Path $t3Home "runtime\launchers"
$realBinDir = (Resolve-Path -LiteralPath $binDir).ProviderPath
$utf8 = New-Object System.Text.UTF8Encoding $false
# The attributes of the entry itself, or null when the name is free. Unlike Test-Path, this never
# follows a link, so a link whose target is gone still counts as taken.
function Get-EntryAttributes([string] $path) {
  try { return [System.IO.File]::GetAttributes($path) }
  catch [System.IO.FileNotFoundException] { return $null }
}
# What a .cmd of our own could hold, or null: a link or folder is never ours and never read through.
function Read-Shim([string] $path) {
  $linkOrFolder = [System.IO.FileAttributes]::ReparsePoint -bor [System.IO.FileAttributes]::Directory
  if (([int](Get-EntryAttributes $path) -band [int]$linkOrFolder) -ne 0) { return $null }
  # UTF-8 without a BOM; Windows PowerShell 5.1 reads files as ANSI by default.
  return [System.IO.File]::ReadAllText($path, $utf8)
}
# The same text as windowsLauncherScript in apps/server/src/cloud/pinnedRuntime.ts. cmd.exe expands %
# even inside quotes, and reads the file in the console's code page. So a path outside ASCII is read
# under UTF-8 into a variable, and the code page is put back before the CLI starts.
function Get-ShimText([string] $executable) {
  $escaped = $executable.Replace("%", "%%")
  if ($executable -cnotmatch '[^\x00-\x7F]') { return "@echo off`r`n`"$escaped`" %*" }
  $chcp = "%SystemRoot%\System32\chcp.com"
  return @(
    '@echo off'
    'setlocal EnableExtensions DisableDelayedExpansion'
    "for /f `"tokens=2 delims=:.`" %%c in ('$chcp') do set `"libraos_codepage=%%c`""
    "$chcp 65001 >nul"
    "set `"libraos_exe=$escaped`""
    "$chcp %libraos_codepage% >nul"
    'set "libraos_codepage=" & set "libraos_exe=" & "%libraos_exe%" %*'
  ) -join "`r`n"
}
# Replace only a shim that runs a version in this home; never the desktop app's or another command.
function Test-OwnShim([string] $path) {
  # Only a shim exactly as written here counts; a user's wrapper that also runs t3.exe does not.
  $contents = Read-Shim $path
  if (-not ($contents -match '(?m)^(?:set "libraos_exe=|")([^"]+)"')) { return $false }
  $named = $Matches[1].Replace("%%", "%")
  $text = $contents.TrimEnd().Replace("`r`n", "`n")
  # Installs from before the escaping wrote every path as it is.
  if ($text -cne (Get-ShimText $named).Replace("`r`n", "`n") -and
      $text -cne "@echo off`n`"$named`" %*") { return $false }
  # A person's wrapper can name anything here, even what is no path at all.
  try { $existingTarget = [System.IO.Path]::GetFullPath($named) } catch { return $false }
  # Full paths, so a target like versions\..\other cannot pass as ours.
  $ownedPrefix = [System.IO.Path]::GetFullPath($versionsDir).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
  # Exactly <version>\t3.exe, never another program inside a version.
  return $existingTarget.StartsWith($ownedPrefix, [System.StringComparison]::OrdinalIgnoreCase) -and
    ($existingTarget.Substring($ownedPrefix.Length) -match '^[^\\/]+\\t3\.exe$')
}
# Staged beside it, so a whole file appears in one step. A new one is moved in, which fails when
# something is already there, a link included.
function Publish-Shim([string] $path, [string] $contents, [bool] $isNew) {
  $staged = Join-Path $realBinDir ".t3.$([guid]::NewGuid().ToString('N')).tmp"
  try {
    [System.IO.File]::WriteAllText($staged, $contents, $utf8)
    if ($isNew) { [System.IO.File]::Move($staged, $path) }
    else { [System.IO.File]::Replace($staged, $path, [NullString]::Value) }
  } finally {
    if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue }
  }
}
$command = "libraos"
$shim = Join-Path $binDir "libraos.cmd"
$shimPath = Join-Path $realBinDir "libraos.cmd"
$created = $null -eq (Get-EntryAttributes $shimPath)
if (-not $created -and -not (Test-OwnShim $shimPath)) {
  $legacyPath = Join-Path $realBinDir "t3.cmd"
  # An install from before libraos keeps its t3, so it never stops updating.
  if ($null -eq (Get-EntryAttributes $legacyPath) -or -not (Test-OwnShim $legacyPath)) {
    Fail "another libraos is already at $shimPath, so no command was changed. Set T3CODE_INSTALL_BIN_DIR to another folder and run this again, or run $(Join-Path $targetDir 't3.exe') directly."
  }
  $otherLibraos = $shimPath
  $command = "t3"
  $shim = Join-Path $binDir "t3.cmd"
  $shimPath = $legacyPath
}
# Recorded first: pruning keeps what this shim points at, and a background service cannot see
# $binDir otherwise.
try {
  $records = if (Test-Path -LiteralPath $launchers) { [System.IO.File]::ReadAllText($launchers, $utf8) } else { "" }
  if (($records -split "\r?\n") -notcontains $shimPath) {
    # An append that was cut short leaves a last line without its end.
    $lineEnd = if ($records -match '[^\n]\z') { "`r`n" } else { "" }
    [System.IO.File]::AppendAllText($launchers, "$lineEnd$shimPath`r`n", $utf8)
  }
} catch { Fail "no command was changed, because ${launchers} could not be written: $($_.Exception.Message)" }
try { Publish-Shim $shimPath (Get-ShimText (Join-Path $targetDir 't3.exe')) $created }
catch { Fail "could not write ${shimPath}: $($_.Exception.Message)" }
if ($interactive) { [Console]::Error.Write("`r$esc[2K") }
# The other names only run libraos.cmd beside them, with the same text in every install, so an
# update never touches them.
$linkText = "@echo off`r`n`"%~dp0libraos.cmd`" %*"
$linkNames = "lnext", "libraos-next", "t3"
if ($command -eq "t3") {
  $linkNames = @()
  [Console]::Error.WriteLine("  The libraos at $otherLibraos belongs to something else, so this install's command stays t3, at $shimPath.")
}
foreach ($name in $linkNames) {
  $link = Join-Path $realBinDir "$name.cmd"
  try {
    $isNew = $null -eq (Get-EntryAttributes $link)
    if (-not $isNew -and (Read-Shim $link) -ceq $linkText) { continue }
    # Before libraos, t3 was the managed command.
    if ($isNew -or ($name -eq "t3" -and (Test-OwnShim $link))) { Publish-Shim $link $linkText $isNew }
    else { [Console]::Error.WriteLine("  Skipped ${name}: another $name is already at $link, so it was left as it is.") }
  } catch { [Console]::Error.WriteLine("  Could not set up ${link}: $($_.Exception.Message)") }
}
[Console]::Error.WriteLine("  ${green}Installed LibraOS Next $version$reset`n")
$shown = "${bold}& '$($shim.Replace("'", "''"))'$reset"
if ($binDir.Contains(";")) {
  # PATH would split the folder at the `;`, so name the command in full instead.
  Write-Host "  Run $shown to get started.`n"
} else {
  # Either side may end in a separator. Trim only here: a drive root keeps its `\` for Join-Path.
  $added = ($env:PATH -split ";" | ForEach-Object { $_.TrimEnd('\', '/') }) -notcontains $binDir.TrimEnd('\', '/')
  # `irm | iex` runs in the user's own session, so the command works in this window right away.
  # Last, so it never shadows another libraos.
  if ($added) { $env:Path = "$env:Path;$binDir" }
  # Another command of this name earlier on PATH runs instead, so name this one in full.
  $first = Get-Command $command -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($first -and [System.IO.Path]::GetFullPath($first.Source) -ne [System.IO.Path]::GetFullPath($shimPath) -and
      [System.IO.Path]::GetFullPath($first.Source) -ne [System.IO.Path]::GetFullPath($shim)) {
    Write-Host "  Another $command at $($first.Source) runs first, so run $shown to use this one.`n"
  } elseif ($added) {
    Write-Host "  Run $shown to get started. To run ${bold}$command$reset in new windows, add $binDir to your PATH.`n"
  } elseif ($created) {
    Write-Host "  Run $shown to use LibraOS Next here. In a new window, run ${bold}libraos$reset, or ${bold}libraos up$reset to use it from your other devices.`n"
  } else {
    Write-Host "  Run ${bold}$command$reset to use LibraOS Next here, or ${bold}$command up$reset to use it from your other devices.`n"
  }
}
