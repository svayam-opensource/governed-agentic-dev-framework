# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
#
# gov bootstrap installer -- Windows (PowerShell 5.1 or newer).
#
#   irm https://raw.githubusercontent.com/svayam-opensource/governed-agentic-dev-framework/main/install.ps1 | iex
#
# A MACHINE PATH, NOT A DOOR (ruling Q9 B). People on Windows install gov with the MSI or
# winget; this script is for CI runners and Server Core without winget, and it is documented
# only in the command reference. It speaks install.sh's vocabulary all the same (#204): named
# phases, an arrow for under way, a tick for now true, colour only on a terminal.
#
# It makes install.sh's promise: nothing is
# installed machine-wide and nothing is elevated. Node is unpacked from the
# official zip into the user's own profile, so it cannot collide with a Node the
# machine already has, and npm's global folder is inside that same tree -- which is
# what removes the permission failure the Unix side hits as EACCES.

$ErrorActionPreference = 'Stop'

$NodeMajor = 24
# WHAT TO INSTALL, AND FROM WHERE -- the two defaults each install site pins for its environment
# (site/build.mjs), exactly as it pins GOV_PKG / GOV_REGISTRY in install.sh. Keep each on ONE line,
# in this shape: the site's build rewrites these lines and refuses to ship if it cannot find them.
#
# They used to be a single hardcoded '@svayam-opensource/gov' that nothing pinned, so every site's
# Windows installer -- dev and uat included -- installed the RELEASED client from the public registry.
# A Windows walk of gov-dev therefore tested the code a change had just replaced. (PRJ-121, 2026-09-21)
#
# Still overridable, so a pre-release build can be tested through the SAME path an adopter takes:
# $env:GOV_PKG = 'C:\path\to\pkg.tgz'
$GovPkgDefault      = '@svayam-opensource/gov'
$GovRegistryDefault = ''
$GovPkg      = if ($env:GOV_PKG)      { $env:GOV_PKG }      else { $GovPkgDefault }
$GovRegistry = if ($env:GOV_REGISTRY) { $env:GOV_REGISTRY } else { $GovRegistryDefault }
$GovHome   = Join-Path $env:LOCALAPPDATA 'gov'
$NodeDir   = Join-Path $GovHome 'node'

# -- output --------------------------------------------------------------------
# THE SAME MARKS AS install.sh (#204), built from code points so this file stays ASCII. Windows
# PowerShell 5.1 reads a .ps1 with no BOM in the ANSI code page, and `irm | iex` decodes a reply
# with no charset as ISO-8859-1: a literal arrow in the source arrives as three wrong characters.
# test/scripts/install-output-vocabulary.test.ts compares these with install.sh's own.
$Mark = @{ Info = [char]0x2192; Ok = [char]0x2713; Skip = [char]0x2713; Warn = '!' }
$Dash = [char]0x2014
# NO_COLOR and TERM=dumb are obeyed, and output that is not a console (CI logs, a file) gets no
# colour either -- the same three rules install.sh follows.
$UseColor = (-not $env:NO_COLOR) -and ($env:TERM -ne 'dumb') -and (-not [Console]::IsOutputRedirected)

function Paint ($text, $color) {
  if ($UseColor -and $color) { Write-Host $text -ForegroundColor $color -NoNewline } else { Write-Host $text -NoNewline }
}
function Write-Mark ($mark, $color, $m) { Write-Host '  ' -NoNewline; Paint $mark $color; Write-Host " $m" }

function Say  ($m) { Write-Host $m }
# A NAMED PHASE, set off by blank lines -- no prefix mark.
# TWO COLOURS (PRJ-121 F239, 2026-12-11): gov's own voice in orange, a question to the person in cyan. A console
# has no orange among its 16 colours; DarkYellow is the nearest, and it is what every orange line here uses.
function Step ($m) { if ($UseColor) { Write-Host "`n$m`n" -ForegroundColor DarkYellow } else { Write-Host "`n$m`n" } }
# ONE STEP, ONE SHAPE (F239, as install.sh's step_head / step_end): `Step N -- action` in orange, sub-steps plain,
# a check, then a rule before the next step.
$StepRule = '=' * 60
function Step-Head ($n, $m) { if ($UseColor) { Write-Host "`nStep $n $Dash $m" -ForegroundColor DarkYellow } else { Write-Host "`nStep $n $Dash $m" } }
function Step-End { Write-Host $StepRule }
function Info ($m) { Write-Mark $Mark.Info $null $m }
function Ok   ($m) { Write-Mark $Mark.Ok 'DarkYellow' $m }
function Skip ($m) { Write-Mark $Mark.Skip 'DarkYellow' "$m (already present)" }
function Warn ($m) { Write-Mark $Mark.Warn 'DarkYellow' $m }
function Die  ($m) { Write-Host ''; Paint 'error:' 'Red'; Write-Host " $m"; exit 1 }

function Get-Arch {
  switch ($env:PROCESSOR_ARCHITECTURE) {
    'AMD64' { 'x64' }
    'ARM64' { 'arm64' }
    default { Die "unsupported CPU architecture: $env:PROCESSOR_ARCHITECTURE. Node $NodeMajor ships for x64 and arm64." }
  }
}

function Get-NodeMajor {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { return 0 }
  try { return [int]((& node -e 'process.stdout.write(process.versions.node.split(".")[0])') 2>$null) } catch { return 0 }
}

# PATH is set for the USER, not the machine -- no elevation, and it survives reboots.
function Add-UserPath ($dir) {
  $current = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ($current -and ($current -split ';' | Where-Object { $_ -eq $dir })) {
    Skip "PATH entry"
  } else {
    [Environment]::SetEnvironmentVariable('Path', "$dir;$current", 'User')
    Ok "added to your PATH"
    $script:PathChanged = $true
  }
  $env:Path = "$dir;$env:Path"
}

function Install-Node ($arch) {
  $have = Get-NodeMajor
  Step-Head 1 "Install Node $NodeMajor"
  if ($have -ge $NodeMajor) { Skip "Node $(& node -v)"; Step-End; return }
  if (Test-Path (Join-Path $NodeDir 'node.exe')) {
    $env:Path = "$NodeDir;$env:Path"
    Skip "Node $(& node -v) (installed here previously)"
    Step-End
    return
  }
  if ($have -gt 0) { Warn "Node v$have is installed and too old $Dash leaving it alone and installing Node $NodeMajor alongside it" }

  Info "asking nodejs.org which version is current"
  $listing = (Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/latest-v$NodeMajor.x/").Content
  $m = [regex]::Match($listing, "node-v$NodeMajor\.[0-9.]+-win-$arch\.zip")
  if (-not $m.Success) { Die "no Node $NodeMajor build published for win-$arch" }
  $url = "https://nodejs.org/dist/latest-v$NodeMajor.x/$($m.Value)"
  Info "downloading $($m.Value)"

  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ([System.IO.Path]::GetRandomFileName())
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  $zip = Join-Path $tmp 'node.zip'
  Invoke-WebRequest -UseBasicParsing $url -OutFile $zip

  Info "unpacking into $NodeDir"
  if (Test-Path $NodeDir) { Remove-Item -Recurse -Force $NodeDir }
  New-Item -ItemType Directory -Path $GovHome -Force | Out-Null
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  # The zip contains one top-level folder (node-vX.Y.Z-win-arch); lift it to $NodeDir
  # so the path we put on PATH never carries a version number in it.
  Move-Item (Get-ChildItem -Directory $tmp | Select-Object -First 1).FullName $NodeDir
  Remove-Item -Recurse -Force $tmp

  Add-UserPath $NodeDir
  Ok "Node $(& "$NodeDir\node.exe" -v)"
  Step-End
}

function Install-Gov {
  Step-Head 2 "Install gov, the governance client"
  if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Die "npm did not come with Node $Dash the install is incomplete. Delete $NodeDir and re-run."
  }
  $npmArgs = @('install', '-g', '--silent')
  if ($GovRegistry) {
    # PRJ-121 F251 (2026-12-14): the registry for gov's OWN SCOPE ONLY (same as install.sh). Ours refuses anonymous
    # reads of everything but @svayam-opensource/*, so a global --registry would fail every npmjs dependency.
    # --registry ALONE LOSES to a `@<scope>:registry` mapping in any npmrc, for a scoped package -- and a
    # developer's npmrc carries exactly that mapping. The scoped flag is what wins (same fix as install.sh).
    # `$($Matches[1])`, never `$scope:` -- PowerShell would read that as a scope-qualified variable.
    if ($GovPkg -match '^(@[^/]+)/') { $npmArgs += "--$($Matches[1]):registry=$GovRegistry" }
    else { $npmArgs += @('--registry', $GovRegistry) }
    Say "    (from $GovRegistry)"
  }
  $npmArgs += $GovPkg
  & npm @npmArgs
  if ($LASTEXITCODE -ne 0) { Die "npm could not install $GovPkg $Dash the output above says why" }
  Ok "gov installed"
  Step-End
}

$script:PathChanged = $false
$arch = Get-Arch

Say ""
Say "gov installer $Dash win-$arch"
Say "Nothing is installed machine-wide, and no administrator rights are needed."
Say ""
Say "   1. Install Node $NodeMajor"
Say "   2. Install gov, the governance client"
Say "   3. Install git"
Say "   4. Install gh, the GitHub CLI"
Say "   5. Authorize gov for GitHub"
Say "   6. Configure git"
Say "  Then your organization: set it up, or join it. Its steps are listed once you choose."

Install-Node $arch
Install-Gov

# THE SET-UP CODE FROM gov web (#391). See install.sh: the Install page sets
# $env:GOV_SETUP_CODE and $env:GOV_SETUP_ISSUER before this script runs, and the installer
# only hands them over. Process environment variables are inherited by every gov started
# below, and the first of them keeps the code in ~/.gov/setup-state.json until gov has sent
# it -- so `gov doctor` here is enough, and the next `gov` finishes. NEVER ECHOED.
if ($env:GOV_SETUP_CODE) {
  Info "set-up code from gov web received $Dash gov sends it once this machine is set up"
}
Say ""

# THE LAST WORD, printed where the reader actually is. See install.sh: said before
# the sign-in, it scrolls several screens above the prompt the person is left at,
# and the first thing they type fails.
function Finish {
  Say ""
  if ($script:PathChanged) {
    Warn "One last thing: this window was open before gov was installed, so it does"
    Warn "not know about it yet. Open a NEW PowerShell window, then gov will work."
  } else {
    Say "Run gov on its own to open the menu - start there if you are new."
  }
  Say ""
}

# HAND OVER, and do not stop at a report. See install.sh for the reasoning: the
# installer's job is "get this machine ready", and Node plus gov is only part of
# that. `gov doctor --fix` shows each command and waits for consent.
#
# PowerShell has no /dev/tty equivalent, and none is needed: `irm ... | iex` runs the
# script as a command, not on stdin, so the console stays the user's. When there is
# no console at all -- CI, a provisioning run -- report and name the command instead.
#
# doctor's exit code is discarded either way. It exits 1 on a machine with no
# workspace yet, which is a correct report about the machine and not a verdict on
# the install.
if (-not (Get-Command gov -ErrorAction SilentlyContinue)) { exit 0 }

if ($env:GOV_NO_FIX -eq '1' -or [Console]::IsInputRedirected) {
  Step "gov doctor"
  & gov doctor
  if ([Console]::IsInputRedirected) {
    Say ""
    Say "No console here, so nothing was changed. To finish setting this machine up:"
    Say "  gov doctor --fix"
  }
  Finish
} else {
  & gov doctor --fix
  Finish
}
$global:LASTEXITCODE = 0
exit 0
