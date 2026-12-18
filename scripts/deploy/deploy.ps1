# ASEF-T3 one-click deploy (ENV-01). Idempotent: safe to re-run.
# ASCII-only output by design (GBK/cmd.exe encoding lesson, docs/07).
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy\deploy.ps1 [options]
# Options:
#   -Junctions   opt-in: create C:->D: junctions for opencode user data (dirs must be absent/empty)
#   -Tests       opt-in: run the full vitest suite at the end
#   -SkipServer  opt-in: do not touch the T3 server
param(
  [switch]$Junctions,
  [switch]$Tests,
  [switch]$SkipServer
)
$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$appsHome = Join-Path $root 'apps-home'
$script:failures = 0

function Step([string]$name, [string]$status, [string]$detail) {
  if ($status -eq 'FAIL') { $script:failures++ }
  Write-Host ("[{0}] {1} - {2}" -f $status.ToUpper(), $name, $detail)
}

Write-Host "===== ASEF-T3 deploy (root: $root) ====="

# ---- [0] prerequisites (checked, not auto-installed; see docs/07 for installers) ----
$prereqs = @(
  @{ name = 'node'; args = @('--version') },
  @{ name = 'npm';  args = @('--version') },
  @{ name = 'git';  args = @('--version') }
)
foreach ($p in $prereqs) {
  $out = & $p.name @($p.args) 2>&1
  Step "prereq/$($p.name)" $(if ($LASTEXITCODE -eq 0) { 'OK' } else { 'FAIL' }) "$($out | Select-Object -First 1)"
}
$ghOut = & gh auth status 2>&1
Step 'prereq/gh' $(if ($LASTEXITCODE -eq 0) { 'OK' } else { 'WARN' }) "gh auth status exit=$LASTEXITCODE (remote ops need this; local build does not)"
$t3ver = & t3 --version 2>&1
Step 'prereq/t3' $(if ($LASTEXITCODE -eq 0 -and "$t3ver" -match '\d+\.\d+\.\d+') { 'OK' } else { 'WARN' }) "t3 --version: $t3ver (pin/verify against config/t3-version.lock)"

# ---- [1] workspace install ----
Push-Location $root
npm install --no-audit --no-fund 2>&1 | Out-Null
$npmExit = $LASTEXITCODE
Pop-Location
Step 'npm-install' $(if ($npmExit -eq 0) { 'OK' } else { 'FAIL' }) "npm install exit=$npmExit (workspaces + devDependencies)"

# ---- [2] data directories (apps-home) ----
$dirs = @(
  (Join-Path $appsHome 'opencode\.local-share'),
  (Join-Path $appsHome 'opencode\.config'),
  (Join-Path $appsHome 'opencode\roaming'),
  (Join-Path $appsHome '.t3')
)
foreach ($d in $dirs) {
  if (-not (Test-Path $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null; Step 'dirs' 'CREATED' $d }
  else { Step 'dirs' 'SKIP' "$d already exists" }
}

# ---- [3] junctions (OPT-IN: only when the C: side is absent; never overwrites real data) ----
if ($Junctions) {
  $pairs = @(
    @{ c = "$env:USERPROFILE\.local\share\opencode";  d = Join-Path $appsHome 'opencode\.local-share' },
    @{ c = "$env:USERPROFILE\.config\opencode";       d = Join-Path $appsHome 'opencode\.config' },
    @{ c = "$env:USERPROFILE\AppData\Roaming\opencode"; d = Join-Path $appsHome 'opencode\roaming' }
  )
  foreach ($pair in $pairs) {
    if (Test-Path $pair.c) {
      $item = Get-Item $pair.c -Force
      if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        Step 'junction' 'SKIP' "$($pair.c) already a junction -> $($item.Target)"
      } else {
        Step 'junction' 'WARN' "$($pair.c) is a REAL directory with content - NOT touched (migrate data manually first, docs/07)"
      }
    } else {
      New-Item -ItemType Junction -Path $pair.c -Target $pair.d | Out-Null
      Step 'junction' 'CREATED' "$($pair.c) -> $($pair.d)"
    }
  }
} else {
  Step 'junction' 'SKIP' 'opt-in only (-Junctions); see docs/07 section 4 before enabling'
}

# ---- [4] user environment variables ----
$t3codeHome = Join-Path $appsHome '.t3'
$t3codeWf = Join-Path $appsHome '.t3\workflows'
foreach ($v in @(@('T3CODE_HOME', $t3codeHome), @('T3CODE_WORKFLOWS', $t3codeWf))) {
  $cur = [Environment]::GetEnvironmentVariable($v[0], 'User')
  if ($cur -ne $v[1]) {
    [Environment]::SetEnvironmentVariable($v[0], $v[1], 'User')
    Step 'env' 'SET' "$($v[0])=$($v[1]) (user scope)"
  } else {
    Step 'env' 'SKIP' "$($v[0]) already set"
  }
}

# ---- [5] T3 server (port 3773; WMI-detached launch, idempotent) ----
if ($SkipServer) {
  Step 'server' 'SKIP' '-SkipServer'
} else {
  $portUp = (Test-NetConnection 127.0.0.1 -Port 3773 -WarningAction SilentlyContinue).TcpTestSucceeded
  if ($portUp) {
    Step 'server' 'SKIP' 'T3 server already listening on 127.0.0.1:3773'
  } else {
    New-Item -ItemType Directory -Force -Path $t3codeHome | Out-Null
    $launcher = Join-Path $appsHome 't3-serve-deploy.cmd'
    $cli = (Get-Command t3 -ErrorAction SilentlyContinue).Source
    if (-not $cli) { $cli = 't3' }
    $cliDir = Split-Path -Parent $cli
    Set-Content -Path $launcher -Encoding Ascii -Value @(
      '@echo off',
      "set T3CODE_HOME=$t3codeHome",
      "set T3CODE_WORKFLOWS=$t3codeWf",
      'set T3CODE_WORKFLOWS_ENABLED=true',
      "call `"$cliDir\t3.ps1`" serve --no-browser"
    )
    $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $launcher }
    Start-Sleep -Seconds 8
    $portUp2 = (Test-NetConnection 127.0.0.1 -Port 3773 -WarningAction SilentlyContinue).TcpTestSucceeded
    Step 'server' $(if ($portUp2) { 'OK' } else { 'FAIL' }) "WMI-detached launch (pid=$($r.ProcessId)) -> port3773=$portUp2"
  }
}

# ---- [6] probes ----
$probe = & t3 workflow list 2>&1
Step 'probe/t3' $(if ($probe -match 'completed|running|stopped|cancelled' -or $LASTEXITCODE -eq 0) { 'OK' } else { 'WARN' }) "t3 workflow list responded ($(@($probe).Count) lines)"
$wfDir = Join-Path $t3codeHome 'workflows'
Step 'probe/defs' $(if (Test-Path $wfDir) { 'OK' } else { 'WARN' }) "workflows dir: $wfDir"
if ($Tests) {
  Push-Location $root
  & npx vitest run 2>&1 | Out-Null
  $vitExit = $LASTEXITCODE
  Pop-Location
  Step 'tests' $(if ($vitExit -eq 0) { 'OK' } else { 'FAIL' }) "vitest run exit=$vitExit"
}

# ---- summary ----
Write-Host ""
if ($script:failures -gt 0) {
  Write-Host "DEPLOY RESULT: FAIL ($script:failures failed step(s)) - see lines above and docs/07-Deployment-Guide.md"
  $ErrorActionPreference = 'Continue'
  exit 1
} else {
  Write-Host "DEPLOY RESULT: OK - verification checklist in docs/07-Deployment-Guide.md section 5"
  exit 0
}
