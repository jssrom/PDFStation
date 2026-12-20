# PDF Station — Architecture & Security Guide (`v5.5.0`)
# دليل البنية الهندسية والأمان لمحطة PDF

## 1. Zero-Backend Local-First Architecture
PDF Station runs **100% inside the browser, PWA, or Tauri 2 native container**:
- **Entry Bundle Isolation:** `src/main.tsx` statically imports only `react` and `react-dom/client` (`< 300 KB` gzipped critical load enforced by `scripts/check-bundle-budget.mjs`).
- **Lazy Persona Panels (`ToolPanel.tsx`):** `CampusToolPanels`, `EverydayToolPanels`, `StudentToolPanels`, `TeacherToolPanels`, and `DesignerToolPanels` load via `React.lazy` + `<Suspense>` on first tool selection.
- **100% Lazy Web Worker (`src/core/workers/pdf.worker.ts`):** Every engine (`structural`, `everyday`, `student`, `teacher`, `designer`, `wasm`, `ocr`, `inspector`) is dynamically imported on demand inside the worker thread.
- **Deferred MuPDF WASM (`src/core/engines/wasm/wasmLoader.ts`):** The ~10.4 MB MuPDF WebAssembly binary stays unloaded until a rasterization, prepress, or rendering tool is invoked.

## 2. Domain Organization (`src/core/domains/`)
Core functionality is organized behind stable domain barrels:
- `src/core/domains/forms/` — Form renewal, Wallet Copy, Receipt dates, Signed-copy finder, Portal & Legal Cleanroom preset.
- `src/core/domains/exams/` — Returned scripts reconciliation, OMR distractors, Blind moderation sampler, Viva briefs, Assessment load, Remedial worksheets.
- `src/core/domains/prepress/` — Missing glyph mapping, White overprint, Dielines, Finishing clearance, Barcodes, Tile seams, Jacket spread, Dual-PDF vector logo comparator, PDF/A-2b & PDF/X-4 remediation.
- `src/core/domains/ocr/` — Strict 3-path pinned Tesseract.js cache, TOFU SHA-256 verification, interrupted-cache recovery, logical-order Arabic OCR token emission.

### Where the code lives
- `src/core/engines/<area>/` — one folder per area: `structural` (merge, split, pages), `wasm` (compression, encryption), `raster`, `arabic`, `campus` (OCR, extraction, review and redaction, study), `everyday`, `student`, `teacher`, `designer`. File names say what their tools do (`designer/pressReadinessEngine.ts`, `teacher/omrAndModerationEngine.ts`), not which release added them.
- `src/ui/workspace/buildToolOperation.ts` — turns the active tool's settings into the job the PDF worker runs.
- `tests/unit/*.test.ts` — tests grouped by feature. `tests/unit/releases/` — release audit suites (`v52Stage1AuditBugs`, `clipDraftStage7Final`, …), each checking many features of one release.

## 3. Strict Privacy & Security Model
- **Zero Document Uploads:** `connect-src 'self'` CSP in production blocks unauthorized network egress; `PrivacyBadge` provides a live `PerformanceObserver` network log.
- **Scoped Optional OCR CSP:** Only three exact version-pinned `cdn.jsdelivr.net` paths are permitted when a user explicitly opts in to a one-time offline OCR language pack download.
- **University Lab Mode:** 100% of `localStorage.setItem` writers across `src/` check `isUniversityLabModeActive()`, guaranteeing zero residual history on shared lab computers.
- **Memory Guardrails:** `processInBoundedPageWindows` bounds heavy mobile page loops and calls `.close()` on every `ImageBitmap`; `opfsStorage.ts` spills large files to OPFS with tab-lease cleanup.

## 4. Contributing & Verification
```bash
npm ci
npm run verify        # tsc --noEmit + eslint --max-warnings=0 + vitest + vite build
npm run check:bundle  # Enforces < 300 KB gzip entry budget + generates treemap
npm run test:e2e      # Zero-network privacy + responsive AR/EN Light/Dark E2E
node scripts/bump-version.mjs 5.5.0  # Sync all 7 version manifests cleanly
```
