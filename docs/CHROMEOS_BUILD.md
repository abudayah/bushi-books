# Building Bushi Books for ChromeOS / Chromium OS

ChromeOS runs Linux applications inside **Crostini** (the Debian Linux container).
Bushi Books ships two Linux artifacts, both built from the same Electron codebase
as the macOS and Windows packages:

| Artifact | Architectures | Use |
| --- | --- | --- |
| `BushiBooks-<version>-x64.deb` / `-arm64.deb` | x64, arm64 | Native install inside Crostini (recommended on Chromebooks) |
| `BushiBooks-<version>-x64.AppImage` / `-arm64.AppImage` | x64, arm64 | Portable run on any Linux desktop, including Crostini |

## Build

From the repository root (macOS, Linux, or Windows host — electron-builder
cross-packages Linux artifacts):

```bash
npm ci
npm run package:chromeos
```

Artifacts land in `release/`. The command runs the renderer/main build first and
then `electron-builder --linux deb AppImage --x64 --arm64`. macOS (`package:mac`)
and Windows (`package:win`) targets are unaffected.

Pick the architecture that matches the Chromebook's Linux container:
Intel/AMD Chromebooks → `x64`; ARM Chromebooks (e.g. Kompanio, Snapdragon) → `arm64`.
Check inside the Linux terminal with `uname -m` (`x86_64` → x64, `aarch64` → arm64).

## Install on a Chromebook

1. Settings → About ChromeOS → enable **Linux development environment** (Crostini).
2. Copy the `.deb` into the Linux files folder, then in the Linux terminal:

   ```bash
   sudo apt install ./BushiBooks-1.0.15-arm64.deb
   ```

   `apt` pulls the declared GTK/NSS/secret-service dependencies automatically.
3. Launch **Bushi Books** from the ChromeOS launcher (Linux apps section), or run
   `bushi-books` in the terminal.

### AppImage alternative

```bash
sudo apt install libfuse2          # once, if FUSE is not present
chmod +x BushiBooks-1.0.15-arm64.AppImage
./BushiBooks-1.0.15-arm64.AppImage
```

If the container forbids FUSE mounts, run it self-extracting instead:
`./BushiBooks-*.AppImage --appimage-extract-and-run`.

## Sandbox note

The `.deb` installs the Electron `chrome-sandbox` helper setuid-root, which is the
supported configuration on Crostini. On hardened containers where unprivileged
user namespaces are disabled and setuid is blocked, launch once with
`bushi-books --no-sandbox` to confirm the app itself works, then prefer restoring
the sandbox helper (`sudo chmod 4755 /opt/Bushi\ Books/chrome-sandbox`) over
running unsandboxed permanently.

## Microphone ("Tell Bushi")

Crostini exposes the microphone to Linux apps only when ChromeOS microphone
permission is granted for the Linux container (Settings → Linux → microphone).
Read-aloud and reading work regardless; voice input needs that permission.