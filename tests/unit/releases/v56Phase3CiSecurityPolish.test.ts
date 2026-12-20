import fs from 'node:fs';
import path from 'node:path';
import { zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeOfficeToPdf, parseOfficeOoxmlBuffer } from '@core/engines/everyday/officeToPdfEngine';
import { formatCitation, parseBibTexAndRis } from '@core/engines/student/studentExpansionEngine';
import { TOOL_REGISTRY } from '@core/registry/toolRegistry';
import {
  EMPTY_PERSONAL_PROFILE,
  loadPersonalProfile,
  savePersonalProfile,
} from '@core/utils/personalProfileStore';

const REPO_ROOT = path.resolve(__dirname, '../../..');

function makeDocxBuffer(entries: Record<string, string>): ArrayBuffer {
  const raw: Record<string, Uint8Array> = {};
  const enc = new TextEncoder();
  for (const [k, v] of Object.entries(entries)) raw[k] = enc.encode(v);
  const z = zipSync(raw);
  const copy = new Uint8Array(z.byteLength);
  copy.set(z);
  return copy.buffer;
}

describe('v5.6.0 Phase 3 — CI/CD Gate, Desktop Security, Profile Expiry, DOCX Tables & APA 7 Citations', () => {
  it('Bug #1, Logical #6, Security #4 & #5: unified blocking Pages E2E gate, Node 22, SHA-pinned actions & Vitest 4.1.12+', () => {
    const pagesYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/pages.yml'), 'utf8');
    expect(pagesYml).toContain('npm run check:bundle');
    expect(pagesYml).toContain('npm run test:e2e');
    expect(pagesYml).toContain("node-version: '22'");

    const releaseYml = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/release.yml'), 'utf8');
    expect(releaseYml).toMatch(/softprops\/action-gh-release@[0-9a-f]{40}/);
    expect(releaseYml).not.toContain('deploy-pages');

    const e2eVisual = fs.readFileSync(path.join(REPO_ROOT, 'tests/e2e/visual-and-themes.spec.ts'), 'utf8');
    expect(e2eVisual).not.toContain('Toggle theme');
    expect(e2eVisual).toContain('Theme mode');

    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      readonly version: string;
      readonly devDependencies: Readonly<Record<string, string>>;
    };
    // Any valid version: a fixed value here would fail on every release bump.
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    // Vitest 4.1.12+ drops tinypool and the vulnerable @vitest/mocker versions.
    const [major = 0, minor = 0, patch = 0] = (pkg.devDependencies['vitest'] ?? '').replace(/^[\^~]/, '').split('.').map(Number);
    expect(major * 1_000_000 + minor * 1_000 + patch).toBeGreaterThanOrEqual(4_001_012);
  });

  it('Security #3 & #6: Rust desktop batch requires native-approved scope; personal profile honors auto-expiry & PRIVACY.md documents retention', () => {
    const rustSrc = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/src/lib.rs'), 'utf8');
    expect(rustSrc).toContain('approved_by_native_dialog');
    expect(rustSrc).toContain('fn get_approved_batch_scope');
    expect(rustSrc).toContain('fn clear_approved_batch_scope');
    expect(rustSrc).toContain('webview cannot override native-approved');

    const privacyMd = fs.readFileSync(path.join(REPO_ROOT, 'PRIVACY.md'), 'utf8');
    expect(privacyMd).toContain('auto-expiry');
    expect(privacyMd).toContain('content hash');

    const store = new Map<string, string>();
    const prevWin = (globalThis as Record<string, unknown>)['window'];
    (globalThis as Record<string, unknown>)['window'] = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    };
    try {
      const t0 = 1_700_000_000_000;
      savePersonalProfile(
        { ...EMPTY_PERSONAL_PROFILE, enabled: true, fullName: 'Salim', retentionDays: 7 },
        t0,
      );
      expect(loadPersonalProfile(t0 + 3 * 86_400_000).fullName).toBe('Salim');
      expect(loadPersonalProfile(t0 + 8 * 86_400_000).fullName).toBe('');
      expect(loadPersonalProfile(t0 + 8 * 86_400_000).enabled).toBe(false);
    } finally {
      if (prevWin === undefined) Reflect.deleteProperty(globalThis, 'window');
      else (globalThis as Record<string, unknown>)['window'] = prevWin;
    }
  });

  it('Bug #4: Word (.docx) parser preserves tables, headers & footers without injecting filename as a fake title', async () => {
    const buf = makeDocxBuffer({
      'word/header1.xml': '<w:hdr><w:p><w:r><w:t>University Engineering Dept</w:t></w:r></w:p></w:hdr>',
      'word/footer1.xml': '<w:ftr><w:p><w:r><w:t>Confidential 2026</w:t></w:r></w:p></w:ftr>',
      'word/document.xml': [
        '<w:document><w:body>',
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Lab Report</w:t></w:r></w:p>',
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Metric</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr>',
        '<w:tr><w:tc><w:p><w:r><w:t>Temp</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>42 C</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
        '</w:body></w:document>',
      ].join(''),
    });
    const sections = parseOfficeOoxmlBuffer('report_ar.docx', buf);
    expect(sections[0]?.heading).toBe('');
    expect(sections[0]?.headerText).toBe('University Engineering Dept');
    expect(sections[0]?.footerText).toBe('Confidential 2026');
    expect(sections[0]?.blocks?.some((b) => b.kind === 'table')).toBe(true);

    const out = await executeOfficeToPdf(
      { tool: 'office-to-pdf', fileName: 'report_ar.docx', fileBuffer: buf, outputFileName: 'report_ar.pdf' },
      () => {},
    );
    const pdf = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    expect(pdf.getPageCount()).toBe(1);
  });

  it('Bug #7 & #8: APA 7 keeps authorless URLs, uses en dash for page ranges, fixes Arabic punctuation & removes stale 5.2 text', () => {
    const raw = [
      '@misc{web2026, title={Oman Open Data Portal}, year={2026}, url={https://data.gov.om/report}}',
      '@article{ar2026, author={سالم البلوشي و فاطمة الحارثي}, title={تحليل البيانات المحلية}, journal={مجلة الهندسة}, year={2026}, volume={5}, number={1}, pages={12--29}}',
      '@article{latInAr, author={Smith, John and Doe, Jane}, title={Offline WASM}, journal={Web Systems}, year={2026}, pages={4--10}}',
    ].join('\n');
    const parsed = parseBibTexAndRis(raw);
    expect(parsed).toHaveLength(3);

    const webApa = formatCitation(parsed[0] as NonNullable<typeof parsed[0]>, 'apa', 'en', 1);
    expect(webApa).toBe('Oman Open Data Portal. (2026). https://data.gov.om/report');

    const arApa = formatCitation(parsed[1] as NonNullable<typeof parsed[1]>, 'apa', 'ar', 2);
    expect(arApa).toContain('سالم البلوشي، وفاطمة الحارثي. (2026).');
    expect(arApa).toContain('12\u201329');

    const latInArApa = formatCitation(parsed[2] as NonNullable<typeof parsed[2]>, 'apa', 'ar', 3);
    expect(latInArApa).toContain('Smith, J., & Doe, J.');
    expect(latInArApa).toContain('4\u201310');

    const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    expect(appSrc).not.toContain('New in 5.2');
    expect(appSrc).not.toContain('الجديد في 5.2');
    expect(appSrc).toContain('__APP_VERSION__');
    expect(TOOL_REGISTRY.length).toBeGreaterThanOrEqual(130);
  });
});
