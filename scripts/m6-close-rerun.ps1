# M6 stage-close rerun (one-shot scheduled task, USER-approved 2026-12-20).
# - reasoning effort: HIGH (set in T3 settings.json codex defaultModelSelection)
# - proxy env injected (system proxy 127.0.0.1:10090, user-enabled)
# - restarts T3 server first so the new settings/proxy env take effect in spawned provider threads
# - retries stage-close up to 3 attempts with 20-minute gaps (covers quota-reset timing skew)
param(
  [int]$MaxAttempts = 3,
  [int]$GapMinutes = 20
)
$ErrorActionPreference = 'Continue'
$env:HTTPS_PROXY = 'http://127.0.0.1:10090'
$env:HTTP_PROXY  = 'http://127.0.0.1:10090'
$root = 'D:\ASEF-T3'
$log  = 'C:\Users\home\AppData\Local\Temp\opencode\m6-close-rerun.log'
$launcher = 'C:\Users\home\AppData\Local\Temp\opencode\t3-serve6.cmd'

function Log([string]$m) {
  $stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  Add-Content -Path $log -Encoding UTF8 -Value "[$stamp] $m"
}

Log "=== M6 close rerun start (attempts=$MaxAttempts, gap=$GapMinutes min, reasoning=HIGH) ==="

# [0] restart T3 server (pick up settings.json reasoningEffort=high + proxy env for provider threads)
try {
  $conn = Get-NetTCPConnection -LocalPort 3773 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { Stop-Process -Id $conn.OwningProcess -Force; Log "old server (pid=$($conn.OwningProcess)) stopped" }
  Start-Sleep -Seconds 2
  $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $launcher }
  Start-Sleep -Seconds 8
  $up = (Test-NetConnection 127.0.0.1 -Port 3773 -WarningAction SilentlyContinue).TcpTestSucceeded
  Log "T3 server restarted (launcher pid=$($r.ProcessId)) port3773=$up"
} catch { Log "T3 restart error: $_" }

# [1..N] stage-close attempts
$overall = $false
for ($i = 1; $i -le $MaxAttempts; $i++) {
  Log "attempt $i : npx tsx scripts/stage-close.mts M6 --allow-full-access --via-t3"
  Push-Location $root
  $out = & npx.cmd tsx scripts/stage-close.mts M6 --allow-full-access --via-t3 2>&1
  $code = $LASTEXITCODE
  Pop-Location
  $out | Add-Content -Path $log -Encoding UTF8
  $overall = ($code -eq 0)
  Log "attempt $i exit=$code overallPass=$overall"
  if ($overall) { break }
  if ($i -lt $MaxAttempts) { Log "gap wait $GapMinutes min"; Start-Sleep -Seconds ($GapMinutes * 60) }
}

Log "=== rerun done overallPass=$overall ==="
exit $(if ($overall) { 0 } else { 1 })
