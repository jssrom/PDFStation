# 15-Minute Physical-Device Release Checklist (`v5.5.0`)

Run this scripted checklist on physical hardware before pushing every minor tag (`vX.Y.0`) and archive screenshots/logs under `Evidence/`.

## 1. iPhone Safari / iOS (5 Minutes)
- [ ] Open built app in **Arabic (RTL)** on iPhone (390 px viewport).
- [ ] Verify zero horizontal overflow (`scrollWidth <= clientWidth`), readable Alexandria font, and thumb-reachable bottom action bar clear of the iOS home indicator (`env(safe-area-inset-bottom)`).
- [ ] Merge 2 PDFs offline (Airplane Mode) → preview in **1:1 Readability Loupe** → Save to **Apple Files** → reopen saved copy via **Reopen Saved Copy to Verify**.
- [ ] Test **Quick Stamp** with **3×3 Tap-to-Place Grid**, **Hijri Date chip**, and `2 mm` nudge.
- [ ] Lock iPhone mid-export, unlock, and confirm clean recovery + temporary storage cleanup.

## 2. ≤ 4 GB RAM Android / Foldable (5 Minutes)
- [ ] Install signed build with **zero OCR pack** → enable Airplane Mode → confirm Merge, Split, Compress, and Cleanroom work with 0 network requests.
- [ ] Reconnect briefly → opt in to one-time **Arabic OCR pack** download → re-enable Airplane Mode → confirm offline Arabic OCR succeeds with logical word order.
- [ ] Background the browser/app mid-merge, switch to 2 other apps, return, and verify merge finishes without duplicate downloads.
- [ ] On foldable/tablet: verify unfolded dual-pane layout keeps the hinge clear of interactive controls.

## 3. Desktop & University Lab Mode (5 Minutes)
- [ ] Enable **University Lab Mode** in Privacy & Session → load, rotate, merge, and export a PDF → inspect DevTools `localStorage` and `OPFS` to confirm **0 new keys left behind**.
- [ ] Open **Privacy Badge → Live Network Log** and confirm **0 external requests** during processing.
- [ ] Test **Save Directly to Desktop Folder** (`showDirectoryPicker`) on a multi-part split.
- [ ] Test **Portal & Legal Cleanroom** export and verify the downloaded `.pdf` matches the SHA-256 digest printed in the `.md` receipt.
