# Does "Update now" really work? Run on Windows by .github/workflows/release.yml.
#
# Puts an EXE in a folder of its own, starts it without a window, saves a note, hands it the new EXE as an update
# file and lets it restart itself. The new version must then answer by itself, with the note still there.
#
#   test_update.ps1 -From old\PacketShala.exe -To dist-exe\PacketShala.exe -Version 1.9.7
#   test_update.ps1 -From a.exe -To b.exe -Version 1.9.7 -Folder "R&D 100% (2)" -Name "PacketShala (1).exe"
param(
  [Parameter(Mandatory)][string]$From,     # the EXE that is installed
  [Parameter(Mandatory)][string]$To,       # the new EXE
  [Parameter(Mandatory)][string]$Version,  # the version that must answer after the update
  [string]$Folder = "PacketShala",
  [string]$Name = "PacketShala.exe",
  [int]$Port = 8771
)
$ErrorActionPreference = "Stop"
$api = "http://127.0.0.1:$Port/api"
$place = Join-Path ([IO.Path]::GetTempPath()) "update-test-$([guid]::NewGuid().ToString('N').Substring(0, 8))"
$dir = Join-Path $place $Folder
$exe = Join-Path $dir $Name

function Get-App {  # version, process and start time of the app that answers on the port
  try {
    $h = Invoke-RestMethod "$api/health" -TimeoutSec 2
    $id = (Get-NetTCPConnection -LocalPort $Port -State Listen | Select-Object -First 1).OwningProcess
    $p = Get-Process -Id $id
    [pscustomobject]@{ Version = $h.version; Path = $p.Path; Run = "$id started $($p.StartTime.ToString('HH:mm:ss.fff'))" }
  } catch { }
}
function Wait-App([int]$Seconds, [string]$OtherThan) {
  $end = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $end) {
    $a = Get-App
    if ($a -and $a.Run -ne $OtherThan) { return $a }
    Start-Sleep -Milliseconds 400
  }
}
function Confirm-That([string]$What, [bool]$Ok) {
  Write-Host "  $(if ($Ok) { 'ok  ' } else { 'FAIL' }) $What"
  if (-not $Ok) { throw "Update test failed: $What" }
}

Write-Host "Update of $Name in the folder '$Folder'"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item -LiteralPath $From -Destination $exe
$env:PACKETSHALA_HEADLESS = "1"  # inherited by the restarted app too
$env:PACKETSHALA_PORT = "$Port"
$done = $false
try {
  Start-Process -FilePath $exe
  $old = Wait-App 60
  Confirm-That "version $($old.Version) starts" ($null -ne $old -and $old.Path -eq $exe)
  Invoke-RestMethod -Method Post "$api/notes" -ContentType "application/json" -Body '{"title":"Written before the update"}' | Out-Null
  $u = Invoke-RestMethod -Method Post "$api/app/update" -ContentType "application/octet-stream" -InFile $To
  Confirm-That "the update file is accepted as version $($u.new)" ($u.new -eq $Version)
  Invoke-RestMethod -Method Post "$api/app/update/apply" | Out-Null
  $new = Wait-App 45 $old.Run
  Confirm-That "the app closes and comes back by itself" ($null -ne $new)
  Confirm-That "it is version $Version, in the same file" ($new.Version -eq $Version -and $new.Path -eq $exe)
  Confirm-That "the note is still there" (@((Invoke-RestMethod "$api/notes") | Where-Object title -eq "Written before the update").Count -eq 1)
  $left = Get-ChildItem -LiteralPath $dir | Where-Object Name -in "PacketShala.new.exe", "PacketShala-update.bat"
  Confirm-That "no update files are left behind" (-not $left)
  $done = $true
} finally {
  if (-not $done) {
    Get-ChildItem -LiteralPath $dir | ForEach-Object { Write-Host "  in the folder: $($_.Name)" }
    Get-Content -LiteralPath (Join-Path $dir "PacketShala-data\packetshala.log") -Tail 20 -ErrorAction SilentlyContinue
  }
  Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($place) } | Stop-Process -Force -ErrorAction SilentlyContinue
  Remove-Item Env:PACKETSHALA_HEADLESS, Env:PACKETSHALA_PORT
}
