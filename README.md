# Bushi Books

**Bushi Books** is a local-first Electron desktop app where kids (ages 1–12) can create, read, and export original illustrated **Chapter Books** and **Graphic Novels** powered by Alibaba Cloud AI — featuring five kid-friendly themes (Classic, Ocean, Forest, Sunset, and Lavender), full English (LTR) & Arabic (RTL) support, a realistic page-flip book viewer, distraction-free full-screen Reading Mode, offline PDF export, and Dad's PIN-protected Settings.

## Features

- **Kid-Friendly & Local-First (No Sign-In):** Create local profiles with just a Name, Age (1–12), and cute avatar. The child's name automatically appears as the Book Author.
- **Chapter Books & Graphic Novels:** Choose a format, genre, language (English or Arabic), age (1–12), and length (up to 25 pages). Titles are optional, and Bushi can invent one for the child.
- **Speak Your Story:** Children can dictate an idea in English or Arabic, review and edit the transcript, or type instead. Voice clips are sent to Alibaba Cloud Token Plan for transcription and are not saved by Bushi.
- **Smart Automatic Model Routing:** Kids never see model dropdowns or API settings — the app automatically picks the best configured Alibaba models for outlining, writing, colourful cover art, and page illustrations.
- **Muslim Kids Cultural Respect:** Ships with six built-in `SKILL.md` skills (*Muslim Kids Values & Adab*, *Age-Adaptive Writer*, *Chapter Book & Graphic Novel Pacer*, *Arabic & Tashkeel*, *Book Cover Designer*, *Character Continuity*) in `skills/`, injected into generation prompts.
- **Realistic Book Reader & Full-Screen Reading Mode:** Two-page open spread with realistic page-flip animation (LTR for English, RTL for Arabic), plus a distraction-free Full-Screen Reading Mode with `A-`/`A+` font sizing and Warm Cream Paper / Cozy Night themes.
- **Offline PDF Export:** Save any book as a print-ready PDF with cover, title page, illustrations, and page numbers.
- **Dad Settings (PIN-protected):** Configure the local Alibaba Token Plan API key & endpoint (+ Test Connection), set daily/page caps (max 25), change your grown-up PIN (created on first launch), pick an app theme/language, inspect runtime diagnostics, and check for updates. Skills, steering commands, MCP configs, and smart model routing live in code and ship automatically via GitHub Releases.
- **Auto-Updates via GitHub Releases:** Checks `abudayah/bushi-books` releases on launch. Windows can download and install updates; macOS shows the release download page so the user can install the new `.dmg` manually.

## Development

```bash
npm install
npm run dev
```

## Build & Verify

```bash
npm run typecheck
npm test
npm run build
```

## Packaging

```bash
npm run package:mac   # .dmg + .zip (Apple Silicon arm64 only)
npm run package:win   # NSIS .exe (x64)
npm run package:chromeos  # .deb + .AppImage (x64 + arm64) for ChromeOS (Crostini) / Linux
npm run icons         # regenerate icon.icns / icon.ico from build/icon.png (macOS)
```

### Installing on a Chromebook

1. Settings → About ChromeOS → enable **Linux development environment** (Crostini).
2. Pick the architecture that matches `uname -m` in the Linux terminal (`x86_64` → `x64`, `aarch64` → `arm64`), copy the `.deb` into Linux files, and run `sudo apt install ./BushiBooks-<version>-<arch>.deb`.
3. Launch **Bushi Books** from the launcher (Linux apps). The AppImage is a portable fallback (`chmod +x`, needs `libfuse2`, or run with `--appimage-extract-and-run`).

Voice input needs ChromeOS microphone permission for Linux (Settings → Linux). If a hardened container blocks the Electron sandbox, restore the helper with `sudo chmod 4755 "/opt/Bushi Books/chrome-sandbox"` instead of running with `--no-sandbox` permanently.

## Where things live

| What | Where |
| --- | --- |
| Dad's config, PIN hash, limits | `userData/config.json` |
| Child profiles | `userData/profiles.json` |
| Books and illustrations | `userData/library/<bookId>/book.json` + `assets/` |
| Skills, steering commands, MCP servers, model catalog & routing | in code (`skills/`, `src/shared/catalog.ts`) |
| Architecture, high-level design diagrams & AI terminology | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |
| Desktop design system (themes, tokens, components) | [`docs/DESIGN.md`](docs/DESIGN.md) |

Nothing is uploaded anywhere except the Alibaba API calls needed to transcribe an optional voice idea and to write and illustrate a book. Voice recordings are processed for transcription and are not stored by Bushi.

## Releasing Updates

A version tag is the only thing that publishes installers. Ordinary pushes to `main` run validation and both platform builds, but never publish a release.

1. Make sure `main` is checked out, up to date, green, and has a clean working tree.
2. Bump `package.json` and `package-lock.json` together and create the matching tag:
   ```bash
   npm version patch   # or: npm version 1.0.20
   git push origin main --follow-tags
   ```
   `npm version` updates both files, commits the bump, and creates the annotated `vX.Y.Z` tag. Never create a tag without bumping both files: the release workflow rejects any tag whose version does not match `package.json`, `package-lock.json`, and `package-lock.json`'s root package entry.
3. Pushing the `vX.Y.Z` tag starts the Release workflow. It verifies the tag matches the package version and is reachable from `main`, runs lint/typecheck/tests, and builds macOS (Apple Silicon `arm64`) and Windows (`x64`) installers on their native runners.
4. Each platform uploads its installers, updater metadata, blockmaps, and a platform SHA-256 manifest as workflow artifacts.
5. Only after both platform builds succeed, the publish job downloads both artifact sets, requires a `.dmg`, `.zip`, and `.exe`, writes a combined `SHA256SUMS.txt`, and generates build-provenance attestations.
6. The job creates the GitHub Release if it does not exist, or uploads with `--clobber` if it does, then verifies every asset is present and the release is published (not a draft). A failed validation or build fails the publish job with an explicit error instead of silently skipping.

### Recovering a failed release

The tag is immutable. If a run fails, fix the problem on `main` and either create the next version (preferred) or rerun the existing tag after the source is fixed:

```bash
gh workflow run release.yml --ref main -f tag=v1.0.19
```

The dispatch path checks out the existing tag, re-runs the same validation and builds, and republishes missing assets. It refuses tags that are not on `main` or whose package version does not match.

If the tag itself is wrong (for example, it points at a commit whose `package.json` version differs), do **not** delete or move it. Bump to the next version, tag that commit, and push the new tag.

### Optional Windows self-signing

The workflow can sign the Windows installer with a self-signed Authenticode certificate. This is free, but it does **not** make Windows trust the publisher or remove Microsoft SmartScreen warnings. It is useful for attaching a consistent signer identity to the executable, not as a replacement for a trusted code-signing certificate.

Create the certificate once on a Windows machine using PowerShell. Keep the PFX and password private, and do not regenerate the certificate for every release:

```powershell
$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject "CN=Bushi Books" `
  -CertStoreLocation "Cert:\CurrentUser\My" `
  -KeyAlgorithm RSA `
  -KeyLength 3072 `
  -HashAlgorithm SHA256 `
  -NotAfter (Get-Date).AddYears(5)

$pfxPath = Join-Path $HOME "bushi-books-codesign.pfx"
$password = Read-Host "Choose a strong PFX password"
$securePassword = ConvertTo-SecureString -String $password -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $securePassword

$base64Path = Join-Path $HOME "bushi-books-codesign-base64.txt"
[Convert]::ToBase64String([IO.File]::ReadAllBytes($pfxPath)) |
  Set-Content -Path $base64Path -NoNewline
Write-Host "PFX base64 saved to $base64Path"
```

Add these repository secrets under **Settings → Secrets and variables → Actions**:

| Secret | Value |
| --- | --- |
| `WINDOWS_CERTIFICATE_PFX_BASE64` | Entire contents of `bushi-books-codesign-base64.txt` |
| `WINDOWS_CERTIFICATE_PASSWORD` | The PFX password entered above |

Both secrets must be set. When they are absent, the workflow still builds Windows, but the installer is unsigned. The certificate should be kept stable across releases. Losing it or replacing it changes the signing identity.

**Windows update verification:** Because a self-signed certificate is not trusted on a user's machine, the packaged Windows updater sets `verifyUpdateCodeSignature: false` and relies on integrity-only verification (SHA-512 hashes in GitHub's HTTPS-hosted update metadata) rather than a trusted Authenticode certificate chain. This is a deliberate trade-off for a family app: it confirms the downloaded installer matches the metadata published in the same GitHub Release, **but** if the GitHub account or release were ever compromised, the updater would install an attacker's build (the same trust limitation applies to un-notarized macOS builds). If you distribute beyond family, obtain a trusted code-signing certificate (for example via an open-source signing program such as SignPath Foundation, if eligible, or a commercial CA), enable `win.verifyUpdateCodeSignature: true`, set `win.signtoolOptions.publisherName` to the certificate's exact subject, and enable macOS Developer ID signing and notarization before publishing a release.

### First launch on macOS

The macOS build is ad-hoc signed and is not notarized. This avoids the cost of an Apple Developer ID certificate, but macOS may still block the first launch because the app does not have Apple's notarized developer identity.

1. Open the downloaded DMG and move **Bushi Books** to Applications.
2. Try opening the app once. If macOS blocks it, open **System Settings → Privacy & Security** and choose **Open Anyway** for Bushi Books, then confirm the prompt.
3. Only when you have verified the download checksum and still receive a damaged/quarantine error, you can remove the quarantine attribute for this app from Terminal:

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Bushi Books.app"
   ```

Do not disable Gatekeeper globally. Ad-hoc signing and this per-app override do not provide the same trust or security assurances as Developer ID signing and notarization.

### Verify release downloads

Download `SHA256SUMS.txt` from the same GitHub Release as the installer, then verify the file before opening it.

macOS:

```bash
shasum -a 256 -c SHA256SUMS.txt
```

Windows PowerShell:

```powershell
Get-FileHash .\BushiBooks-Setup-1.0.11.exe -Algorithm SHA256
```

For stronger provenance verification, install the [GitHub CLI](https://cli.github.com/) and verify the downloaded installer against this repository's attestation:

```bash
gh attestation verify BushiBooks-1.0.11-arm64.dmg --repo abudayah/bushi-books
gh attestation verify BushiBooks-Setup-1.0.11.exe --repo abudayah/bushi-books
```

Replace the example filenames with the exact assets downloaded from the release. GitHub artifact attestations establish which workflow and source revision produced an asset; they do not make an ad-hoc macOS signature or a self-signed Windows certificate trusted by the operating system.
