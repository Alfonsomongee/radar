<#
.SYNOPSIS
  Runs the radar pipeline jobs locally (manual replacement for the GitHub Actions workflows).

.DESCRIPTION
  Same steps as .github/workflows/{weekly,daily,backfill}.yml, run from this PC with the
  secrets of the git-ignored .env at the repository root. Every run writes a log under logs/
  (git-ignored) and sends a Telegram message if a step fails.

  Jobs:
    semanal   prices + FX + VIX + dq + publication, fundamentals, short interest and forensic
              alarms (context), scoring/strategy/ledger,
              Telegram summary, LLM analyst and devil's-advocate review of the new signals,
              attention log (none of these block), then one hour of Tiingo backfill.
    diario    daily ledger and alerts (signal states, stops, earnings).
    backfill  Tiingo history for the backtest. -Horas N repeats it N times, one per hour
              (the free plan allows ~50 symbols per hour and 500 per month: about 10 hours a month).
    estado    Tiingo coverage report (what the backtest history already covers).
    vista     on-demand day view (ADR-0016): only if the web has a pending request (the
              «Radar vista del dia» task runs it every 15 minutes); -Ahora computes it now.
              Never generates signals.

.EXAMPLE
  .\scripts\radar.ps1 semanal
  .\scripts\radar.ps1 backfill -Horas 10
#>
param(
  [Parameter(Position = 0, Mandatory = $true)]
  [ValidateSet("semanal", "diario", "backfill", "estado", "vista")]
  [string]$Job,
  [string]$AsOf = "",
  [int]$Horas = 1,
  [switch]$SinBackfill,
  [switch]$Ahora
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Pipeline = Join-Path $Root "pipeline"
$Logs = Join-Path $Root "logs"
New-Item -ItemType Directory -Force -Path $Logs | Out-Null
$Stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$Log = Join-Path $Logs "$Job`_$Stamp.log"
# The day view is polled every 15 minutes: one appended log instead of ~60 files a day.
if ($Job -eq "vista") { $Log = Join-Path $Logs "vista.log" }
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONUTF8 = "1"

if (-not (Test-Path (Join-Path $Root ".env"))) {
  Write-Host "Falta el archivo .env en $Root (copia .env.example y rellena las claves)." -ForegroundColor Red
  exit 2
}
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Write-Host "No encuentro 'uv'. Instálalo a nivel de usuario: https://docs.astral.sh/uv/" -ForegroundColor Red
  exit 2
}

function Write-Log([string]$Text) {
  $line = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $Text
  Write-Host $line -ForegroundColor Cyan
  Add-Content -Path $Log -Value $line -Encoding utf8
}

# Runs `uv run --no-dev radar <args>` in pipeline/, mirrors output to the log, returns the exit code.
function Invoke-Radar([string[]]$RadarArgs) {
  Write-Log ("radar " + ($RadarArgs -join " "))
  Push-Location $Pipeline
  try {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & uv run --no-dev radar @RadarArgs 2>&1 | ForEach-Object {
      $s = "$_"
      Write-Host $s
      Add-Content -Path $Log -Value $s -Encoding utf8
    }
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    return $code
  } finally {
    Pop-Location
  }
}

function Send-Failure([string]$What) {
  $msg = "Radar S&P 500: fallo en $What (ejecución local, log: logs\$(Split-Path -Leaf $Log))"
  Write-Log $msg
  [void](Invoke-Radar @("notify", "test", "--message", $msg))
}

# Step that must succeed: stops the job (and notifies) when it fails.
function Step([string]$Name, [string[]]$RadarArgs) {
  $code = Invoke-Radar $RadarArgs
  if ($code -ne 0) {
    Send-Failure "la ejecución $Job, paso '$Name' (código $code)"
    exit $code
  }
}

function Backfill-Hours([int]$N) {
  for ($i = 1; $i -le $N; $i++) {
    Write-Log "Backfill de Tiingo: hora $i de $N"
    $code = Invoke-Radar @("backfill", "tiingo")
    if ($code -ne 0) { Send-Failure "el backfill de Tiingo (código $code)"; return $code }
    if ($i -lt $N) {
      Write-Log "Esperando 61 minutos para el siguiente bloque del presupuesto horario..."
      Start-Sleep -Seconds 3660
    }
  }
  return 0
}

# Keep the PC awake while this script runs (a laptop that sleeps drops the connection to Supabase
# halfway through the weekly publication). Per process, no admin rights; Windows restores it on exit.
try {
  Add-Type -Namespace Radar -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
  [void][Radar.Power]::SetThreadExecutionState([uint32]"0x80000001")  # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
} catch {
  Write-Host "Aviso: no he podido impedir el reposo del equipo; no lo suspendas mientras corre." -ForegroundColor Yellow
}

# The weekly and daily jobs share the Finnhub and EDGAR quotas with the day view: while one of them
# runs (lock younger than 4 hours), a pending day view waits for the next 15-minute poll.
$Lock = Join-Path $Logs "radar.lock"
if ($Job -eq "vista" -and -not $Ahora -and (Test-Path $Lock) -and ((Get-Item $Lock).LastWriteTime -gt (Get-Date).AddHours(-4))) {
  exit 0
}
if ($Job -in @("semanal", "diario")) { Set-Content -Path $Lock -Value $Job -Encoding utf8 }

Write-Log "Inicio: $Job (log en $Log)"
Push-Location $Pipeline
& uv sync --locked --no-dev --quiet
if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Log "uv sync falló"; exit 1 }
Pop-Location

switch ($Job) {
  "semanal" {
    Step "precios, EURUSD, VIX, dq y publicación" @("run", "weekly", "--to", "prices")
    Step "fundamentales (presentaciones nuevas)" @("ingest", "fundamentals")
    # Context only (ADR-0015): short interest and forensic alarms never block the week.
    $code = Invoke-Radar @("ingest", "short-interest")
    if ($code -ne 0) { Write-Log "Aviso: posiciones cortas de FINRA sin actualizar (código $code; no bloquea la semana)" }
    $code = Invoke-Radar @("ingest", "forensic")
    if ($code -ne 0) { Write-Log "Aviso: alarmas forenses de EDGAR sin actualizar (código $code; no bloquea la semana)" }
    # PowerShell 5.1 drops an empty-string argument to native programs: add --as-of only with a date.
    $scoring = @("run", "scoring", "--publish", "--notify")
    if ($AsOf) { $scoring += @("--as-of", $AsOf) }
    Step "puntuación, estrategia, registro y resumen" $scoring
    $code = Invoke-Radar @("llm", "--publish", "--notify")
    if ($code -ne 0) { Write-Log "Aviso: el analista LLM terminó con código $code (no bloquea la semana)" }
    # ADR-0016: devil's-advocate review of the new signals (Telegram) and attention log; never block.
    $code = Invoke-Radar @("review", "--publish", "--notify")
    if ($code -ne 0) { Write-Log "Aviso: la revisión crítica terminó con código $code (no bloquea la semana)" }
    $code = Invoke-Radar @("ingest", "attention", "--publish")
    if ($code -ne 0) { Write-Log "Aviso: el registro de atención no se ha actualizado (código $code; no bloquea la semana)" }
    $code = Invoke-Radar @("ingest", "factors")
    if ($code -ne 0) { Write-Log "Aviso: los factores de Fama y French no se han actualizado (código $code; no bloquea la semana)" }
    if (-not $SinBackfill) { [void](Backfill-Hours 1) }
  }
  "diario" {
    Step "registro diario y avisos" @("run", "daily")
  }
  "backfill" {
    $code = Backfill-Hours $Horas
    if ($code -ne 0) { exit $code }
  }
  "estado" {
    [void](Invoke-Radar @("backfill", "report"))
  }
  "vista" {
    $vista = @("run", "dayview", "--publish", "--notify")
    if (-not $Ahora) { $vista += "--pending-only" }
    $code = Invoke-Radar $vista
    if ($code -ne 0) { Send-Failure "la vista del día (código $code)"; exit $code }
  }
}
if ($Job -in @("semanal", "diario")) { Remove-Item -Path $Lock -ErrorAction SilentlyContinue }
Write-Log "Fin: $Job sin errores"
