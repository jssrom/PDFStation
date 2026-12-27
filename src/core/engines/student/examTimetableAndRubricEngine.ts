import { type OutputArtifact } from '../../types';
import { getLocalIsoDate, sanitizeFileName } from '../../utils/securityUtils';
import { cleanArabicExtractedText } from '../arabic/arabicTextCore';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/* ============================================================================
 * 3. Student #1: Exam Timetable -> .ics Calendar Exporter (24h Reminder)
 * ============================================================================ */

export interface ExamScheduleEvent {
  readonly course: string;
  readonly dateIso: string;
  readonly startTime24: string;
  readonly durationMinutes: number;
  readonly location: string;
}

function normalizeArabicDigits(s: string): string {
  return s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function parseExamTimetableRows(rawText: string): readonly ExamScheduleEvent[] {
  const cleaned = normalizeArabicDigits(
    cleanArabicExtractedText(rawText, { autoFixOrder: true, preserveLineBreaks: true }),
  );
  const events: ExamScheduleEvent[] = [];

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (line.length < 8) continue;

    const isoMatch = /(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(line);
    const dmyMatch = /(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(line);
    let yearNum: number;
    let monthNum: number;
    let dayNum: number;
    if (isoMatch !== null) {
      yearNum = Number(isoMatch[1]);
      monthNum = Number(isoMatch[2]);
      dayNum = Number(isoMatch[3]);
    } else if (dmyMatch !== null) {
      yearNum = Number(dmyMatch[3]);
      monthNum = Number(dmyMatch[2]);
      dayNum = Number(dmyMatch[1]);
    } else {
      continue;
    }
    if (
      yearNum < 2000 ||
      yearNum > 2100 ||
      monthNum < 1 ||
      monthNum > 12 ||
      dayNum < 1 ||
      dayNum > 31
    ) {
      continue;
    }
    const dateIso = `${String(yearNum)}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

    const timeMatch = /(\d{1,2}):(\d{2})/.exec(line);
    const rawH = timeMatch !== null ? Math.min(23, Math.max(0, Number(timeMatch[1]))) : 9;
    const rawM = timeMatch !== null ? Math.min(59, Math.max(0, Number(timeMatch[2]))) : 0;
    const startTime24 = `${String(rawH).padStart(2, '0')}:${String(rawM).padStart(2, '0')}`;

    const courseMatch = /[A-Z]{2,5}\s?\d{3,4}/.exec(line);
    const hallMatch = /(?:Hall|Room|قاعة|مبنى)\s*[:#-]?\s*([A-Za-z0-9\u0621-\u064A\u066E-\u06D3\u06FA-\u06FC-]+)/i.exec(line);
    const strippedCourse = line
      .replace(/\d{4}[/-]\d{1,2}[/-]\d{1,2}/g, '')
      .replace(/\d{1,2}[/-]\d{1,2}[/-]\d{4}/g, '')
      .replace(/\d{1,2}:\d{2}/g, '')
      .replace(/[|,]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    events.push({
      course:
        courseMatch !== null
          ? `${courseMatch[0]} — ${strippedCourse.slice(0, 48)}`
          : strippedCourse.slice(0, 60) || 'Exam',
      dateIso,
      startTime24,
      durationMinutes: 120,
      location: hallMatch?.[0] ?? '',
    });
  }

  return events;
}

function escapeIcsText(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

export function buildExamTimetableIcsArtifact(
  events: readonly ExamScheduleEvent[],
  baseFileName = 'exam-timetable',
): OutputArtifact {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//PDF Station//Exam Timetable//EN',
    'CALSCALE:GREGORIAN',
  ];

  const stampNow = `${getLocalIsoDate().replace(/-/g, '')}T000000Z`;
  events.forEach((ev, idx) => {
    const [yStr, mStr, dStr] = ev.dateIso.split('-');
    const [hhRaw, mmRaw] = ev.startTime24.split(':');
    const startDt = new Date(
      Date.UTC(
        Number(yStr ?? '2026'),
        Math.max(0, Number(mStr ?? '1') - 1),
        Number(dStr ?? '1'),
        Number(hhRaw ?? '9'),
        Number(mmRaw ?? '0'),
        0,
      ),
    );
    const endDt = new Date(startDt.getTime() + Math.max(30, ev.durationMinutes) * 60_000);
    const fmtIcsDt = (dt: Date): string =>
      `${String(dt.getUTCFullYear())}${String(dt.getUTCMonth() + 1).padStart(2, '0')}${String(dt.getUTCDate()).padStart(2, '0')}T${String(dt.getUTCHours()).padStart(2, '0')}${String(dt.getUTCMinutes()).padStart(2, '0')}00`;

    const startFormatted = fmtIcsDt(startDt);
    const endFormatted = fmtIcsDt(endDt);

    lines.push(
      'BEGIN:VEVENT',
      `UID:pdfstation-exam-${startFormatted}-${String(idx + 1)}@local`,
      `DTSTAMP:${stampNow}`,
      `DTSTART:${startFormatted}`,
      `DTEND:${endFormatted}`,
      `SUMMARY:${escapeIcsText(ev.course)}`,
      ...(ev.location.length > 0 ? [`LOCATION:${escapeIcsText(ev.location)}`] : []),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:Reminder: ${escapeIcsText(ev.course)} tomorrow`,
      'TRIGGER:-P1D',
      'END:VALARM',
      'END:VEVENT',
    );
  });

  lines.push('END:VCALENDAR');
  const encoded = new TextEncoder().encode(`${lines.join('\r\n')}\r\n`);
  return {
    fileName: sanitizeFileName(baseFileName, '.ics'),
    mimeType: 'text/calendar',
    byteLength: encoded.byteLength,
    buffer: toIndependentBuffer(encoded),
  };
}

/* ============================================================================
 * 4. Student #2: Rubric Checklist from Teacher's PDF + Submission Receipt Export
 * ============================================================================ */

export interface RubricChecklistItem {
  readonly id: string;
  readonly criterion: string;
  readonly weightLabel: string | null;
  readonly checked: boolean;
}

export function extractRubricChecklistFromText(
  rawRubricText: string,
): readonly RubricChecklistItem[] {
  const cleaned = cleanArabicExtractedText(rawRubricText, {
    autoFixOrder: true,
    preserveLineBreaks: true,
  });
  const items: RubricChecklistItem[] = [];
  const rawLines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 6);

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (line === undefined) continue;
    if (/^(?:rubric|criteria|معايير|جدول التقييم)$/i.test(line)) continue;
    const weightMatch = /(\d+\s*(?:%|pts|points|marks|درجة|درجات|نقطة|نقاط))/i.exec(line);
    items.push({
      id: `rub-${String(items.length + 1)}`,
      criterion: line.replace(/^[-*•\d.)]+\s*/, '').slice(0, 140),
      weightLabel: weightMatch?.[1] ?? null,
      checked: false,
    });
    if (items.length >= 30) break;
  }
  return items;
}

export function exportTickedRubricChecklistReceipt(
  items: readonly RubricChecklistItem[],
  submissionTitle: string,
  submissionSha256?: string,
): OutputArtifact {
  const done = items.filter((it) => it.checked).length;
  const lines = [
    `# Pre-Submission Rubric Checklist — ${submissionTitle || 'Assignment'}`,
    `- Date: ${getLocalIsoDate()}`,
    `- Completed: **${String(done)} / ${String(items.length)}**`,
    ...(submissionSha256 !== undefined && submissionSha256.length > 0
      ? [`- Submission SHA-256: \`${submissionSha256}\``]
      : []),
    '',
    ...items.map(
      (it) =>
        `- [${it.checked ? 'x' : ' '}] ${it.criterion}${it.weightLabel !== null ? ` (${it.weightLabel})` : ''}`,
    ),
  ];
  const encoded = new TextEncoder().encode(`\uFEFF${lines.join('\n')}\n`);
  return {
    fileName: sanitizeFileName(`${submissionTitle || 'rubric'}-checklist-receipt`, '.md'),
    mimeType: 'text/markdown',
    byteLength: encoded.byteLength,
    buffer: toIndependentBuffer(encoded),
  };
}
