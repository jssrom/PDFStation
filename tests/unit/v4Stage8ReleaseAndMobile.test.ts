import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { clampRenderDpiForDevice } from '@core/device/capabilities';
import { CURRENT_WHATS_NEW_VERSION } from '@core/utils/preferencesStore';

const REPO_ROOT = path.resolve(__dirname, '../..');

describe('v4.0 Stage 8 Mobile Store, Tauri 2, TWA & Release Alignment Suite', () => {
  it('App Store 7: clamps rasterization DPI safely for older iPhones while preserving 300 DPI on desktop', () => {
    expect(clampRenderDpiForDevice(300, { maxRenderDpi: 150 })).toBe(150);
    expect(clampRenderDpiForDevice(110, { maxRenderDpi: 150 })).toBe(110);
    expect(clampRenderDpiForDevice(300, { maxRenderDpi: 300 })).toBe(300);
  });

  it('aligns v5.0.0 version across package.json, preferencesStore, Tauri config, and TWA manifest (API 36)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };
    const tauri = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/tauri.conf.json'), 'utf8')) as {
      version: string;
      bundle: { fileAssociations: readonly { ext: readonly string[] }[] };
    };
    const twa = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'twa/twa-manifest.json'), 'utf8')) as {
      appVersionName: string;
      targetSdkVersion: number;
      compileSdkVersion: number;
    };

    expect(pkg.version).toBe('5.1.0');
    expect(CURRENT_WHATS_NEW_VERSION).toBe('5.1.0');
    expect(tauri.version).toBe('5.1.0');
    expect(tauri.bundle.fileAssociations[0]?.ext).toContain('pdf');
    expect(twa.appVersionName).toBe('5.1.0');
    expect(twa.targetSdkVersion).toBe(36);
    expect(twa.compileSdkVersion).toBe(36);
  });

  it('ships valid Arabic/English store metadata and Digital Asset Links JSON', () => {
    const meta = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'store/app-store-metadata.json'), 'utf8')) as {
      privacyHeadline: string;
      locales: { 'ar-SA': { keywords: string }; 'en-US': { name: string } };
    };
    expect(meta.privacyHeadline).toContain('Data Not Collected');
    expect(meta.locales['ar-SA'].keywords).toContain('دمج PDF');
    expect(meta.locales['en-US'].name).toContain('PDF Studio');

    const assetlinks = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'public/.well-known/assetlinks.json'), 'utf8'),
    ) as readonly { target: { package_name: string } }[];
    expect(assetlinks[0]?.target.package_name).toBe('org.pdftoolbox.wasm.studio');
  });
});
