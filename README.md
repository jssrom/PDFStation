# PDFToolbox-WASM (v1.3 — Everyday + Campus + Pro Edition)

**Zero-Backend, Local-First PDF Platform for Everyday Users, University Students, and Power Users.**
منصة مفتوحة المصدر لمعالجة ملفات PDF محلياً بنسبة 100% داخل المتصفح عبر WebAssembly وWeb Workers دون رفع أي ملف إلى أي خادم.

## Complete Feature Matrix (50+ Local-First Features)
- **Everyday Simplicity (20 Features):** Intent-Based Home (Simple/Advanced toggle), Before/After Quality Slider, Inline File Renaming, Pinned & Recent Tools bar, One-Line `?` Micro-Guides, ID Card Front & Back on A4 (ISO ID-1), Type & Fill Anywhere (text, ✓, ○), Quick Stamps (`True Copy / Paid / Approved / Draft / Urgent`), Receipts Binder with Expense Summary, Pure-TS Offline QR Code Stamper, Built-in Quick PDF Viewer + In-Document Search, Replace Single Page, Reverse Page Order, Grayscale Ink-Saver, Saddle-Stitch Booklet Maker (RTL & LTR), Strip Hyperlinks, Native Mobile Share (`navigator.share`), Send-Ready Size Badges (`Gov ≤2MB / Moodle ≤5MB / Email / WhatsApp`), Auto-Recovery Draft via OPFS, Live Processing ETA & Mobile Heavy-File Guard.
- **Campus & Academic Suite (30 Features):** N-up Handouts with notes lines, Dark-Slide Ink Inverter, Smart Auto-Crop, Insert Ruled/Grid/Dot Note Pages, Extract Highlighted Pages, Uniform A4 Normalization, Target-Size LMS Compression, Academic Cover Generator, Interactive Bookmarks Editor, Mixed Academic Page Numbering (`i, ii` / `أ، ب` + `1, 2`), Handwritten Signature Pad, Arabic PDF Text Fixer, Lazy Offline OCR (`tesseract.js`), Camera/Whiteboard Scanner, Auto-Remove Blank Pages, Extract Embedded Images (`ZIP`), Tables to Excel CSV (`UTF-8 BOM`), Markdown to PDF, Visual PDF Diff, True Permanent Redaction, Print Preflight Check, Header/Footer Stripper, Share-Safe Preset, Campus PC Panic Clear, Custom One-Click Pipelines, Lightbox Zoom + `Ctrl+Z/Y`, Smart Multi-Select, Command Palette (`Ctrl+K`), PWA Web Share Target, Built-in 4-Page Sample PDF.
- **Core v1.0 & Pro v1.1/v2.0:** Merge (with Outlines), Split/ZIP, Organize/Rotate, 3-Tier Compression, Flatten & Script Sanitization, Metadata Wipe, Images ↔ PDF, `AES-256` Encrypt/Unlock, Arabic Shaped Watermarks (`fontkit`), and `Tauri 2 Desktop Pro`.

## Quick Start & Quality Gates
```bash
npm install
npm run verify      # Strict TypeScript + ESLint + Vitest + Production Build
npm run test:e2e    # Playwright (Chromium + WebKit + iPhone 15 + Zero-Network Test)
```

## License
MIT © PDFToolbox-WASM Contributors
