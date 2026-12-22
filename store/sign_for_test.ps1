<#
Signs a copy of the Store package so that this Windows computer can install it, and returns the path of the copy.
The certificate is made here for the test and trusted only by this computer. The real package is signed by the Store.
#>
param(
  [Parameter(Mandatory)][string]$Package,
  [string]$Out = "store-test"
)
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path $Out).Path

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path $Package).Path)
$reader = New-Object System.IO.StreamReader ($zip.Entries | Where-Object FullName -eq "AppxManifest.xml").Open()
$publisher = ([xml]$reader.ReadToEnd()).Package.Identity.Publisher
$reader.Dispose(); $zip.Dispose()

$cert = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature -FriendlyName "PacketShala package test" `
  -CertStoreLocation Cert:\CurrentUser\My -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
Export-Certificate -Cert $cert -FilePath "$Out\test.cer" | Out-Null
Import-Certificate -FilePath "$Out\test.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null

$signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\signtool.exe" | Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1 -ExpandProperty FullName
$copy = "$Out\signed-for-this-test.msix"
Copy-Item $Package $copy
& $signtool sign /q /fd SHA256 /sha1 $cert.Thumbprint $copy | Out-Host
if ($LASTEXITCODE) { throw "signtool failed" }

# allow apps that do not come from the Store (this test computer only)
$unlock = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock"
New-Item -Path $unlock -Force | Out-Null
Set-ItemProperty -Path $unlock -Name AllowAllTrustedApps -Value 1 -Type DWord
$copy
