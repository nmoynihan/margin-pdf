# Changelog

## 0.7.0 — 2026-12-29

- Release version synchronized with the desktop and Chrome editions.
- Updated build and packaging dependencies to address security advisories.

## 0.6.0 — 2026-12-27

- Link previews stay at least 10 pixels from the pointer and adjust their size to keep the hovered link visible when space allows.
- A floating return button restores the reading position after following an internal PDF link, including after opening an external reference.

## 0.5.0 — 2026-12-09

- Updated PDF.js to 6.5.438 and moved SyncTeX page geometry parsing into a sandboxed webview worker.
- SyncTeX follows TeX root directives and opens source files within the associated project. New requests cancel superseded lookups.
- Transfer PDF data as binary and tighten webview message, resource, and external-link handling.

## 0.4.1 — 2026-12-09

- Updated the project README with shorter installation and build instructions.

## 0.4.0 — 2026-11-22

- Release version synchronized with the desktop and Chrome editions.

## 0.3.5 — 2026-11-22

- Ctrl+mouse-wheel zoom now uses the same PDF pane handler as the desktop and Chrome editions.

## 0.3.4 — 2026-11-18

- Added an optional Show in PDF CodeLens row above the current LaTeX source line. Enable `marginPdf.showInPdfCodeLens` in VS Code settings; the default is off. The row adds vertical space and follows the primary cursor.
- CodeLens and the gutter lightbulb are now independent settings. The line-number right-click action remains available with either control disabled.

## 0.3.3 — 2026-11-18

- Moved Show in PDF from the status bar to VS Code's native gutter lightbulb menu. Click the lightbulb beside the current line number, then choose Show in PDF; source lines retain their positions.
- Added `marginPdf.showInPdfGutter` to control the lightbulb action. The line-number context menu remains available, including when the lightbulb or CodeLens is disabled.
- The navigation action has its own action kind and does not participate in quick fixes, refactorings or source actions on save.

## 0.3.2 — 2026-11-18

- Moved Show in PDF to the status bar so cursor movement does not insert or remove a row in the LaTeX editor. The button follows the current source line and preserves source focus and selection.
- Added `marginPdf.showInPdfStatusBar` to hide the button; an existing `marginPdf.showInPdfCodeLens: false` preference is still respected. The button works with CodeLens disabled.
- PDF scrollbar thumbs now use an opaque contrasting fill and outline, overriding the webview host's translucent scrollbar colors.

## 0.3.1 — 2026-11-17

- Ctrl+mouse-wheel zooms the PDF pane under the pointer; Cmd+wheel also works on macOS.
- Wheel zoom supports small trackpad movements, leaves the other pane and VS Code interface at their current scale, and preserves ordinary wheel scrolling.

## 0.3.0 — 2026-11-17

- Added Show in PDF to the LaTeX line-number context menu, targeting the clicked line independently of the cursor.
- Added a Show in PDF link above the current source line, enabled by default and configurable with `marginPdf.showInPdfCodeLens`.
- Both controls use the compiled SyncTeX mapping, preserve source focus and selection, and require a trusted local workspace.
- Ctrl/Cmd+plus and minus zoom the selected PDF pane while leaving the editor and interface scale unchanged.
- Source navigation into a newly opened PDF waits for its first page to render before positioning the highlight.

## 0.2.0 — 2026-11-11

- Combined document and pane controls in one toolbar, without a PDF title or pane names.
- Right-aligned search bars use at most half the pane width.
- Disk-update messages appear in the toolbar with a dismiss button and disappear after 15 seconds.

## 0.1.0 — 2026-11-11

- Initial Margin PDF custom editor for local desktop VS Code.
- Link previews, independent split panes, text search, outline and thumbnails.
- Forward/reverse SyncTeX and source/PDF association discovery in trusted workspaces.
- Reload rebuilt PDFs while retaining reading positions.
