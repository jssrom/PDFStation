# App Store (iOS / iPadOS) & Google Play (Android / Foldable / Chromebook) Release Guide — v5.8.0

## 1. Apple App Store (Tauri 2 iOS & iPadOS)

1. **Guideline 2.5.2 — Self-Contained Bundled OCR (`scripts/bundle-native-ocr.mjs`):**
   - Run `npm run bundle:native-ocr` before every iOS release build to bundle Tesseract worker, WASM core, and pinned `ara`/`eng` traineddata (`f3b43dc`) inside `public/ocr/` with a verified SHA-256 `integrity.json`.
   - Native App Store builds execute zero external code downloads and work offline from first launch.
2. **iOS 18+ Apple Vision Arabic OCR (`src-tauri/ios/AppleVisionOcrBridge.swift`):**
   - `checkAppleVisionArabicSupport()` inspects `RecognizeTextRequest().supportedRecognitionLanguages` at runtime for Arabic (`ar*`).
   - When available on iOS 18+, PDF Station uses on-device Apple Vision for faster, lower-battery recognition, falling back automatically to bundled Tesseract WASM on older devices.
3. **iPad Dual-Window Workspace (`UIApplicationSupportsMultipleScenes`):**
   - `src-tauri/Info.ios.plist` enables multi-scene iPadOS windows with isolated keyboard focus and independent undo stacks (`createWindowWorkspaceScope`).
4. **Native Files Action & Protected Storage (`PrivacyInfo.xcprivacy`):**
   - `src-tauri/ios-shortcuts-intents.json` defines `RotatePagesFilesAction` with explicit **Save a Copy** semantics.
   - `NSFileProtectionCompleteUntilFirstUserAuthentication` + `PrivacyInfo.xcprivacy` (`NSPrivacyTracking = false`) protect temporary files across lock/unlock.
5. **Accessible App Store Listing:**
   - Re-verify VoiceOver flows, Dynamic Type up to 200%, and Voice Control labels on the submitted binary before publishing (`store/app-store-metadata.json`).

---

## 2. Google Play Store (TWA API 36 & Tauri 2 Android)

1. **Mandatory Arabic Pre-Launch Report Review (`store/google-play-prelaunch-checklist.json`):**
   - Upload every release bundle to the Internal/Closed track first and inspect the Google Play **Pre-Launch Report** with the test language set to **Arabic (`ar-SA` / `ar-OM`)** to catch crashes, ANRs, low contrast, small touch targets, or untranslated English TalkBack labels before rollout.
2. **Custom Store Listings for Oman/GCC & Keywords (`store/google-play-custom-listings.json`):**
   - **Oman & Gulf (`OM, AE, SA, QA, BH, KW`):** Arabic listing highlighting student thesis, teacher grading, and zero-upload privacy screenshots.
   - **Keyword Listings:** Dedicated Arabic store listings targeting **`دمج PDF`** and **`ضغط PDF`**.
3. **Shared Batches, Process-Death Recovery & Foldables:**
   - `src-tauri/AndroidManifest.intent.xml` receives `ACTION_SEND_MULTIPLE` batches with visible order preservation and SAF permission checks.
   - Unfolded dual-pane CSS keeps interactive buttons clear of the hinge fold zone; target Android 16 (`targetSdkVersion: 36`) and verify 16 KB ELF alignment via `./scripts/verify-android-16kb.sh app-release.aab`.
