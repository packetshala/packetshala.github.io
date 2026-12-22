<#
Tests the Microsoft Store package on a real Windows computer: installs it, uses it like a user would
and removes it again. Run by .github/workflows/store.yml in Windows PowerShell as administrator.

The Store signs the package that it publishes; for this test sign_for_test.ps1 signs a copy.
#>
param(
  [Parameter(Mandatory)][string]$Package,
  [string]$Out = "store-test"
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$base = "http://127.0.0.1:8321"  # STORE_PORT in backend/packetshala_launcher.py
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path $Out).Path

function Check([string]$what, [bool]$ok, $got) {
  if (-not $ok) { throw "NOT OK: $what (got: $got)" }
  Write-Host "  ok  $what"
}

function Http([string]$method, [string]$path, $body) {
  $call = @{ Method = $method; Uri = "$base$path"; UseBasicParsing = $true; TimeoutSec = 60 }
  if ($null -ne $body) { $call.Body = ConvertTo-Json $body -Depth 8 -Compress; $call.ContentType = "application/json" }
  try { $r = Invoke-WebRequest @call; return @{ code = [int]$r.StatusCode; text = $r.Content } }
  catch {
    if (-not $_.Exception.Response) { return @{ code = 0; text = "$_" } }
    return @{ code = [int]$_.Exception.Response.StatusCode; text = "$($_.ErrorDetails.Message)" }
  }
}

function Save-Screen([string]$name) {
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $s = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $img = New-Object System.Drawing.Bitmap $s.Width, $s.Height
    [System.Drawing.Graphics]::FromImage($img).CopyFromScreen($s.Location, [System.Drawing.Point]::Empty, $s.Size)
    $img.Save("$Out\$name.png")
  } catch { Write-Host "  (no screenshot: $_)" }
}

function Start-App {
  Start-Process explorer.exe "shell:AppsFolder\$family!PacketShala"  # the same as clicking it in the Start menu
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 1
    $h = Http GET "/api/health"
    if ($h.code -eq 200) { Write-Host "  started after $($i + 1) s"; return ConvertFrom-Json $h.text }
  }
  Save-Screen "did-not-start"
  Get-Content "$state\packetshala.log" -ErrorAction SilentlyContinue
  throw "PacketShala did not start"
}

function Get-Window {
  for ($i = 0; $i -lt 60; $i++) {
    $w = Get-Process PacketShala -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if ($w) { return $w }
    Start-Sleep -Milliseconds 500
  }
  Save-Screen "no-window"
  throw "NOT OK: no window after 30 s"
}

function Read-Window($w) {  # the text that a screen reader would find in the window
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($w.MainWindowHandle)
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  return ($all | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) -join " | "
}

function Close-App {
  (Get-Window).CloseMainWindow() | Out-Null
  for ($i = 0; $i -lt 30 -and (Get-Process PacketShala -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 1 }
  $left = @(Get-Process PacketShala -ErrorAction SilentlyContinue).Count
  Get-Process PacketShala -ErrorAction SilentlyContinue | Stop-Process -Force
  Check "closing the window ends the app" ($left -eq 0) "$left process(es) still running"
}

# --- sign a copy and install it
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path $Package).Path)
$reader = New-Object System.IO.StreamReader ($zip.Entries | Where-Object FullName -eq "AppxManifest.xml").Open()
[xml]$manifest = $reader.ReadToEnd()
$reader.Dispose(); $zip.Dispose()
$id = $manifest.Package.Identity
$version = $id.Version -replace "\.0$", ""
Write-Host "Package $($id.Name) $($id.Version) by $($id.Publisher)"

$signed = & "$PSScriptRoot\sign_for_test.ps1" -Package $Package -Out $Out
Add-AppxPackage -Path $signed
$app = Get-AppxPackage -Name $id.Name
$family = $app.PackageFamilyName
$state = "$env:LOCALAPPDATA\Packages\$family\LocalState"
Check "installed" ($null -ne $app) "nothing"
Write-Host "  in $($app.InstallLocation)"

# --- first start
$h = Start-App
Check "the packaged version runs" ($h.version -eq $version) $h.version
Check "data is in the package's own folder" ($h.db -eq "$state\packetshala.db") $h.db
Check "and really on the disk there" (Test-Path "$state\packetshala.db") "no file"
Check "nothing is written to the normal AppData folder" (-not (Test-Path "$env:LOCALAPPDATA\PacketShala")) "$env:LOCALAPPDATA\PacketShala exists"
$i = ConvertFrom-Json (Http GET "/api/app/info").text
Check "it knows that it comes from the Store" ($i.store -and $i.desktop -and -not $i.exe) (ConvertTo-Json $i -Compress)
foreach ($r in @(@("GET", "/api/app/update/check"), @("POST", "/api/app/update/download"), @("POST", "/api/app/update/apply"))) {
  $x = Http $r[0] $r[1]
  Check "no self-update: $($r[1])" ($x.code -eq 400 -and $x.text -match "Microsoft Store") "$($x.code) $($x.text)"
}
$page = Http GET "/"
Check "the app page loads" ($page.text -match '<div id="root">') $page.code

# --- the window
$w = Get-Window
Check "the window is open" ($w.MainWindowTitle -match "^PacketShala") $w.MainWindowTitle
$text = ""
for ($n = 0; $n -lt 20 -and $text -notmatch "Welcome to PacketShala"; $n++) {
  Start-Sleep -Seconds 2
  try { $text = Read-Window $w } catch { $text = "(could not read the window: $_)" }
}
Save-Screen "window"
Check "the window shows the Dashboard" ($text -match "Welcome to PacketShala" -and $text -match "Open simulator") $text.Substring(0, [Math]::Min(600, $text.Length))
$web = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like "*$family*" })
Check "it shows the page itself (WebView2, not the browser) and keeps its files in the package folder" ($web.Count -gt 0) "no WebView2 process; see the log"

# --- the AI assistant can reach both services from inside the package (a made-up key must be refused with 401)
foreach ($c in @(@{ provider = "claude"; api_key = "sk-ant-ci-not-a-real-key" }, @{ provider = "gemini"; gemini_key = "AQ.CiNotARealKeyNotARealKeyNotARealKey1" })) {
  Http PUT "/api/ai/config" $c | Out-Null
  $x = Http POST "/api/ai/test" @{}
  Check "AI service $($c.provider) answers" ($x.code -eq 401) "$($x.code) $($x.text)"
}

# --- data survives closing and opening (the second time the window is closed as soon as it appears)
Http POST "/api/projects" @{ name = "Kept lab"; data = @{ devices = @{}; links = @() } } | Out-Null
Close-App
Start-App | Out-Null
$p = Http GET "/api/projects"
Check "a saved project is there after a restart" ($p.text -match "Kept lab") $p.text
Close-App
Write-Host "--- packetshala.log"; Get-Content "$state\packetshala.log"

# --- uninstall
Remove-AppxPackage -Package $app.PackageFullName
Start-Sleep -Seconds 3
Check "uninstalling removes the app and its data" (-not (Get-AppxPackage -Name $id.Name) -and -not (Test-Path $state)) "something is left"
Write-Host "The Store package works."
