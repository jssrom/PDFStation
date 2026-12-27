import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkAppleVisionArabicSupport,
  selectOptimalOcrBackend,
} from '@core/desktop/nativeOsBridge';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.8.0 Phase 6 — Apple App Store & Google Play Store Readiness', () => {
  it('App Store #1: ships Guideline 2.5.2 self-contained OCR bundler script, integrity.json language hashing & metadata declaration', () => {
    const bundlerSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts/bundle-native-ocr.mjs'), 'utf8');
    expect(bundlerSrc).toContain('f3b43dc');
    expect(bundlerSrc).toContain('selfContainedNativeBundle: true');
    expect(bundlerSrc).toContain('integrity.json');

    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      readonly version: string;
      readonly scripts: Readonly<Record<string, string>>;
    };
    expect(pkg.version).toBe('5.10.0');
    expect(pkg.scripts['bundle:native-ocr']).toContain('bundle-native-ocr.mjs');

    const ocrCacheSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/core/engines/campus/ocrAssetCache.ts'), 'utf8');
    expect(ocrCacheSrc).toContain('allLangsBundledLocally');
    expect(ocrCacheSrc).toContain('bundled in-app OCR pack (0 external requests)');

    const storeMeta = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'store/app-store-metadata.json'), 'utf8'),
    ) as {
      readonly version: string;
      readonly privacyAudit: {
        readonly guideline252SelfContainedNativeOcr: boolean;
        readonly appleVisionIos18ArabicPreferred: boolean;
        readonly ocrDownloadPaths: readonly string[];
      };
    };
    expect(storeMeta.version).toBe('5.10.0');
    expect(storeMeta.privacyAudit.guideline252SelfContainedNativeOcr).toBe(true);
    expect(storeMeta.privacyAudit.appleVisionIos18ArabicPreferred).toBe(true);
    expect(storeMeta.privacyAudit.ocrDownloadPaths[0]).toContain('@f3b43dc');
  });

  it('App Store #2: ships iOS 18+ Apple Vision RecognizeTextRequest Swift bridge, Rust commands & runtime Arabic backend selection with Tesseract fallback', async () => {
    const swiftSrc = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/ios/AppleVisionOcrBridge.swift'), 'utf8');
    expect(swiftSrc).toContain('RecognizeTextRequest');
    expect(swiftSrc).toContain('supportedRecognitionLanguages');
    expect(swiftSrc).toContain('hasPrefix("ar")');

    const rustSrc = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/src/lib.rs'), 'utf8');
    expect(rustSrc).toContain('fn check_apple_vision_ocr_capabilities');
    expect(rustSrc).toContain('fn recognize_image_with_apple_vision');

    expect(
      selectOptimalOcrBackend('ara+eng', {
        supported: true,
        supportsArabic: true,
        supportedLanguages: ['ar-SA', 'en-US'],
        engineName: 'Apple Vision',
      }),
    ).toBe('apple-vision');

    expect(
      selectOptimalOcrBackend('ara', {
        supported: true,
        supportsArabic: false,
        supportedLanguages: ['en-US'],
        engineName: 'Apple Vision',
      }),
    ).toBe('tesseract-wasm');

    const nodeCaps = await checkAppleVisionArabicSupport();
    expect(nodeCaps.supported).toBe(false);
    expect(selectOptimalOcrBackend('ara', nodeCaps)).toBe('tesseract-wasm');
  });

  it('Google Play #1 & #2: ships Arabic Pre-Launch Report checklist and Oman/GCC + keyword custom store listings', () => {
    const preLaunch = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'store/google-play-prelaunch-checklist.json'), 'utf8'),
    ) as {
      readonly testDeviceLocale: string;
      readonly mandatoryBeforeEveryPlayRelease: boolean;
      readonly checks: readonly { readonly category: string }[];
    };
    expect(preLaunch.mandatoryBeforeEveryPlayRelease).toBe(true);
    expect(preLaunch.testDeviceLocale).toBe('ar-SA');
    expect(preLaunch.checks.length).toBeGreaterThanOrEqual(5);

    const customListings = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'store/google-play-custom-listings.json'), 'utf8'),
    ) as {
      readonly customListings: readonly {
        readonly id: string;
        readonly targetCountries?: readonly string[];
        readonly targetKeywords?: readonly string[];
      }[];
    };
    expect(customListings.customListings).toHaveLength(3);
    const gcc = customListings.customListings.find((l) => l.id === 'oman-gcc-arabic-campus');
    expect(gcc?.targetCountries).toContain('OM');
    const mergeKw = customListings.customListings.find((l) => l.id === 'keyword-merge-pdf-ar');
    expect(mergeKw?.targetKeywords).toContain('دمج PDF');
    const compressKw = customListings.customListings.find((l) => l.id === 'keyword-compress-pdf-ar');
    expect(compressKw?.targetKeywords).toContain('ضغط PDF');
  });
});
