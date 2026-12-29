# Margin PDF

Margin PDF: A reader built for papers.

Preview internal PDF links by hovering, or Ctrl-click (Cmd-click on macOS) to open the target in a second pane. Each pane has its own zoom, search, and navigation history.

## Install

Download your edition from [GitHub Releases](https://github.com/nmoynihan/margin-pdf/releases/latest).

| Edition | Installation                                                                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop | Run the Windows x64 installer, open the macOS DMG for Intel or Apple Silicon, or use the Linux x64 AppImage, Debian package, or Arch package.                       |
| Chrome  | On Chrome 151 or later, extract the ZIP and use **Load unpacked** in `chrome://extensions` with Developer mode enabled. [Chrome guide](extensions/chrome/README.md) |
| VS Code | Open **Extensions: Install from VSIX…** from the Command Palette and select the downloaded VSIX. [VS Code guide](extensions/vscode/README.md)                       |

Desktop installers are unsigned. Each release includes SHA-256 checksums.

Desktop and Chrome save highlights and notes locally. The desktop app reloads PDFs as they change on disk. The VS Code extension supports forward and reverse SyncTeX in trusted local LaTeX workspaces.

In the desktop reader, select text, right-click and choose **Ask agent** to ask ChatGPT about a passage. Sign in with an eligible ChatGPT Plus or Pro plan. Select **Include entire PDF** to send the current file with your question. PDFs sent to ChatGPT must be under 50 MB.

## Build from source

Use Node.js 24 or later.

```sh
npm ci
npm run dev
```

Run `npm run dist:linux`, `npm run dist:win`, or `npm run dist:mac` on the matching desktop platform. Run `npm run dist:chrome` or `npm run dist:vscode` for the extensions. Packages go in `dist/`. On Arch and Omarchy, `./install.sh` builds and installs the desktop app.

[Changelog](CHANGELOG.md) · [Contributing and tests](CONTRIBUTING.md) · [Security](SECURITY.md) · [Issues](https://github.com/nmoynihan/margin-pdf/issues) · [MIT license](LICENSE)
