# App Store (iOS / iPadOS) & Google Play (Android / Chromebook) Release Guide — v5.2.0

## 1. Apple App Store (Tauri 2 iOS & iPadOS — Readiness 57–60)

1. **Native Share Sheet 2-File Merge & Guideline 4.2 Value (`57`):**
   - Initialize iOS from `src-tauri/`: `npx tauri ios init`, merging `src-tauri/Info.ios.plist` (`com.adobe.pdf`, Camera scanning, `ITSAppUsesNonExemptEncryption = true`).
   - Implement the Files App Action Extension (`src-tauri/ios-shortcuts-intents.json`) so users select **2 PDFs in Apple Files → Share → PDF Station → Merge locally → Return merged copy to Files**.
   - Document this end-to-end native Files integration in App Store Review Notes to satisfy **Guideline 4.2 (Minimum Functionality)** beyond a web wrapper.
2. **Testable Siri Shortcuts / App Intents (`58`):**
   - Implement `CompressToTargetSizeIntent` and `MergePdfsIntent` (`src-tauri/ios-shortcuts-intents.json`) so a Shortcuts automation compresses a PDF to a user-specified MB cap and passes the resulting file directly to the next shortcut step.
3. **Privacy Nutrition Label & Traffic Reconciliation (`59`):**
   - Reconcile App Store Connect **Data Not Collected** against observed network traffic across the release build and all third-party libraries (`0` requests during document processing).
   - Explicitly document optional one-time OCR model downloads (`cdn.jsdelivr.net`, user opt-in only) separately from zero-upload PDF processing.
4. **Arabic Product Page Screenshots & Crop Verification (`60`):**
   - Capture real-device Arabic screenshots (`1320×2868` iPhone, `2064×2752` iPad) showing the 3-step story: **(1) Merge Arabic packet → (2) Sign locally → (3) Return to Files**.
   - Review safe-area cropping and RTL alignment on both iPhone and iPad before publishing.

---

## 2. Google Play Store (Trusted Web Activity API 36 & Tauri 2 Android — Readiness 61–64)

1. **Trusted Digital Asset Links & Signed Launcher Shortcuts (`61`):**
   - Verify `public/.well-known/assetlinks.json` (and root `https://jssrom.github.io/.well-known/assetlinks.json`) matches the **Google Play App Signing SHA-256 fingerprint**, package `org.pdfstation.app`, and host `jssrom.github.io`.
   - Test both signed launcher shortcuts (`/PDFStation/?tool=compress`, `/PDFStation/?tool=merge`) from a signed AAB/APK build.
2. **System Document Picker (SAF) Without Broad Storage Access (`62`):**
   - Use Android's **Storage Access Framework** (`ACTION_OPEN_DOCUMENT`, `ACTION_SEND`, `ACTION_SEND_MULTIPLE` via `src-tauri/AndroidManifest.intent.xml`) for single and multi-file selection without `MANAGE_EXTERNAL_STORAGE`.
   - Test reading a PDF from a cloud document provider when offline to verify clean user-facing error handling.
3. **Google Play Data Safety Audit Log (`63`):**
   - Re-audit Google Play **Data Safety** after any dependency change or diagnostic feature update (`store/app-store-metadata.json` → `privacyAudit`), maintaining a written log distinguishing optional OCR language-pack downloads from zero user-data transfer.
4. **Low-RAM Phone, Tablet & Chromebook Testing Matrix (`64`):**
   - Run the release candidate on a **low-RAM Android phone (≤ 4 GB)**, an **Android tablet**, and a **Chromebook**; verify multi-file merge completes cleanly after backgrounding and switching between apps.
   - Target **Android 16 (`targetSdkVersion: 36`)** in `twa/twa-manifest.json` and run `./scripts/verify-android-16kb.sh app-release.aab` to confirm 16 KB ELF page alignment.
