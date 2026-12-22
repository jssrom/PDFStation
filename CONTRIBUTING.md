# Contributing to PDF Station (`PDFStation`)

Thank you for helping. New here? Start with the [starter tasks](./docs/STARTER_TASKS.md) or the guide to [adding a tool](./docs/ADDING_A_TOOL.md). Please also read the [code of conduct](./CODE_OF_CONDUCT.md).

## Engineering Standards
1. **Strict TypeScript Only:** Zero `any` types (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
2. **Zero-Network Rule:** Never add external CDNs, analytics, telemetry, or remote font/WASM URLs.
3. **Bundle Budget:** Critical initial entry load must stay under **300 KB gzipped**. Heavy WASM/PDF.js engines must remain lazy-loaded.
4. **RTL & LTR Parity:** Use CSS Logical Properties (`padding-inline`, `margin-block-start`, `inset-inline-start`) and update both `ar.ts` and `en.ts`.
5. **Never Mutate Originals:** Always work on independent buffer copies.

## Pull Request Checklist
- [ ] `npm run verify` passes with 0 warnings.
- [ ] `npm run test:e2e` passes on Chromium & WebKit.
- [ ] Unit tests added in `tests/unit/`.
