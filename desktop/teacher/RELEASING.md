# Releasing the Windows app

## 1. Build and test
1. Raise `version` in `package.json` (always higher than the last release) and add it to `CHANGELOG.md`.
2. Push to a `desktop/…` branch, or run GitHub → Actions → **Windows app**.
3. Continue only if the run is green. Download its `atomic-pathshala-windows` artifact.

## 2. Website release
Easiest: GitHub → Actions → **Windows app** → Run workflow (branch `main`) → *publish*:
- **website** — new downloads get this version; installed apps stay as they are.
- **website and installed apps** — installed apps also update themselves. This can't be undone.

By hand instead:

Installed apps read `latest.yml` and update themselves, so this reaches every user.

1. Unzip the artifact into one folder and compare the installer with `SHA256SUMS.txt`:
   `Get-FileHash .\Atomic-Pathshala-Setup-<version>.exe`
2. From the repository's root, with the storage keys in `.env`:
   `node --env-file=.env node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json desktop/teacher/scripts/publish-release.ts <folder>`
3. Download the app from the site once and open it.

**Going back:** installed apps never move to a lower number. Publish the old code again under a higher version.

## 3. Microsoft Store release
The Store needs an **MSIX or PWA app** product (not "EXE or MSI app"): Microsoft then signs it and delivers updates, free.

1. Partner Center → the product → Product management → **Product identity**.
2. GitHub → Settings → Secrets and variables → Actions → **Variables**: `STORE_IDENTITY_NAME`, `STORE_PUBLISHER`, `STORE_PUBLISHER_NAME`, copied exactly.
3. Run **Windows app**, then upload `Atomic-Pathshala-Store-<version>.appx` under Packages.
4. `runFullTrust` reason: "Desktop (Electron) app; the teacher's class encoder runs as a separate local program."
5. Certification notes: give a test student login.

## 4. Signing the website installer
Without a certificate Windows shows "Unknown publisher". With an OV code-signing certificate in the company's legal name, add the repository secrets `WIN_CSC_LINK` (.pfx as base64) and `WIN_CSC_KEY_PASSWORD`; the next build is signed and time-stamped. Certificates kept on a USB token or in the CA's cloud need that CA's signing tool instead. SmartScreen can still warn until the new publisher has built up a reputation.
