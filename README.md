# PDF Studio (`PDFToolbox-WASM`)

![CI](https://github.com/jssrom/PDFToolbox-WASM/actions/workflows/ci.yml/badge.svg)
![License: MIT](https://img.shields.io/badge/License-MIT-0369a1.svg)
![Offline Ready](https://img.shields.io/badge/Offline-100%25_Local_WASM-047857.svg)

![PDF Studio Preview](./public/og-preview.png)

**PDF Studio** is a 100% local, offline-first, bilingual (Arabic RTL & English LTR) PDF suite that runs entirely inside your browser via WebAssembly (**MuPDF WASM**, `pdf-lib`, and `pdfjs-dist`). Your documents never leave your device — zero uploads, zero backend servers, and full offline PWA support after your first visit. From everyday signing and compression to Arabic PDF text repair, thesis assembly, classroom grading, and print-shop preflight, all **78 tools** are organized into clean job-based workflows.

* **Live Web App:** https://jssrom.github.io/PDFToolbox-WASM/
* **Full Feature Reference (78 Tools):** [docs/features.md](./docs/features.md)
* **Release History:** [CHANGELOG.md](./CHANGELOG.md)
* **Security & Privacy Policy:** [SECURITY.md](./SECURITY.md)

## Quick Local Setup

```bash
npm ci
npm run dev
```

## Verification Suite

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run build
npm run test:e2e
```

## License

Released under the [MIT License](./LICENSE).
