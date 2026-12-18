# App Store (iOS / iPadOS) & Google Play (Android / Chromebook) Release Guide — v5.0.0

## 1. Apple App Store (Tauri 2 iOS & iPadOS — Items 52–59)

1. **Unified Codebase & Files App Action Extension (`52`):**
   - Initialize iOS from `src-tauri/`: `npx tauri ios init`.
   - Merge `src-tauri/Info.ios.plist` for native **Open in PDF Station** (`com.adobe.pdf`), Camera scanning, and AES-256 export compliance.
   - Implement the Files App Action Extension defined in `src-tauri/ios-shortcuts-intents.json` so users can invoke Merge / Compress / Make Handout directly from Apple Files and return a copy to the chosen folder.
2. **Apple Pencil & iPad Multi-Window / Split View (`53`, `55`):**
   - `SignaturePad` supports pressure-sensitive `pointerType === 'pen'` strokes with a dedicated **Palm Rejection** toggle alongside an accessible non-stylus path.
   - Responsive iPad Split View CSS (`768px–1180px`) preserves undo history across window resizing and supports drag-and-drop between Files and PDF Station.
3. **Siri Shortcuts / App Intents (`54`):**
   - Expose the 3 local intents specified in `src-tauri/ios-shortcuts-intents.json` (`MergePdfsIntent`, `CompressToTargetSizeIntent`, `MakeHandoutIntent`) returning files and structured error codes for chained automations.
4. **Accessibility Verification Before Claims (`56`):**
   - Run the complete upload → sign/compress → export flow with **VoiceOver**, **Dynamic Type**, and **Switch Control** on a real iOS device before ticking accessibility badges in App Store Connect.
5. **Accurate Privacy Submission & Encryption (`57`):**
   - Link `PRIVACY.md` and select **Data Not Collected**; explicitly note the optional one-time OCR language pack download and private GitHub support link in Review Notes.
   - `ITSAppUsesNonExemptEncryption = true` honestly discloses local MuPDF AES-256 encryption (French declaration applies only if distributing in France).
6. **Memory Cap, Localized Product Pages & Reproducible Reviewer Path (`58`, `59`):**
   - `getDeviceCapabilities()` caps iPhone Safari rasterization at `150 DPI` (`maxRenderDpi = 150`, 1 worker, 24-tile LRU cache).
   - Use `store/app-store-metadata.json` for Arabic (`ar-SA`) and English (`en-US`) screenshots (`1320×2868` iPhone, `2064×2752` iPad) and Product Page Optimization experiments.
   - Direct Apple reviewers to the built-in **Try Tool-Matched Sample PDF** button (`samplePdfGenerator.ts`) for instant zero-setup offline testing.

---

## 2. Google Play Store (Trusted Web Activity API 36 & Tauri 2 Android — Items 60–67)

1. **Storage Access Framework & Multi-File Share Staging (`60`, `61`):**
   - Use Android's **Storage Access Framework (SAF)** via `src-tauri/AndroidManifest.intent.xml` (`ACTION_VIEW`, `ACTION_SEND`, `ACTION_SEND_MULTIPLE`) without requesting broad `MANAGE_EXTERNAL_STORAGE`.
   - Stage shared PDFs and ordered images locally, show their intended order, and let users cancel cleanly.
2. **Process Recreation & Lower-Memory Profiling (`62`, `63`):**
   - Checkpoint multi-file batch jobs at completed-file boundaries and profile a 100-page scan on a 4 GB RAM device; `getDeviceCapabilities()` automatically limits mobile workers to 1 and caps DPI.
3. **Target API 36 & 16 KB Native Library Validation (`64`):**
   - `twa/twa-manifest.json` targets **Android 16 (`targetSdkVersion: 36`, `compileSdkVersion: 36`)**.
   - Run `./scripts/verify-android-16kb.sh path/to/app-release.aab` before uploading to verify 16 KB ELF alignment across all packaged `.so` libraries.
4. **Digital Asset Links (`assetlinks.json`):**
   - Replace `REPLACE_WITH_GOOGLE_PLAY_APP_SIGNING_SHA256_FINGERPRINT` in `public/.well-known/assetlinks.json` and mirror it at the root domain `https://jssrom.github.io/.well-known/assetlinks.json`.
5. **Data Safety, Pre-Launch Reports & Localized Store Experiments (`65`, `66`, `67`):**
   - Reconcile Data Safety ("No data collected / No data shared") against observed traffic (0 requests by default; optional one-time OCR pack only on opt-in).
   - Use Google Play's **12-tester / 14-day closed test** and **Pre-launch report** with built-in sample fixtures, testing crash/layout reports on an Arabic-configured Android phone and running separate Arabic vs. English store listing experiments.
