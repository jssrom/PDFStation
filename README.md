# PDF Station — محطة PDF (`PDFStation`) — v5.8.3 (131 Registered Tools · 48 Studio Drawers · Security & Logic Audited)

**All-in-one 100% offline, zero-upload Arabic & English PDF workspace (131 registered tools) powered by WebAssembly and Web Workers.**  
Everything runs locally inside your browser, desktop app, or mobile device — no accounts, no file uploads, and no tracking.

## What's New in v5.8.0 (Full 6-Phase Audit Remediation & App Store / Google Play Readiness)

- **Clip + Draft Brand & Quiet Studio UI:** Violet/Orange/Cobalt (`#6835DF`, `#FF641C`, `#274ADF`, `#10132B`) identity, self-hosted `DM Sans` + `Alexandria` `.woff2` fonts cached offline, 4-tab Studio Home (`Everyday` / `Study` / `Teach` / `My Tools`), 3-step visual progress rail, plain-language mode, and 4 one-click multi-step **Errand Recipes**.
- **Searchable Everywhere & Guided Controls:** All 30 nested Stage 3–5 drawers indexed in `Ctrl/⌘+K` with auto-expand, inline editable CSV tables (`+ Add row`, `.csv` import, **Load example**), live SVG layout previews, 3×3 phone tap-to-place grid with `2 mm` nudge, bilingual Gregorian/Hijri date picker, `1:1` Readability Loupe, visual 4-edge crop handles, visual RTL bookmark editor, and Side-by-Side 2-Doc Page Composer.
- **Complete 79-Item Roadmap & Power Engines:** Full Everyday, Student, Teacher, University Lecturer, Prepress (15 prepress audits + Dual-PDF vector logo measurement + PDF/A-2b & PDF/X-4 remediation), Portal & Legal Cleanroom preset with SHA-256 receipt, deskew + shadow-removal scan cleanup, multi-core parallel page chunks, and desktop Folder-Save mode.
- **Hardened Architecture, Security & Store Readiness:** Lazy-loaded persona panels and 100% lazy worker imports, bounded streaming page windows, Apple `PrivacyInfo.xcprivacy` + iPad multi-window + Tauri OS bridges, Google Play API 36 + foldable hinge layout + 16 KB ELF verification, real-PDF golden regression + malformed-PDF/ZIP fuzz suites, and automated CI bundle budgets + tag releases.

## Quick Start

```bash
npm ci
npm run dev           # Start local dev server
npm run verify        # TypeScript + ESLint + Vitest + Production Build
npm run check:bundle  # Enforce < 300 KB gzip entry budget & chunk treemap
npm run test:e2e      # Playwright zero-network privacy + responsive AR/EN E2E
```

## Documentation & Licensing

- **Architecture & Security Guide:** [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
- **Physical-Device Release Checklist:** [`docs/PHYSICAL_DEVICE_CHECKLIST.md`](./docs/PHYSICAL_DEVICE_CHECKLIST.md)
- **Feature Catalog:** [`docs/features.md`](./docs/features.md)
- **App Store & Google Play Guide:** [`docs/APP_STORE_AND_PLAY_STORE.md`](./docs/APP_STORE_AND_PLAY_STORE.md)
- **Privacy Policy (Bilingual):** [`PRIVACY.md`](./PRIVACY.md)
- **License:** Application source code is released under the [MIT License](./LICENSE). Bundled **MuPDF WASM** is licensed under **AGPL-3.0**.
