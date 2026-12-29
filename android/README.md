# PDF Station for Android

A small app with the whole site inside. It exists for one thing that the website cannot do safely: taking in a file from Android's share menu.

**Why not the website?** Android can only hand a shared file to a website by posting it to the site's address. The offline part of the site would catch it, but once the browser's data was cleared, nothing would, and the file would go to the server. So the website has no share menu entry.

**Why this is safe.** The app does not ask Android for the internet permission. Android then refuses every connection the app tries, whatever the code does. `.github/workflows/android.yml` stops if the finished app asks for anything but the camera, which the camera scanner needs.

## How it works

| File | What it does |
| --- | --- |
| `MainActivity` | The window, the file and camera questions, printing |
| `SiteFiles` | Answers the page's requests from inside the app (`https://localhost/`) and refuses all others |
| `SharedFiles` | Files from "Share" and "Open with"; the page reads them straight from the other app |
| `PageDoors` | `window.PdfStationApp`: save to Downloads, share, print. The page's side is `src/pwa/androidApp.ts` |
| `ResultProvider` | Lends one finished file to the app picked in the share menu |

There are no libraries. `neighbour/` is a second app that is only used by the tests, to share files and to receive them.

## Build and test

You need the Android SDK and Java 17 or newer.

```sh
npm ci
npm run build:android                          # the site, into dist-android/
android/gradlew -p android assembleDebug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/neighbour/build/outputs/apk/debug/neighbour-debug.apk
node tests/android/app.mjs                     # on an emulator or a connected phone
```

The test version is a separate app (`….pdfstation.test`), so it can stay next to a released one.

## Releases

`release.yml` builds the app, signs it and adds `PDF-Station-Android.apk` to the GitHub release. The key is not in this repository. It is in two repository secrets (Settings → Secrets and variables → Actions):

| Secret | Contents |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | The key file as text (`base64 -w0 key.p12`), key name `pdfstation` |
| `ANDROID_KEYSTORE_PASSWORD` | Its password |

Without them a release is published as before, only without the app. Signing runs on a machine of its own, where nothing from npm or Gradle runs.

`scripts/make-android-key.sh` makes a key and both texts on your own computer. The steps in Arabic are in [`docs/OWNER_STEPS_AR.md`](../docs/OWNER_STEPS_AR.md).

Keep a copy of the key somewhere safe. Android accepts an update only when it is signed with the same key, so a lost key means that people have to remove the app and install it again. For the same reason the release stops when the key is not the one named in `signing-certificate.sha256`.

To check a downloaded app: `apksigner verify --print-certs PDF-Station-Android.apk` shows that fingerprint, and `gh attestation verify PDF-Station-Android.apk --repo jssrom/PDFStation` shows that GitHub built it from this repository.

## Differences from the website

- Reading text in scans works from the start, in Arabic and English. The larger, more accurate language files are left out, because the app cannot download them.
- Pasting files and reading aloud are not available.
- It needs Android 10 or newer.
