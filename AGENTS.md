# HAR Analyzer repository rules

## Scope

- Keep the application as a dependency-free static HTML/CSS/JavaScript tool.
- Preserve direct `file://` usage and make no external network requests.
- Store third-party browser assets under `vendor/<package>/`; keep their upstream directory layout so CSS-relative URLs continue to work.
- Preserve unknown HAR fields when editing or exporting.
- Keep unrelated visual and behavioral changes out of feature work.

## Performance and safety

- Keep request-list DOM rendering bounded for HAR files around 100 MB.
- Render all HAR-provided values as text; never execute markup from an imported file.
- Never overwrite the imported HAR. Persist changes only through an explicit download.
- Do not modify `sample.har` unless a task explicitly requires fixture changes.

## Verification

- Run `node --check script.js` after JavaScript changes.
- Run the browser checks in `test.html` and exercise the main page from `file://`.
- Verify offline operation and the load/edit/delete/undo/export/reload flow.
