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
# same layout `lnext service install` uses, so the service reuses this download.
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$baseUrl = if ($env:T3CODE_RELEASE_BASE_URL) { $env:T3CODE_RELEASE_BASE_URL.TrimEnd("/") } else { "" }
$t3Home = if ($env:T3CODE_HOME) { $env:T3CODE_HOME } else { Join-Path $HOME ".t3" }
$binDir = if ($env:T3CODE_INSTALL_BIN_DIR) { $env:T3CODE_INSTALL_BIN_DIR } else { Join-Path $HOME ".local\bin" }
# Absolute, so PATH never gets a folder that changes with the working directory.
$binDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($binDir)

function Fail([string] $message) {
  Write-Error "lnext install: $message"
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

Step "Setting up the lnext command..."
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
$launchers = Join-Path $t3Home "runtime\launchers"
$realBinDir = (Resolve-Path -LiteralPath $binDir).ProviderPath
$utf8 = New-Object System.Text.UTF8Encoding $false
function Get-RecordedLaunchers {
  if (Test-Path -LiteralPath $launchers) { [System.IO.File]::ReadAllLines($launchers, $utf8) }
}
# The attributes of the entry itself, or null when the name is free. Unlike Test-Path, this never
# follows a link, so a link whose target is gone still counts as taken.
function Get-EntryAttributes([string] $path) {
  try { return [System.IO.File]::GetAttributes($path) }
  catch [System.IO.FileNotFoundException] { return $null }
}
# Replace only a shim that runs a version in this home; never the desktop app's or another command.
function Test-OwnShim([string] $path) {
  # Reading or writing through a link would reach a file outside the bin folder.
  $attributes = Get-EntryAttributes $path
  if ($null -eq $attributes) { return $false }
  $linkOrFolder = [System.IO.FileAttributes]::ReparsePoint -bor [System.IO.FileAttributes]::Directory
  if (([int]$attributes -band [int]$linkOrFolder) -ne 0) { return $false }
  # lnext and libraos-next are always recorded, so any other is a person's own.
  $leaf = [System.IO.Path]::GetFileName($path)
  if ($leaf -ne "t3.cmd" -and (Get-RecordedLaunchers) -notcontains (Join-Path $realBinDir $leaf)) { return $false }
  # The shim is UTF-8 without a BOM; Windows PowerShell 5.1 reads files as ANSI by default.
  # Only a shim exactly as written here counts; a user's wrapper that also runs t3.exe does not.
  $existing = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
  if (-not ($existing -match '^@echo off\r?\n"([^"]+)" %\*\s*$')) { return $false }
  # Full paths, so a target like versions\..\other cannot pass as ours.
  $existingTarget = [System.IO.Path]::GetFullPath($Matches[1])
  $ownedPrefix = [System.IO.Path]::GetFullPath($versionsDir).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
  # Exactly <version>\t3.exe, never another program inside a version.
  return $existingTarget.StartsWith($ownedPrefix, [System.StringComparison]::OrdinalIgnoreCase) -and
    ($existingTarget.Substring($ownedPrefix.Length) -match '^[^\\/]+\\t3\.exe$')
}
# The first name set up is the one to suggest; a name someone else holds is skipped.
$command = $shim = $shimPath = $null
$skipped = @()
$planned = @()
$written = @()
# Says what this run did before it stopped, so it can be run again.
function Stop-Partway([string] $problem) {
  if ($interactive) { [Console]::Error.Write("`r$esc[2K") }
  if ($written) { [Console]::Error.WriteLine("  Set up in ${binDir}: $($written -join ', ')") }
  else { [Console]::Error.WriteLine("  No command was changed.") }
  foreach ($line in $skipped) { [Console]::Error.WriteLine($line) }
  Fail "$problem Fix that and run this again."
}
foreach ($name in "lnext", "libraos-next", "t3") {
  $candidate = Join-Path $realBinDir "$name.cmd"
  $isNew = $null -eq (Get-EntryAttributes $candidate)
  if (-not $isNew -and -not (Test-OwnShim $candidate)) {
    $skipped += "  Skipped ${name}: another $name is already at $candidate, so it was left as it is."
    continue
  }
  $planned += [pscustomobject]@{ Name = $name; Path = $candidate; IsNew = $isNew }
}
# Recorded before any is written: pruning keeps what recorded shims point at, a background service
# cannot see $binDir otherwise, and an unrecorded lnext would not count as this install's.
try {
  foreach ($entry in $planned) {
    if ((Get-RecordedLaunchers) -notcontains $entry.Path) {
      [System.IO.File]::AppendAllText($launchers, "$($entry.Path)`r`n", $utf8)
    }
  }
} catch { Stop-Partway "could not write ${launchers}: $($_.Exception.Message)" }
# UTF-8 without a BOM: cmd.exe reads the shim as-is, and ASCII would corrupt
# non-ASCII characters in the user's home path.
$shimBytes = $utf8.GetBytes("@echo off`r`n`"$(Join-Path $targetDir 't3.exe')`" %*")
foreach ($entry in $planned) {
  $stagedShim = Join-Path $realBinDir ".t3.$([guid]::NewGuid().ToString('N')).tmp"
  try {
    # CreateNew fails on anything already there, a link included, so nothing is written through.
    $stream = [System.IO.File]::Open($(if ($entry.IsNew) { $entry.Path } else { $stagedShim }), [System.IO.FileMode]::CreateNew)
    try { $stream.Write($shimBytes, 0, $shimBytes.Length) } finally { $stream.Dispose() }
    if (-not $entry.IsNew) { [System.IO.File]::Replace($stagedShim, $entry.Path, [NullString]::Value) }
  } catch {
    $problem = "could not write $($entry.Path): $($_.Exception.Message)"
    if (Test-Path -LiteralPath $stagedShim) { Remove-Item -LiteralPath $stagedShim -Force -ErrorAction SilentlyContinue }
    Stop-Partway $problem
  }
  $written += $entry.Name
  if (-not $command) { $command = $entry.Name; $shim = Join-Path $binDir "$($entry.Name).cmd"; $shimPath = $entry.Path }
}
if ($interactive) { [Console]::Error.Write("`r$esc[2K") }
foreach ($line in $skipped) { [Console]::Error.WriteLine($line) }
if (-not $command) {
  Fail "no command was set up in $binDir. Remove one of the files named above and run this again, or run $(Join-Path $targetDir 't3.exe') directly."
}
[Console]::Error.WriteLine("  ${green}Installed LibraOS Next $version$reset`n")
if ($binDir.Contains(";")) {
  # PATH would split the folder at the `;`, so name the command in full instead.
  Write-Host "  Run ${bold}& '$($shim.Replace("'", "''"))'$reset to get started.`n"
} else {
  # Either side may end in a separator. Trim only here: a drive root keeps its `\` for Join-Path.
  $added = ($env:PATH -split ";" | ForEach-Object { $_.TrimEnd('\', '/') }) -notcontains $binDir.TrimEnd('\', '/')
  # `irm | iex` runs in the user's own session, so lnext works in this window right away.
  # Last, so it never shadows another lnext.
  if ($added) { $env:Path = "$env:Path;$binDir" }
  # An lnext earlier on PATH runs instead, so name this one in full.
  $first = Get-Command $command -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($first -and [System.IO.Path]::GetFullPath($first.Source) -ne [System.IO.Path]::GetFullPath($shimPath)) {
    Write-Host "  Another $command at $($first.Source) runs first, so run ${bold}& '$($shim.Replace("'", "''"))'$reset to use this one.`n"
  } elseif ($added) {
    Write-Host "  Run ${bold}$command$reset to get started. For new windows, add $binDir to your PATH.`n"
  } else {
    Write-Host "  Run ${bold}$command$reset to use LibraOS Next here, or ${bold}$command up$reset to use it from your other devices.`n"
  }
}
