import { useState } from 'react';
import { useI18n } from '@i18n/I18nProvider';

export type GlossaryKey = 'dpi' | 'ocr' | 'bleed' | 'cmyk' | 'pdfa';

const GLOSSARY: Readonly<Record<GlossaryKey, { readonly labelEn: string; readonly labelAr: string; readonly en: string; readonly ar: string }>> = {
  dpi: {
    labelEn: 'DPI',
    labelAr: 'الدقة (DPI)',
    en: 'Dots Per Inch — higher DPI (200–300) means sharper prints but larger files; 96–150 DPI is ideal for screens and WhatsApp.',
    ar: 'نقطة في البوصة — الدقة الأعلى (200–300) تعني طباعة أوضح وحجماً أكبر، بينما 96–150 مثالية للشاشات والواتساب.',
  },
  ocr: {
    labelEn: 'OCR',
    labelAr: 'التعرّف الضوئي (OCR)',
    en: 'Optical Character Recognition — reads text inside scanned photos so you can search and copy words.',
    ar: 'قراءة النص الموجود داخل الصور الممسوحة ضوئياً لتحويل الملف إلى PDF قابل للبحث والنسخ.',
  },
  bleed: {
    labelEn: 'Bleed (3 mm)',
    labelAr: 'هامش القص (Bleed)',
    en: 'Extra 3 mm artwork margin beyond the trim edge so print-shop guillotines never leave thin white borders.',
    ar: 'هامش أمان إضافي (عادةً 3 مم) خارج خط القص حتى لا تظهر حواف بيضاء دقيقة عند التقطيع في المطبعة.',
  },
  cmyk: {
    labelEn: 'CMYK / RGB',
    labelAr: 'ألوان CMYK و RGB',
    en: 'Screens use RGB light; commercial presses print with CMYK inks (Cyan, Magenta, Yellow, Black).',
    ar: 'الشاشات تعرض ألوان RGB، بينما تعتمد المطابع التجارية على أحبار CMYK الأربعة.',
  },
  pdfa: {
    labelEn: 'PDF/A',
    labelAr: 'معيار PDF/A',
    en: 'Archival PDF standard with all fonts embedded so documents open identically years later.',
    ar: 'معيار أرشفة قياسي يضمّن جميع الخطوط لضمان فتح المستند بنفس الشكل بعد سنوات.',
  },
};

export interface GlossaryTermProps {
  readonly term: GlossaryKey;
}

export function GlossaryTerm({ term }: GlossaryTermProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [open, setOpen] = useState(false);
  const entry = GLOSSARY[term];

  return (
    <span className="glossary-wrap">
      <button
        type="button"
        className="glossary-trigger"
        aria-expanded={open}
        title={isAr ? entry.ar : entry.en}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}
      >
        ? {isAr ? entry.labelAr : entry.labelEn}
      </button>
      {open && (
        <span className="glossary-popover" role="note">
          {isAr ? entry.ar : entry.en}
        </span>
      )}
    </span>
  );
}
