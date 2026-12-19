# App Store (iOS / iPadOS) & Google Play (Android / Foldable / Chromebook) Release Guide — v5.4.0 (Clip + Draft)

## 1. Apple App Store (Tauri 2 iOS & iPadOS — Roadmap #57–#60)

1. **#57 iPad Dual-Window Workspace (`UIApplicationSupportsMultipleScenes`):**
   - `src-tauri/Info.ios.plist` enables multi-scene iPadOS windows so users can open two PDFs side by side and drag selected pages between windows.
   - Each window maintains isolated keyboard focus and an independent undo stack (`createWindowWorkspaceScope`).
2. **#58 Native Files Action — Rotate Selected Pages (`Save a Copy`):**
   - `src-tauri/ios-shortcuts-intents.json` defines `RotatePagesFilesAction` and `RotateSelectedPagesIntent` with a live page preview and an explicit **Save a Copy** destination so original files in Apple Files stay untouched.
3. **#59 Protected Storage Across Lock / Unlock (`PrivacyInfo.xcprivacy`):**
   - `src-tauri/Info.ios.plist` sets `NSFileProtectionCompleteUntilFirstUserAuthentication`, and `src-tauri/PrivacyInfo.xcprivacy` declares all required-reason APIs (`UserDefaults`, file timestamps, disk space) with `NSPrivacyTracking = false`.
   - Test locking an iPhone/iPad mid-job, unlocking, resuming cleanly, and confirming temporary files are purged on session clear.
4. **#60 Accessible App Store Listing:**
   - Re-verify VoiceOver task flows, Dynamic Type up to 200%, and Voice Control labels on the submitted binary before publishing accessibility nutrition claims (`store/app-store-metadata.json` → `appleAccessibilityListing`).

---

## 2. Google Play Store (TWA API 36 & Tauri 2 Android — Roadmap #61–#64)

1. **#61 Accept Shared Batches (`ACTION_SEND_MULTIPLE`):**
   - `src-tauri/AndroidManifest.intent.xml` receives multi-PDF batches from Android's share sheet, preserves incoming order visibly, and requests fresh SAF access if any `content://` URI permission has expired (`validateAndroidSharedBatchUris`).
2. **#62 Recover After Process Death (Low-RAM Devices):**
   - Reopen interrupted exports only after validating storage/URI permissions and deduplicating already-saved job IDs so no duplicate downloads are created (`evaluateProcessDeathRecovery`).
3. **#63 Design for Foldables:**
   - Unfolded dual-pane CSS (`@media (horizontal-viewport-segments: 2)` / `computeFoldablePostureLayout`) places live previews beside controls, preserves the active page index, and pads the hinge fold zone so zero buttons sit under the crease.
4. **#64 Validate the Store Offline Promise & 16 KB Alignment:**
   - Run a signed two-stage test: (a) clean install offline with no OCR pack confirms core PDF tools work with zero network; (b) opt-in one-time Arabic OCR download followed by airplane-mode OCR confirms offline recognition.
   - Target Android 16 (`targetSdkVersion: 36`) and verify 16 KB ELF page alignment via `./scripts/verify-android-16kb.sh app-release.aab`.
