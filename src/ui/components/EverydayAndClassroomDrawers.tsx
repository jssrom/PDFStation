import { useState } from 'react';
import { analyzeArabicPassageReadability, type ArabicReadabilityReport } from '@core/engines/teacher/arabicLiteracyEngine';
import { buildExamTimetableIcsArtifact, exportTickedRubricChecklistReceipt, extractRubricChecklistFromText, parseExamTimetableRows, type RubricChecklistItem } from '@core/engines/student/examTimetableAndRubricEngine';
import { computeOmrItemAnalysis, type OmrItemAnalysisReport } from '@core/engines/teacher/lecturerReviewEngine';
import { type PdfSafetyTrafficLightReport } from '@core/engines/everyday/pdfSafetyAndSearchEngine';
import { useI18n } from '@i18n/I18nProvider';

export interface EverydayAndClassroomDrawersProps {
  readonly scope: 'safety-search' | 'student' | 'teacher-handwriting' | 'lecturer-omr';
  readonly activeDocKey?: string | null;
  readonly loadActivePdfBuffer?: () => Promise<ArrayBuffer | null>;
}

export function EverydayAndClassroomDrawers({
  scope,
  activeDocKey = null,
  loadActivePdfBuffer,
}: EverydayAndClassroomDrawersProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const [safetyReport, setSafetyReport] = useState<PdfSafetyTrafficLightReport | null>(null);
  const [multiQuery, setMultiQuery] = useState('');
  const [multiHits, setMultiHits] = useState<readonly { readonly fileName: string; readonly pageNumber: number; readonly snippet: string }[]>([]);

  const [timetableText, setTimetableText] = useState('COMP2101 | 2026-12-28 | 09:00 | Hall B-204\nMATH1040 | 2026-12-30 | 11:30 | Hall A-102');
  const [icsMsg, setIcsMsg] = useState<string | null>(null);
  const [rubricInput, setRubricInput] = useState('1. Clear thesis statement and research question (20%)\n2. Properly cited APA 7th references (30%)\n3. Diagrams and units verified (50%)');
  const [rubricItems, setRubricItems] = useState<readonly RubricChecklistItem[]>(() =>
    extractRubricChecklistFromText('1. Clear thesis statement and research question (20%)\n2. Properly cited APA 7th references (30%)\n3. Diagrams and units verified (50%)'),
  );

  const [handwritingInput, setHandwritingInput] = useState('ب، ت، س، ع، م، مدرسة');
  const [handwritingStyle, setHandwritingStyle] = useState<'naskh' | 'ruqah'>('naskh');
  const [handwritingMsg, setHandwritingMsg] = useState<string | null>(null);
  const [passageText, setPassageText] = useState('ذهب الطالب إلى المكتبة صباحاً لقراءة كتاب جديد عن العلوم والفضاء.');
  const [readability, setReadability] = useState<ArabicReadabilityReport | null>(null);

  const [blindAuthors, setBlindAuthors] = useState('');
  const [blindAffil, setBlindAffil] = useState('');
  const [blindMsg, setBlindMsg] = useState<string | null>(null);
  const [omrKeyInput, setOmrKeyInput] = useState('A,B,C,D');
  const [omrRespInput, setOmrRespInput] = useState('A,B,C,D\nA,B,A,D\nA,C,A,B\nB,C,A,B');
  const [omrAnalysis, setOmrAnalysis] = useState<OmrItemAnalysisReport | null>(null);

  if (scope === 'safety-search') {
    return (
      <>
        <details className="result-more-menu" data-drawer-id="drawer-pdf-safety-check">
          <summary>{isAr ? 'فحص أمان الملف: هل هذا الـ PDF آمن للفتح؟ (روابط مضللة وأكواد ومرفقات)' : 'Is This PDF Safe to Open? (Links, Spoofs, Scripts & Attachments)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { inspectPdfSafetyTrafficLight } = await import('@core/engines/everyday/pdfSafetyAndSearchEngine');
                    setSafetyReport(await inspectPdfSafetyTrafficLight(buf, activeDocKey ?? 'document.pdf'));
                  })
                  .catch(() => { setSafetyReport(null); });
              }}
            >
              {isAr ? 'فحص أمان الملف المحمّل الآن' : 'Inspect Loaded PDF Safety Now'}
            </button>
            {safetyReport !== null && (
              <div
                className={
                  safetyReport.verdict === 'red'
                    ? 'alert-banner alert-banner--warn'
                    : safetyReport.verdict === 'amber'
                      ? 'alert-banner alert-banner--notice'
                      : 'alert-banner alert-banner--safe'
                }
                role="status"
                style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '0.25rem' }}
              >
                <strong>{isAr ? safetyReport.verdictLabelAr : safetyReport.verdictLabelEn}</strong>
                {(isAr ? safetyReport.reasonsAr : safetyReport.reasonsEn).map((r, idx) => (
                  <small key={`sr-${String(idx)}`}>{r}</small>
                ))}
              </div>
            )}
          </div>
        </details>

        <details className="result-more-menu" data-drawer-id="drawer-multi-pdf-arabic-search">
          <summary>{isAr ? 'بحث عربي ذكي داخل عدة ملفات PDF دفعة واحدة (يتجاهل التشكيل والهمزات)' : 'Arabic-Aware Search Across Multiple PDFs at Once'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <input
                type="text"
                className="text-input"
                style={{ flex: 1 }}
                value={multiQuery}
                onChange={(e) => { setMultiQuery(e.target.value); }}
                placeholder={isAr ? 'ابحث عن كلمة عربية أو إنجليزية (مثال: اختبار أو البلوشي)...' : 'Search Arabic or English keyword across files...'}
              />
              <label className="btn btn--sm btn--primary">
                <span>{isAr ? 'اختر ملفات PDF للبحث' : 'Pick PDFs to Search'}</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const list = Array.from(e.target.files ?? []);
                    if (list.length === 0 || multiQuery.trim().length === 0) return;
                    void Promise.all(list.map(async (f) => ({ fileName: f.name, buffer: await f.arrayBuffer() })))
                      .then(async (loaded) => {
                        const { searchAcrossMultiplePdfsArabicAware } = await import('@core/engines/everyday/pdfSafetyAndSearchEngine');
                        setMultiHits(await searchAcrossMultiplePdfsArabicAware(loaded, multiQuery));
                      })
                      .catch(() => { setMultiHits([]); });
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            {multiHits.length > 0 && (
              <ul className="doc-list">
                {multiHits.slice(0, 12).map((h, i) => (
                  <li key={`mh-${String(i)}`} style={{ fontSize: '0.82rem' }}>
                    <strong><bdi>{h.fileName}</bdi></strong> (p.{String(h.pageNumber)}): {h.snippet}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      </>
    );
  }

  if (scope === 'student') {
    return (
      <>
        <details className="result-more-menu" data-drawer-id="drawer-exam-timetable-ics">
          <summary>{isAr ? 'تحويل جدول الاختبارات إلى تقويم الهاتف (.ics) مع تذكير قبل يوم' : 'Export Exam Timetable to Phone Calendar (.ics + 24h Reminder)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <textarea
              className="text-input"
              rows={3}
              value={timetableText}
              onChange={(e) => { setTimetableText(e.target.value); }}
            />
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => {
                const events = parseExamTimetableRows(timetableText);
                if (events.length === 0) {
                  setIcsMsg(isAr ? 'أضف سطراً يحتوي على تاريخ بصيغة YYYY-MM-DD.' : 'Add at least one row with a date.');
                  return;
                }
                const art = buildExamTimetableIcsArtifact(events, 'exam-schedule');
                void import('@ui/utils/safeDownload').then(({ triggerArtifactDownload }) => {
                  triggerArtifactDownload(art);
                  setIcsMsg(isAr ? `✓ تم تصدير ${String(events.length)} موعد اختبار مع تذكير قبل ٢٤ ساعة.` : `✓ Exported ${String(events.length)} exam event(s) with 24h alarms.`);
                });
              }}
            >
              {isAr ? 'تصدير ملف التقويم (.ics)' : 'Download Calendar (.ics)'}
            </button>
            {icsMsg !== null && <small className="text-safe">{icsMsg}</small>}
          </div>
        </details>

        <details className="result-more-menu" data-drawer-id="drawer-rubric-checklist">
          <summary>{isAr ? 'تحويل معايير التقييم (Rubric) إلى قائمة تحقق قبل التسليم' : 'Turn Teacher Rubric into Pre-Submission Checklist Receipt'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <textarea
              className="text-input"
              rows={3}
              value={rubricInput}
              onChange={(e) => {
                setRubricInput(e.target.value);
                setRubricItems(extractRubricChecklistFromText(e.target.value));
              }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
              {rubricItems.map((it, idx) => (
                <label key={it.id} className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={it.checked}
                    onChange={(e) => {
                      setRubricItems(rubricItems.map((row, i) => (i === idx ? { ...row, checked: e.target.checked } : row)));
                    }}
                  />
                  <span>{it.criterion}</span>
                </label>
              ))}
            </div>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => {
                const art = exportTickedRubricChecklistReceipt(rubricItems, 'assignment');
                void import('@ui/utils/safeDownload').then(({ triggerArtifactDownload }) => {
                  triggerArtifactDownload(art);
                });
              }}
            >
              {isAr ? 'تصدير قائمة التحقق مع إيصال التسليم (.md)' : 'Export Ticked Checklist Receipt (.md)'}
            </button>
          </div>
        </details>
      </>
    );
  }

  if (scope === 'teacher-handwriting') {
    return (
      <>
        <details className="result-more-menu" data-drawer-id="drawer-arabic-handwriting-sheets">
          <summary>{isAr ? 'توليد أوراق تدريب الخط العربي بأشكال الحرف الأربعة (النسخ / الرقعة)' : 'Arabic Handwriting Practice Sheets (4 Contextual Forms · Naskh / Ruq’ah)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field">
                <span>{isAr ? 'الحروف أو الكلمات (مفصولة بفاصلة)' : 'Letters or Words (comma-separated)'}</span>
                <input type="text" className="text-input" value={handwritingInput} onChange={(e) => { setHandwritingInput(e.target.value); }} />
              </label>
              <label className="field">
                <span>{isAr ? 'الخط' : 'Script Style'}</span>
                <select className="select-input" value={handwritingStyle} onChange={(e) => { setHandwritingStyle(e.target.value as 'naskh' | 'ruqah'); }}>
                  <option value="naskh">{isAr ? 'خط النسخ' : 'Naskh'}</option>
                  <option value="ruqah">{isAr ? 'خط الرقعة' : 'Ruq’ah'}</option>
                </select>
              </label>
            </div>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => {
                const tokens = handwritingInput.split(/[،,\n]+/).map((s) => s.trim()).filter((s) => s.length > 0);
                void import('@core/engines/teacher/arabicLiteracyEngine')
                  .then(({ generateArabicHandwritingSheetPdf }) => generateArabicHandwritingSheetPdf({ wordsOrLetters: tokens, scriptStyle: handwritingStyle }))
                  .then(async (art) => {
                    const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                    triggerArtifactDownload(art);
                    setHandwritingMsg(isAr ? '✓ تم توليد ورقة تدريب الخط العربي (A4).' : '✓ Generated A4 Arabic handwriting tracing sheet.');
                  })
                  .catch(() => { setHandwritingMsg(null); });
              }}
            >
              {isAr ? 'توليد ورقة التدريب PDF' : 'Generate Tracing Sheet PDF'}
            </button>
            {handwritingMsg !== null && <small className="text-safe">{handwritingMsg}</small>}
          </div>
        </details>

        <details className="result-more-menu" data-drawer-id="drawer-arabic-readability">
          <summary>{isAr ? 'قياس مستوى مقروئية نص عربي للصف الدراسي (سهل / متوسط / متقدم)' : 'Arabic Passage Reading-Level Meter (Easy / Medium / Hard)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <textarea className="text-input" rows={3} value={passageText} onChange={(e) => { setPassageText(e.target.value); }} />
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => { setReadability(analyzeArabicPassageReadability(passageText)); }}
            >
              {isAr ? 'تحليل مستوى القراءة' : 'Measure Reading Level'}
            </button>
            {readability !== null && (
              <p className="field-hint" style={{ margin: 0 }}>
                <strong>{isAr ? readability.levelLabelAr : readability.levelLabelEn}</strong> ({isAr ? readability.recommendedGradeAr : readability.recommendedGradeEn}) · {isAr ? `متوسط الجملة: ${String(readability.avgSentenceLengthWords)} كلمة · متوسط الكلمة: ${String(readability.avgWordLengthChars)} حروف` : `Avg sentence: ${String(readability.avgSentenceLengthWords)} words · Avg word: ${String(readability.avgWordLengthChars)} chars`}
              </p>
            )}
          </div>
        </details>
      </>
    );
  }

  return (
    <>
      <details className="result-more-menu" data-drawer-id="drawer-double-blind-manuscript">
        <summary>{isAr ? 'تجهيز ورقة بحثية للتحكيم المزدوج المجهول (Double-Blind Review)' : 'Prepare Manuscript for Double-Blind Peer Review'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
          <div className="form-grid">
            <label className="field"><span>{isAr ? 'أسماء المؤلفين (مفصولة بفاصلة)' : 'Author names to flag'}</span><input type="text" className="text-input" value={blindAuthors} onChange={(e) => { setBlindAuthors(e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'الانتماءات الجامعية' : 'Affiliations to flag'}</span><input type="text" className="text-input" value={blindAffil} onChange={(e) => { setBlindAffil(e.target.value); }} /></label>
          </div>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
            onClick={() => {
              if (loadActivePdfBuffer === undefined) return;
              void loadActivePdfBuffer()
                .then(async (buf) => {
                  if (buf === null) return;
                  const [{ prepareDoubleBlindManuscriptPdf }, { openLocalPdfJsDocument }, { triggerArtifactDownload }] = await Promise.all([
                    import('@core/engines/teacher/lecturerReviewEngine'),
                    import('@core/rendering/pdfjsLoader'),
                    import('@ui/utils/safeDownload'),
                  ]);
                  const extractedPageTexts: string[] = [];
                  const extractedPageNumbers: number[] = [];
                  try {
                    const jsDoc = await openLocalPdfJsDocument(new Uint8Array(buf));
                    try {
                      const pageOrder: number[] =
                        jsDoc.numPages <= 250
                          ? Array.from({ length: jsDoc.numPages }, (_, idx) => idx + 1)
                          : [
                              ...Array.from({ length: 150 }, (_, idx) => idx + 1),
                              ...Array.from({ length: 50 }, (_, idx) => jsDoc.numPages - 49 + idx),
                            ];
                      for (const i of pageOrder) {
                        const pg = await jsDoc.getPage(i);
                        try {
                          const tc = await pg.getTextContent();
                          extractedPageTexts.push(tc.items.map((it) => it.str ?? '').join(' '));
                          extractedPageNumbers.push(i);
                        } finally {
                          pg.cleanup();
                        }
                      }
                    } finally {
                      await jsDoc.destroy();
                    }
                  } catch {
                    // Proceed with metadata & comment stripping even if text layer is unavailable
                  }
                  const res = await prepareDoubleBlindManuscriptPdf(buf, {
                    authorNames: blindAuthors.split(/[،,]+/),
                    affiliations: blindAffil.split(/[،,]+/),
                    outputBaseName: activeDocKey ?? 'manuscript.pdf',
                    extractedPageTexts,
                    extractedPageNumbers,
                  });
                  triggerArtifactDownload(res.sanitizedPdf);
                  triggerArtifactDownload(res.checklistReport);
                  setBlindMsg(
                    isAr
                      ? `✓ تم مسح البيانات والتعليقات (${String(res.removedCommentsCount)}) ورصد ${String(res.flaggedIdentityMatches.length + res.flaggedSelfCitations.length)} موضع للمراجعة.`
                      : `✓ Stripped metadata & ${String(res.removedCommentsCount)} comment(s); flagged ${String(res.flaggedIdentityMatches.length + res.flaggedSelfCitations.length)} line(s) for review.`,
                  );
                })
                .catch(() => { setBlindMsg(null); });
            }}
          >
            {isAr ? 'تصدير نسخة التحكيم المجهول + قائمة المراجعة' : 'Export Double-Blind Copy + Audit Checklist'}
          </button>
          {blindMsg !== null && <small className="text-safe">{blindMsg}</small>}
        </div>
      </details>

      <details className="result-more-menu" data-drawer-id="drawer-omr-item-analysis">
        <summary>{isAr ? 'تحليل بنود الاختبار بعد التصحيح الآلي OMR (معامل الصعوبة والتمييز والمشتتات)' : 'Post-OMR Psychometric Item Analysis (Difficulty p, Discrimination D & Distractors)'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
          <label className="field"><span>{isAr ? 'مفتاح الإجابات (مثال: A,B,C,D)' : 'Answer Key (e.g. A,B,C,D)'}</span><input type="text" className="text-input" value={omrKeyInput} onChange={(e) => { setOmrKeyInput(e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'إجابات الطلاب (سطر لكل طالب)' : 'Student Responses (one row per student)'}</span><textarea className="text-input" rows={4} value={omrRespInput} onChange={(e) => { setOmrRespInput(e.target.value); }} /></label>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => {
                const key = omrKeyInput.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
                const rows = omrRespInput.split('\n').map((l) => l.split(',').map((s) => s.trim())).filter((r) => r.length > 0);
                setOmrAnalysis(computeOmrItemAnalysis(key, rows));
              }}
            >
              {isAr ? 'حساب معاملات الصعوبة والتمييز' : 'Run Item Analysis'}
            </button>
            {omrAnalysis !== null && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  void import('@ui/utils/safeDownload').then(({ triggerArtifactDownload }) => {
                    triggerArtifactDownload(omrAnalysis.csvArtifact);
                  });
                }}
              >
                {isAr ? 'تنزيل التقرير CSV' : 'Download CSV'}
              </button>
            )}
          </div>
          {omrAnalysis !== null && <pre className="extracted-preview" style={{ maxBlockSize: '120px' }}>{omrAnalysis.summaryMarkdown}</pre>}
        </div>
      </details>
    </>
  );
}
