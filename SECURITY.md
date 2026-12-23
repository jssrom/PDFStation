# Security Policy (v1.4 Hardened)

## Privacy & Zero-Third-Party Guarantee
- The production CSP blocks every connection to other servers, with one exception: four exact, version-pinned `cdn.jsdelivr.net` paths for the language files of text recognition, which are fetched only after a person allows it. `object-src 'none'; base-uri 'self'; form-action 'none'` and `no-referrer` close the other ways out.
- **Wipe All for Privacy** and **True Redaction** strip both legacy `/Info` and XML **XMP `/Metadata`** streams.
- **Share-Safe** and **Encrypt AES-256** generate 192-bit cryptographically random owner passwords (`crypto.getRandomValues`) when omitted, reject delimiter injection characters, and clear passwords from React state immediately after completion.
- **Campus PC Panic Clear** terminates all Web Workers, revokes Blob URLs, wipes OPFS, `localStorage`, `sessionStorage`, Cache Storage, and IndexedDB before reloading.

## Threat Model & Untrusted PDF Defenses
- **Parsed Inspection + Sanitization:** Inspects both raw bytes and decompressed indirect dictionaries (`/ObjStm` + hex-escaped names), stripping `/JS`, `/JavaScript`, `/OpenAction`, `/AA`, `/Launch`, `/SubmitForm`, `/GoToR`, `/ImportData`, `/EmbeddedFiles`, `/XFA`, `/RichMedia`, and external annotation `/URI` actions.
- **CSV Formula Injection Defense:** Neutralizes leading `=`, `+`, `-`, `@`, `\t`, `\r` cells before exporting CSV.
- **Zip-Slip & BiDi RLO Filename Protection:** Sanitizes all download and ZIP entry names.
- **Canvas DoS Protection:** Clamps rendered canvas buffers to `<= 4096 px` and `<= 16 MP` and caps page range amplification.
- **Tauri 2 Desktop Hardening:** Enforces canonicalized `ApprovedBatchScope` allowlists, skips symlinks (`symlink_metadata`), restricts reads/writes strictly to `.pdf` files within approved roots, and ships a minimal `capabilities/default.json`.

## Dependency Audit Separation (Production vs. Dev Tooling)

- **Production runtime (`npm audit --omit=dev`):** **0 vulnerabilities**. None of the dev/test runners (`vitest`, `tinypool`, `@vitest/mocker`, `playwright`, `workbox-build`) ship inside the browser bundle.
- **Dev-tooling upgrade workflow:** To refresh test-runner transitive advisories in an isolated branch without impacting the published web app:
  ```bash
  git checkout -b chore/upgrade-dev-tooling
  npm install -D vitest@latest vite-plugin-pwa@latest
  npm audit --omit=dev && npm audit && npm run verify
  ```

## Checking a release

GitHub signs the files of each release when it builds them (from the version after 5.9.0). This proves that they were built from this repository and not changed afterwards:

```bash
gh attestation verify PDFStation-v6.0.0-web-dist.tar.gz --repo jssrom/PDFStation
```
