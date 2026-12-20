# 15-Minute Physical-Device & Store Pre-Launch Checklist (`v5.8.0`)

Run this checklist on physical hardware and Google Play Console before pushing every minor tag (`vX.Y.0`) and archive screenshots/logs under `Evidence/`.

## 1. iPhone Safari / iOS App Store (5 Minutes)
- [ ] Run `npm run bundle:native-ocr` for native iOS builds and confirm `dist/ocr/integrity.json` has `selfContainedNativeBundle: true` (Guideline 2.5.2 — 0 external code/model downloads).
- [ ] On iOS 18+: confirm Arabic OCR selects Apple Vision `RecognizeTextRequest` at runtime (and verify Tesseract fallback on iOS < 18 or Safari web).
- [ ] Open built app in **Arabic (RTL)** on iPhone (390 px viewport) and verify zero horizontal overflow (`scrollWidth <= clientWidth`), compact `محلي` privacy badge, and thumb-reachable bottom bar clear of the home indicator.
- [ ] Merge 2 PDFs offline (Airplane Mode) → preview in **1:1 Readability Loupe** → Save to **Apple Files** → lock/unlock mid-export and verify clean temp cleanup.

## 2. ≤ 4 GB RAM Android / Foldable & Google Play Pre-Launch Report (5 Minutes)
- [ ] Upload release `.aab` to Play Console Internal Track and review the **Pre-Launch Report with test language set to Arabic (`ar-SA`)** — confirm 0 crashes, 0 ANRs, 0 untranslated English TalkBack labels, 0 contrast issues, and all touch targets ≥ 44 dp (`store/google-play-prelaunch-checklist.json`).
- [ ] Verify Oman/GCC regional listing and **`دمج PDF`** / **`ضغط PDF`** custom store listings (`store/google-play-custom-listings.json`).
- [ ] Verify 16 KB ELF page alignment (`./scripts/verify-android-16kb.sh`) and clean foldable hinge layout.
- [ ] Background the app mid-merge on ≤ 4 GB RAM Android, switch to 2 apps, return, and verify zero duplicate downloads.

## 3. Desktop & University Lab Mode (5 Minutes)
- [ ] Enable **University Lab Mode** in Privacy & Session → load, rotate, merge, and export a PDF → confirm **0 new keys** in `localStorage` and clean OPFS.
- [ ] Open **Privacy Badge → Live Network Log** and confirm **0 external requests** during processing (and Worker CSP active via Service Worker).
- [ ] Test **Portal & Legal Cleanroom** export and verify the downloaded `.pdf` matches the SHA-256 digest printed in the `.md` receipt.
