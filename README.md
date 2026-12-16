# PDFToolbox-WASM

**Zero-Backend, Local-First PDF Processing Platform in Your Browser.**
منصة مفتوحة المصدر لمعالجة ملفات PDF محلياً بنسبة 100% داخل المتصفح عبر WebAssembly وWeb Workers دون رفع أي ملف إلى أي خادم.

[![CI](https://img.shields.io/badge/CI-Vitest%20%2B%20Playwright-0ea5e9)](#verification--quality-gates)
[![Privacy](https://img.shields.io/badge/Privacy-CSP%20connect--src%20none-10b981)](#provable-privacy)
[![License: MIT](https://img.shields.io/badge/License-MIT-f59e0b)](./LICENSE)

## Provable Privacy
- **Strict Production CSP:** Automatically injects `Content-Security-Policy: connect-src 'none'` into production builds while keeping Vite HMR smooth in development.
- **Automated Zero-Network CI Proof:** Playwright tests run across Chromium, Desktop WebKit, and iPhone Safari verifying **0 outbound network requests** (`fetch`, `XHR`, `sendBeacon` blocked) while processing a real PDF in Airplane Mode.
- **Non-Destructive Processing:** Original `ArrayBuffer` instances are never mutated in place.

## Core Tools (v1.0.0)
1. **Merge PDFs:** Combine multiple files with cross-file reordering and optional bookmark outline generation.
2. **Split & Extract:** Flexible page range syntax (`1-3, 7, 10-end`), interval splitting, and ZIP export via `fflate`.
3. **Organize & Rotate:** Virtualized thumbnail grid with Drag & Drop, keyboard reordering, deletion, and 90/180/270° rotation.
4. **True Compress (Lazy WASM):** Three explicit presets (`Web 96 DPI`, `Balanced 150 DPI`, `Print 300 DPI`) that downsample high-res raster images while preserving searchable vector text, with transparent before/after comparison and automatic option to keep the original if no real savings occur.
5. **Flatten & Sanitize (Lazy WASM):** Bake form fields & annotations into page content and strip embedded scripts (`/JS`, `/JavaScript`, `/OpenAction`, `/AA`).
6. **Metadata Editor:** Edit PDF metadata or click **Wipe All for Privacy**.
7. **Images ↔ PDF:** Convert JPEG/PNG/WebP to `A4`/`Letter`/`FIT` PDFs, or render PDF pages to PNG/JPEG/ZIP.

## v1.1 / v2.0 Modules Included
- **AES-256 Encryption & Unlock:** `src/core/engines/wasm/securityEngine.ts`
- **Arabic Watermark & Numbering:** `src/core/engines/structural/arabicWatermarkEngine.ts` (GSUB/GPOS shaping via `@pdf-lib/fontkit`)
- **Tauri 2 Desktop Pro:** `src-tauri/` + `src/core/desktop/tauriBatchBridge.ts` for parallel local folder batch processing.

## Quick Start
```bash
npm install
npm run dev
```

## Verification & Quality Gates
```bash
npm run verify      # Strict TypeScript + ESLint + Vitest + Production Build
npm run test:e2e    # Playwright (Chromium + WebKit + iPhone 15 + Zero-Network Test)
```

## Deploying to GitHub Pages
This repository includes `.github/workflows/pages.yml`. Enable **Settings → Pages → Source: GitHub Actions** and every push to `main` deploys your live offline-capable PWA automatically.

## License
MIT © PDFToolbox-WASM Contributors
