# Installs the Store package with a throw-away certificate, starts it, removes both.
# (In the Store, Microsoft's own signature takes the certificate's place.) Needs administrator rights.
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$src = Get-ChildItem "$root/dist/*.appx" | Select-Object -First 1
$pkg = Join-Path $env:TEMP "store-test.appx"; Copy-Item $src $pkg -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($pkg)
$r = New-Object IO.StreamReader ($zip.GetEntry("AppxManifest.xml").Open()); [xml]$m = $r.ReadToEnd(); $r.Close(); $zip.Dispose()
$id = $m.Package.Identity
Write-Host "Identity $($id.Name) $($id.Version) $($id.Publisher)"
$cert = New-SelfSignedCertificate -Type Custom -Subject $id.Publisher -KeyUsage DigitalSignature -CertStoreLocation Cert:\CurrentUser\My -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
$cer = Join-Path $env:TEMP "t.cer"; Export-Certificate $cert -FilePath $cer | Out-Null
Import-Certificate $cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
$signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1
$ok = $false
try {
  & $signtool sign /fd SHA256 /sha1 $cert.Thumbprint $pkg; if ($LASTEXITCODE) { throw "signtool failed" }
  Add-AppxPackage $pkg
  $a = Get-AppxPackage $id.Name
  $env:ATOMIC_NO_UPDATES = ""
  Start-Process "shell:AppsFolder\$($a.PackageFamilyName)!$($m.Package.Applications.Application.Id)"
  $end = (Get-Date).AddSeconds(45)
  while (-not $ok -and (Get-Date) -lt $end) { Start-Sleep 1; $ok = [bool](Get-Process "Atomic Pathshala" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.Path -like "*WindowsApps*" }) }
  if ($ok) {
    Start-Sleep 12
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size)
    New-Item -ItemType Directory -Force "$root/dist/evidence" | Out-Null; $i.Save("$root/dist/evidence/store-app.png")
  }
  Get-Process "Atomic Pathshala" -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 2; Remove-AppxPackage $a.PackageFullName
} finally {
  Get-ChildItem Cert:\LocalMachine\TrustedPeople | Where-Object Thumbprint -eq $cert.Thumbprint | Remove-Item
  Remove-Item "Cert:\CurrentUser\My\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
}
if ($ok) { Write-Host "PASS: Store package installs and starts" } else { Write-Host "FAIL: Store package did not start"; exit 1 }
