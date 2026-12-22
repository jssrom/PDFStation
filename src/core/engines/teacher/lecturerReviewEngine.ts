import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { type OutputArtifact } from '../../types';
import { getLocalIsoDate, neutralizeCsvFormula, sanitizeFileName } from '../../utils/securityUtils';
import { cleanArabicExtractedText, normalizeArabicKeyForMatch } from '../arabic/arabicTextCore';
import { purgeAllMetadataObjectsFromDoc } from '../structural/structuralEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * 7. University Lecturer #1: Double-Blind Manuscript Preparation
 * ============================================================================ */

export interface DoubleBlindPrepResult {
  readonly sanitizedPdf: OutputArtifact;
  readonly checklistReport: OutputArtifact;
  readonly removedCommentsCount: number;
  readonly flaggedSelfCitations: readonly string[];
  readonly flaggedIdentityMatches: readonly string[];
}

const SELF_CITATION_RX =
  /(?:\b(?:our\s+(?:previous|earlier|prior)\s+(?:work|study|paper)|we\s+(?:previously|earlier)\s+(?:showed|proposed|demonstrated))\b|كما\s+(?:أشرنا|بيّنّا|أوضحنا)\s+سابقاً|في\s+(?:دراستنا|بحثنا)\s+السابق)/gi;

export async function prepareDoubleBlindManuscriptPdf(
  sourceBuffer: ArrayBuffer,
  options: {
    readonly authorNames: readonly string[];
    readonly affiliations: readonly string[];
    readonly outputBaseName: string;
    readonly extractedPageTexts?: readonly string[];
    readonly extractedPageNumbers?: readonly number[];
  },
): Promise<DoubleBlindPrepResult> {
  const doc = await PDFDocument.load(new Uint8Array(sourceBuffer), {
    ignoreEncryption: true,
    updateMetadata: false,
    throwOnInvalidObject: false,
  });

  purgeAllMetadataObjectsFromDoc(doc);

  let removedCommentsCount = 0;
  const commentSubtypes = new Set([
    'Text',
    'FreeText',
    'Popup',
    'Highlight',
    'Underline',
    'Squiggly',
    'StrikeOut',
    'Caret',
    'Ink',
    'Stamp',
  ]);
  for (const page of doc.getPages()) {
    const annotsRaw = page.node.get(PDFName.of('Annots'));
    const annots = annotsRaw !== undefined ? doc.context.lookup(annotsRaw) : undefined;
    if (!(annots instanceof PDFArray)) continue;
    const kept = [];
    for (let i = 0; i < annots.size(); i += 1) {
      const ref = annots.get(i);
      const ad = doc.context.lookup(ref);
      const st = ad instanceof PDFDict ? ad.get(PDFName.of('Subtype')) : undefined;
      const stName = st instanceof PDFName ? st.decodeText() : '';
      if (commentSubtypes.has(stName)) {
        removedCommentsCount += 1;
      } else {
        if (ad instanceof PDFDict) {
          ad.delete(PDFName.of('T'));
          ad.delete(PDFName.of('Popup'));
        }
        kept.push(ref);
      }
    }
    page.node.set(PDFName.of('Annots'), doc.context.obj(kept));
  }

  const pageTexts = options.extractedPageTexts ?? [];
  const pageNums = options.extractedPageNumbers;
  const flaggedSelfCitations: string[] = [];
  const flaggedIdentityMatches: string[] = [];
  const idTerms = [
    ...options.authorNames,
    ...options.affiliations,
    'Acknowledgements',
    'Acknowledgments',
    'الشكر والتقدير',
  ]
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);

  pageTexts.forEach((rawTxt, pIdx) => {
    const displayPageNum = pageNums?.[pIdx] ?? pIdx + 1;
    const cleaned = cleanArabicExtractedText(rawTxt, {
      autoFixOrder: true,
      preserveLineBreaks: true,
    });
    for (const line of cleaned.split('\n')) {
      SELF_CITATION_RX.lastIndex = 0;
      if (SELF_CITATION_RX.test(line)) {
        flaggedSelfCitations.push(`Page ${String(displayPageNum)}: ${line.slice(0, 110)}`);
      }
      for (const term of idTerms) {
        if (
          normalizeArabicKeyForMatch(line)
            .toLowerCase()
            .includes(normalizeArabicKeyForMatch(term).toLowerCase())
        ) {
          flaggedIdentityMatches.push(
            `Page ${String(displayPageNum)} [${term}]: ${line.slice(0, 95)}`,
          );
        }
      }
    }
  });

  const saved = await savePdfClean(doc);
  const md = [
    `# Double-Blind Review Preparation Report (${getLocalIsoDate()})`,
    `- Author/Creator/XMP Metadata: **Purged**`,
    `- Reviewer Comments & Annotations Removed: **${String(removedCommentsCount)}**`,
    `- Identity/Affiliation/Acknowledgement Lines to Mask: **${String(flaggedIdentityMatches.length)}**`,
    `- Probable Self-Citations to Anonymize: **${String(flaggedSelfCitations.length)}**`,
    '',
    ...(flaggedIdentityMatches.length > 0
      ? [
          '## Lines Mentioning Authors, Affiliations, or Acknowledgements',
          ...flaggedIdentityMatches.map((x) => `- ${x}`),
          '',
        ]
      : []),
    ...(flaggedSelfCitations.length > 0
      ? ['## Probable Self-Citations to Mask', ...flaggedSelfCitations.map((x) => `- ${x}`)]
      : []),
  ].join('\n');
  const mdBytes = new TextEncoder().encode(`\uFEFF${md}`);

  return {
    removedCommentsCount,
    flaggedSelfCitations,
    flaggedIdentityMatches,
    sanitizedPdf: {
      fileName: sanitizeFileName(
        `${options.outputBaseName.replace(/\.pdf$/i, '')}-double-blind`,
        '.pdf',
      ),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
    checklistReport: {
      fileName: sanitizeFileName(
        `${options.outputBaseName.replace(/\.pdf$/i, '')}-double-blind-audit`,
        '.md',
      ),
      mimeType: 'text/markdown',
      byteLength: mdBytes.byteLength,
      buffer: toIndependentBuffer(mdBytes),
    },
  };
}

/* ============================================================================
 * 8. University Lecturer #2: Post-OMR Psychometric Item Analysis
 * ============================================================================ */

export interface OmrItemAnalysisRow {
  readonly questionNumber: number;
  readonly correctOption: string;
  readonly difficultyIndexP: number;
  readonly discriminationIndexD: number;
  readonly optionCounts: Readonly<Record<string, number>>;
  readonly qualityFlag: 'good' | 'too-easy' | 'too-hard' | 'poor-discrimination';
}

export interface OmrItemAnalysisReport {
  readonly studentCount: number;
  readonly questionCount: number;
  readonly items: readonly OmrItemAnalysisRow[];
  readonly csvArtifact: OutputArtifact;
  readonly summaryMarkdown: string;
}

export function computeOmrItemAnalysis(
  answerKey: readonly string[],
  studentResponses: readonly (readonly string[])[],
): OmrItemAnalysisReport {
  const qCount = answerKey.length;
  const sCount = studentResponses.length;

  const scored = studentResponses.map((resp) => {
    let score = 0;
    for (let q = 0; q < qCount; q += 1) {
      if ((resp[q] ?? '').trim().toUpperCase() === (answerKey[q] ?? '').trim().toUpperCase()) {
        score += 1;
      }
    }
    return { resp, score };
  });
  scored.sort((a, b) => b.score - a.score);

  const groupSize =
    sCount >= 2 ? Math.max(1, Math.min(Math.floor(sCount / 2), Math.round(sCount * 0.27))) : 0;
  const upperGroup = groupSize > 0 ? scored.slice(0, groupSize) : [];
  const lowerGroup = groupSize > 0 ? scored.slice(sCount - groupSize) : [];

  const optionSet = new Set<string>(['A', 'B', 'C', 'D']);
  for (const k of answerKey) {
    const norm = k.trim().toUpperCase();
    if (norm.length > 0) optionSet.add(norm);
  }
  for (const s of scored) {
    for (const chRaw of s.resp) {
      const ch = chRaw.trim().toUpperCase();
      if (ch.length > 0) optionSet.add(ch);
    }
  }
  const optionCols = Array.from(optionSet);

  const items: OmrItemAnalysisRow[] = [];
  const csvLines = [
    [
      'Question',
      'Key',
      'Difficulty (p)',
      'Discrimination (D)',
      ...optionCols.map(neutralizeCsvFormula),
      'Blank',
      'Flag',
    ].join(','),
  ];

  for (let q = 0; q < qCount; q += 1) {
    const key = (answerKey[q] ?? '').trim().toUpperCase();
    const counts: Record<string, number> = { BLANK: 0 };
    for (const col of optionCols) counts[col] = 0;
    let totalCorrect = 0;

    for (const s of scored) {
      const ch = (s.resp[q] ?? '').trim().toUpperCase();
      if (ch === '') counts['BLANK'] = (counts['BLANK'] ?? 0) + 1;
      else counts[ch] = (counts[ch] ?? 0) + 1;
      if (ch === key) totalCorrect += 1;
    }

    const upperCorrect = upperGroup.filter(
      (s) => (s.resp[q] ?? '').trim().toUpperCase() === key,
    ).length;
    const lowerCorrect = lowerGroup.filter(
      (s) => (s.resp[q] ?? '').trim().toUpperCase() === key,
    ).length;

    const p = sCount > 0 ? Number((totalCorrect / sCount).toFixed(2)) : 0;
    const d =
      groupSize > 0 ? Number((upperCorrect / groupSize - lowerCorrect / groupSize).toFixed(2)) : 0;
    const qualityFlag: OmrItemAnalysisRow['qualityFlag'] =
      p > 0.9 ? 'too-easy' : p < 0.25 ? 'too-hard' : d < 0.2 ? 'poor-discrimination' : 'good';

    items.push({
      questionNumber: q + 1,
      correctOption: key,
      difficultyIndexP: p,
      discriminationIndexD: d,
      optionCounts: counts,
      qualityFlag,
    });

    csvLines.push(
      [
        String(q + 1),
        neutralizeCsvFormula(key),
        String(p),
        String(d),
        ...optionCols.map((col) => String(counts[col] ?? 0)),
        String(counts['BLANK'] ?? 0),
        qualityFlag,
      ].join(','),
    );
  }

  const csvBytes = new TextEncoder().encode(`\uFEFF${csvLines.join('\n')}\n`);
  const summaryMarkdown = [
    `# OMR Psychometric Item Analysis (${String(sCount)} students · ${String(qCount)} questions)`,
    ...items.map(
      (it) =>
        `- Q${String(it.questionNumber)} (Key ${it.correctOption}): p=${String(it.difficultyIndexP)}, D=${String(it.discriminationIndexD)} [${it.qualityFlag}]`,
    ),
  ].join('\n');

  return {
    studentCount: sCount,
    questionCount: qCount,
    items,
    summaryMarkdown,
    csvArtifact: {
      fileName: sanitizeFileName(`omr-item-analysis-${getLocalIsoDate()}`, '.csv'),
      mimeType: 'text/csv',
      byteLength: csvBytes.byteLength,
      buffer: toIndependentBuffer(csvBytes),
    },
  };
}
