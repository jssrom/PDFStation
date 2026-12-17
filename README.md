# PDFToolbox-WASM v2.1.0 — Zero-Backend Everyday, Student & Teacher PDF Suite

100% client-side, local-first, bilingual (Arabic RTL + English LTR) PDF processing suite built with React, TypeScript, WebAssembly (**MuPDF WASM**), `pdf-lib`, `pdfjs-dist`, PWA offline caching, and **Tauri 2 Desktop Pro**.

## Live App
- **GitHub Pages:** https://jssrom.github.io/PDFToolbox-WASM/

## Privacy & Security Guarantees
- **Zero Server Uploads:** Every PDF, image, signature, and CSV stays strictly inside your browser or local Tauri 2 app.
- **Strict CSP + Live Network Telemetry:** Production CSP enforces `connect-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'none'` + `no-referrer`, paired with a live `PerformanceObserver` external-request counter in the header badge.
- **Hardened Sanitization & Privacy:** True pixel-level redaction (manual drag or search/regex), XML XMP `/Metadata` + `/Info` wiping, deep script/action stripping (`/JS`, `/Launch`, `/SubmitForm`, `/GoToR`, `/XFA`, `/EmbeddedFiles`), CSV formula-injection defense, Zip-Slip & BiDi RLO filename sanitization, and opt-in session backup with 2-step Panic Clear.

## Complete Feature Suite (62 Tools — featuring BayanPDF Arabic Studio)
- **Everyday Tasks:** ID Card Front & Back (real ISO ID-1 size), Type & Fill Anywhere (click-to-place), Quick Stamps (Official Gulf Round Seal + Tilted Box), Receipts Binder (multi-currency totals + Excel CSV + EXIF auto-upright), Offline QR Stamper, Replace Single Page, Reverse Pages, Grayscale Converter, Booklet Maker (with duplex short-edge print guidance), Strip Hyperlinks, Browser Batch to ZIP, and Tool Chaining (**Continue with this file** + Session Output Tray).
- **Core Essentials:** Merge, Split (forgiving Arabic/English ranges with live preview), Organize, Compress (Web / Balanced / Print with size estimates), Lock Edits & Remove Hidden Code, Edit/Wipe File Details, Images to PDF (reorder, rotate, EXIF), PDF to Images (MuPDF WASM), AES-256 Encrypt/Unlock, Arabic Watermark & Numbering, and Tauri 2 Desktop Batch.
- **BayanPDF Arabic Studio:** 5-stage offline Arabic PDF text repair (invisible-char stripping, spaced-letter rejoining, heuristic auto-direction, BiDi-safe grapheme reversal, NFKC Presentation Forms normalization, smart paragraph merging, live before/after diff + diagnostics) bridged directly into a native RTL Markdown → Crisp Vector A4 PDF Studio with LTR code isolation, Arabic callouts, `[TOC]`, math blocks, and clipboard image paste.
- **Student & Academic Suite:** Thesis-Ready Wizard (Cover + Declaration + Auto-TOC + Mixed Numbering + real PDF `/PageLabels` + JSON university templates), Moodle/Blackboard Submission Checker, Arabic RTL N-up Slide Handouts, Invert Dark Slides, Smart Auto-Crop (with uniform-crop mode), Insert Note Pages, Extract Highlighted Pages, Highlights to Markdown & Anki CSV, Collate One-Sided Scans, Group Project Merge, Target-Size Compress, Bookmarks Editor (loads existing TOC), Handwritten Sign + Local Date, Arabic Text Fixer, Offline OCR (local-only `/ocr/`), Camera Scanner, Remove Blank Pages, Extract Images (JPEG/JP2/PNG predictors/ICCBased), Tables to CSV, Markdown Lab Reports, Visual PDF Diff (LCS content alignment), and Print Preflight.
- **Teacher Classroom Suite:** Exam Builder (Version A & B + Name/ID header box), Class-List Personalizer (CSV -> personalized QR PDFs ZIP), Tap-to-Grade Marks (✓/✗/scores/comments + summary page), Bubble Answer Sheet Generator (OMR + QR), Accessible Large-Print Handouts (A3 / 150%), Redact by Search (text & regex), Per-Page QR Codes, Sign-In Sheet Generator (Arabic/English), and Split Scanned Submissions Stack.

## Development & Verification
```bash
npm install
npm run typecheck
npm run lint
npm run test:unit
npm run build
npm run test:e2e
```
