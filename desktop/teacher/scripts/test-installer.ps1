# Installs, runs, updates and removes the built app on this Windows PC.
#   pwsh scripts/test-installer.ps1 [-OldVersion 0.2.6]
# Needs dist/ from "npm run dist". Meant for the CI machine: it removes the app at the end.
param([string]$OldVersion = "0.2.6")
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $root "dist"
$version = (Get-Content "$root/package.json" -Raw | ConvertFrom-Json).version
$setup = Join-Path $dist "Atomic-Pathshala-Setup-$version.exe"
$feed = "https://pub-dfdc1ecb5e9b4183a8dc9ac9cc695380.r2.dev/desktop"
$shots = Join-Path $dist "evidence"; New-Item -ItemType Directory -Force $shots | Out-Null
$data = Join-Path $env:APPDATA "Atomic Pathshala Teacher"
$script:fail = 0; $rows = @()
function Check($ok, $name, $detail = "") { if (-not $ok) { $script:fail++ }; $r = if ($ok) { "PASS" } else { "FAIL" }; Write-Host "$r`: $name $detail"; $script:rows += "| $name | $r | $detail |" }
function Installed { Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "Atomic Pathshala*" } | Select-Object -First 1 }
function ExePath { $i = Installed; if (-not $i) { return $null }; $u = ($i.UninstallString -replace '^"([^"]+)".*', '$1'); Join-Path (Split-Path $u) "Atomic Pathshala.exe" }
function WaitFor($seconds, $test) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep -Milliseconds 700 }; return $false }
function Remove-App { $i = Installed; if (-not $i) { return }; $u = ($i.UninstallString -replace '^"([^"]+)".*', '$1'); Start-Process $u "/S" -Wait; WaitFor 60 { -not (Installed) } | Out-Null; Start-Sleep 2 }
function Smoke($exe) { $out = Join-Path $env:TEMP "smoke.txt"; $p = Start-Process $exe "--smoke" -PassThru -RedirectStandardOutput $out; if (-not $p.WaitForExit(90000)) { $p.Kill() }; $l = Get-Content $out | Where-Object { $_ -like "ATOMIC_SMOKE*" }; if ($l) { return ($l -replace "^ATOMIC_SMOKE ", "") | ConvertFrom-Json } }
function Shot($name) { Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $m = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($m); $g.CopyFromScreen(0, 0, 0, 0, $m.Size); $m.Save((Join-Path $shots "$name.png")) }
function CloseApp { Get-Process "Atomic Pathshala" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.CloseMainWindow() | Out-Null }; WaitFor 30 { -not (Get-Process "Atomic Pathshala" -ErrorAction SilentlyContinue) } }

# --- Fresh install ---
Remove-App
$p = Start-Process $setup "/S" -PassThru -Wait
Check ($p.ExitCode -eq 0) "Fresh installation" "exit $($p.ExitCode)"
$exe = ExePath
Check ($exe -and (Test-Path $exe)) "App files installed" (Split-Path $exe)
Check ($exe -like "$env:LOCALAPPDATA*") "Installed for the user only (no administrator rights needed)"
$v = (Get-Item $exe).VersionInfo
Check ($v.ProductName -eq "Atomic Pathshala" -and $v.ProductVersion -like "$version*") "Name and version" "$($v.ProductName) $($v.ProductVersion)"
Check ($v.CompanyName -eq "Atomic Pathshala") "Publisher field" $v.CompanyName
Check (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Atomic Pathshala.lnk") "Start Menu shortcut"
Check (Test-Path (Join-Path ([Environment]::GetFolderPath("Desktop")) "Atomic Pathshala.lnk")) "Desktop shortcut"
$bad = Get-ChildItem (Split-Path $exe) -Recurse -File | Where-Object { $_.Name -match '\.(map|pdb|env|ts)$|^ffprobe' }
Check (-not $bad) "No development files in the installation" ($bad.Name -join ",")
Check (Test-Path (Join-Path (Split-Path $exe) "resources\ffmpeg\ffmpeg.exe")) "Class encoder included"
Write-Host "Signature: $((Get-AuthenticodeSignature $setup).Status)"

# --- First launch, on the real portal ---
$s = Smoke $exe
Check ($s.loaded -and -not $s.error) "First launch opens the live portal" "$($s.url -replace '\?.*') $($s.error)"
Check ($s.bridge.info.appVersion -eq $version) "Desktop features available on the portal"
Check ($s.bridge.encoder.available) "Class encoder works" "$($s.bridge.encoder.chosen)"
$env:ATOMIC_NO_UPDATES = "1"
$t = Get-Date
Start-Process "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Atomic Pathshala.lnk"
$up = WaitFor 40 { Get-Process "Atomic Pathshala" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } }
$sec = [math]::Round(((Get-Date) - $t).TotalSeconds, 1)
Check $up "Launches from the Start Menu shortcut" "window after ~$sec s"
Start-Sleep 20; Shot "installed-app"
$ps = Get-Process "Atomic Pathshala"
Write-Host "Memory on the sign-in page: $([math]::Round(($ps | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB)) MB private in $($ps.Count) processes"
$c1 = ($ps | Measure-Object CPU -Sum).Sum; Start-Sleep 10; $c2 = (Get-Process "Atomic Pathshala" | Measure-Object CPU -Sum).Sum
Write-Host "CPU when idle: $([math]::Round(($c2 - $c1) * 10, 1)) % of one core"
Check (CloseApp) "Closes completely, nothing left running"

# --- Uninstall, reinstall ---
New-Item -ItemType Directory -Force $data | Out-Null; Set-Content "$data\keep-me.txt" "x"
$dir = Split-Path $exe; Remove-App
Check (-not (Installed) -and -not (Test-Path $exe)) "Uninstallation"
Check (-not (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Atomic Pathshala.lnk")) "Shortcut removed"
Start-Process $setup "/S" -Wait; $exe = ExePath
Check ($exe -and (Smoke $exe).loaded) "Reinstallation"
Check (Test-Path "$data\keep-me.txt") "User data kept across uninstall and reinstall"

# --- A tampered update must be refused ---
Remove-Item Env:ATOMIC_NO_UPDATES
$www = Join-Path $env:TEMP "atomic-feed"; Remove-Item $www -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory $www | Out-Null
$name = Split-Path $setup -Leaf
Copy-Item $setup $www
$bytes = [IO.File]::Open("$www\$name", "Open", "ReadWrite"); $bytes.Position = $bytes.Length - 1000; $bytes.WriteByte(1); $bytes.WriteByte(2); $bytes.WriteByte(3); $bytes.Close()
(Get-Content "$dist\latest.yml" -Raw) -replace "(?m)^version: .*$", "version: 99.0.0" | Set-Content "$www\latest.yml"
$srv = Start-Process node "`"$PSScriptRoot\serve-folder.mjs`" `"$www`" 8765" -PassThru -WindowStyle Hidden
$env:ATOMIC_UPDATE_URL = "http://127.0.0.1:8765"
Remove-Item "$data\logs\app-*.log" -ErrorAction SilentlyContinue
Start-Process $exe
$refused = WaitFor 120 { (Get-Content "$data\logs\app-*.log" -ErrorAction SilentlyContinue) -match "checksum mismatch" }
Check $refused "Tampered update is refused (checksum)"
CloseApp | Out-Null; Start-Sleep 8
Check ((Get-Item (ExePath)).VersionInfo.ProductVersion -like "$version*" -and (Smoke (ExePath)).loaded) "App still works after a refused update"
Stop-Process $srv -Force; Remove-App
Get-ChildItem $env:LOCALAPPDATA -Directory -Filter "*-updater" | Where-Object { $_.Name -like "atomic*" } | Remove-Item -Recurse -Force

# --- Update from the version students have now ---
$old = Join-Path $env:TEMP "old-setup.exe"
Invoke-WebRequest "$feed/Atomic-Pathshala-Setup-$OldVersion.exe" -OutFile $old
$yml = (Invoke-WebRequest "$feed/latest.yml").Content; if ($yml -is [byte[]]) { $yml = [Text.Encoding]::UTF8.GetString($yml) }
if ($yml -match "version: $([regex]::Escape($OldVersion))\b") {
  $sha = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash([IO.File]::ReadAllBytes($old)))
  Check ($yml.Contains($sha)) "Live $OldVersion download matches its published checksum"
}
Start-Process $old "/S" -Wait
Check ((Get-Item (ExePath)).VersionInfo.ProductVersion -like "$OldVersion*") "Old version $OldVersion installed"
$srv = Start-Process node "`"$PSScriptRoot\serve-folder.mjs`" `"$dist`" 8765" -PassThru -WindowStyle Hidden
Start-Process (ExePath)
$size = (Get-Item $setup).Length
$got = WaitFor 180 { Get-ChildItem "$env:LOCALAPPDATA\atomic*-updater\pending\*.exe" -ErrorAction SilentlyContinue | Where-Object { $_.Length -eq $size -and $_.Name -notlike "temp-*" } }
Check $got "Old version downloads the update in the background"
Start-Sleep 5; CloseApp | Out-Null
$done = WaitFor 120 { try { (Get-Item (ExePath)).VersionInfo.ProductVersion -like "$version*" } catch { $false } }
Check $done "Update installs when the app is closed ($OldVersion → $version)"
Start-Sleep 5
$s = Smoke (ExePath)
Check ($s.loaded -and $s.bridge.info.appVersion -eq $version) "Updated app starts"
Check (Test-Path "$data\keep-me.txt") "User data kept across the update"
Check (@(Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" | Where-Object { $_.DisplayName -like "Atomic Pathshala*" }).Count -eq 1) "One copy installed after the update"
Stop-Process $srv -Force; Remove-Item Env:ATOMIC_UPDATE_URL
Remove-App
@("# Installer verification — $version", "", "$((Get-CimInstance Win32_OperatingSystem).Caption) $([Environment]::OSVersion.Version)", "", "| Test | Result | Detail |", "|---|---|---|") + $rows | Set-Content "$shots\installer-verification.md"
Write-Host "$($rows.Count - $script:fail) passed, $script:fail failed"
exit [int]($script:fail -gt 0)
