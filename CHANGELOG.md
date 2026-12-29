# Changelog

## 0.7.0 — 2026-12-29

- Desktop: added Ask agent for PDF excerpts and whole papers using an eligible ChatGPT plan. The reader sends the entire PDF only when selected for a question.
- Updated the Vite and parse5 build dependencies to address security advisories.

## 0.6.0 — 2026-12-27

- Desktop, Chrome and VS Code keep link previews at least 10 pixels from the pointer and adjust their size to keep the hovered link visible when space allows.
- A floating return button restores the reading position after following an internal PDF link, including after opening an external reference.

## 0.5.0 — 2026-12-09

- Updated the desktop runtime to Electron 45.6.2 and the PDF renderer in every edition to PDF.js 6.5.438.
- Restricted PDF links and renderer network access, hardened local file and profile handling, and bounded PDF opening and print preparation.
- Chrome clears reading history across tabs consistently and revokes optional site access when PDF tab titles are turned off.
- VS Code confines SyncTeX source navigation to the associated project and reads PDF geometry in a sandboxed worker.
- Release CI checks build dependencies for high and critical advisories and verifies the platform and version of release artifacts by filename.
- The Debian installer declares the ALSA, GBM and udev libraries required by the desktop runtime.

## 0.4.1 — 2026-12-09

- Rewrote the project README with shorter installation and build instructions.

## 0.4.0 — 2026-11-22

- Desktop and Chrome: added keyboard shortcuts for page jumps, search matches, Fit Page, and 100% zoom.
- Desktop and Chrome: added a default zoom setting for PDFs without a saved reading position.
- Desktop and Chrome: save text highlights and notes locally by PDF contents, with controls to revisit, edit, and delete them.

## 0.3.5 — 2026-11-22

- Desktop and Chrome: Ctrl+mouse wheel zooms the PDF pane under the pointer while the reader controls stay at their usual size. Cmd+mouse wheel also works on macOS.

## 0.3.4 — 2026-11-18

- VS Code: restored the Show in PDF row above the current source line as an optional setting, disabled by default. Enable `marginPdf.showInPdfCodeLens` in settings; the gutter lightbulb has its own independent toggle.

## 0.3.3 — 2026-11-18

- VS Code: moved Show in PDF from the status bar to the native lightbulb menu beside the source line number. The action uses the existing gutter without adding a row or shifting source text.

## 0.3.2 — 2026-11-18

- VS Code: moved Show in PDF from a moving CodeLens row to the status bar, keeping source lines stationary. The line-number context menu remains available.
- VS Code: PDF scrollbars have opaque, outlined thumbs with contrasting colors in light, dark and high-contrast themes.

## 0.3.1 — 2026-11-17

- VS Code: Ctrl+mouse-wheel zooms the PDF pane under the pointer without changing the source editor or interface scale. Ordinary wheel scrolling is unchanged.

## 0.3.0 — 2026-11-17

- VS Code: added Show in PDF to the LaTeX line-number context menu and above the current source line.
- VS Code: the current-line link can be disabled with `marginPdf.showInPdfCodeLens`; both controls use the compiled SyncTeX mapping and preserve source focus and selection.
- VS Code: Ctrl/Cmd+plus and minus zoom the selected PDF pane while leaving the editor and interface scale unchanged.

## 0.2.0 — 2026-11-11

- Removed promotional copy and visible pane names across editions.
- Right-aligned search bars use at most half the pane width.
- Chrome: optional PDF titles in browser tabs, with domain rules prefilled with arxiv.org; removed in-memory reload controls and added a GitHub link in settings.
- VS Code: one toolbar without a document title; update messages appear in that toolbar, can be dismissed, and expire after 15 seconds.
- Prebuilt Windows, macOS, Linux, Chrome and VS Code packages are available on GitHub Releases, with SHA-256 checksums. Desktop installers are unsigned.
- Release filenames are normalized before generating checksums so they match GitHub's download names.

## 0.1.0 — 2026-11-11

First public source release of Margin PDF.

- Desktop reader with selectable link previews, independent split panes, search, outlines, thumbnails and reading-position restoration.
- Five appearance skins, independent workspace layouts and a compact reading mode.
- Automatic reload when a local PDF is rebuilt, preserving pane positions and zoom.
- Immediate reading-position capture after navigation, so reload, layout changes and recovery retain the selected page even when scroll events are delayed.
- Chrome extension using Chrome 151+ PDF integration, with one compact toolbar, active-pane page/zoom controls, downloads, printing and local preferences.
- Chrome keyboard and browser zoom controls scale the active PDF pane while the toolbar stays fixed; the document title appears in the middle of the bar when space allows.
- VS Code custom PDF editor with forward and reverse SyncTeX in trusted local workspaces.
- Sequential print preparation with bounded 150 DPI tiles, supporting long documents and large sheets without a document-wide raster or page-count cutoff.
- Sandboxed desktop renderer, bundled PDF workers/codecs, third-party notices and platform packaging checks.

Desktop installers built by the ordinary CI workflow are unsigned test builds. Store listings, AUR distribution, signed installers and automatic desktop updates are not yet published.
