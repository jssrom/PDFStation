/** Class lists in any order of columns, and photos that carry their own turn. */
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { parseClassRosterText } from '@core/engines/teacher/teacherEngine';
import type { ImageInputItem, PageOrientation } from '@core/types';
import { parseGradeReportRows } from '@core/utils/gradeCsvParser';

const grades = (csv: string): readonly (readonly [string, string, number | null])[] => parseGradeReportRows(csv, 20).rows.map((r) => [r.name, r.studentId, r.parsedScore] as const);

describe('class lists', () => {
  it('finds the names wherever the first row says they are', () => {
    expect(grades('ID,Name,Score\n1001,Ali Said,18\n1002,Sara,15')).toEqual([['Ali Said', '1001', 18], ['Sara', '1002', 15]]);
    expect(grades('رقم الطالب,اسم الطالب,الدرجة\n٠١٢,علي,١٨')).toEqual([['علي', '٠١٢', 18]]);
    expect(grades('Name,ID,Score\nAli,012,18')).toEqual([['Ali', '012', 18]]);
    expect(grades('Ali,012,18')).toEqual([['Ali', '012', 18]]);
    expect(parseClassRosterText('ID,Name\n101,Ahmed\n102,Fatima')).toEqual([{ name: 'Ahmed', id: '101' }, { name: 'Fatima', id: '102' }]);
    expect(parseClassRosterText('اسم الطالب,الرقم الجامعي\nسالم,7')).toEqual([{ name: 'سالم', id: '7' }]);
    expect(parseClassRosterText('Name\nAhmed\nFatima').map((s) => s.name)).toEqual(['Ahmed', 'Fatima']);
  });

  it('reads cells pasted from a spreadsheet when names have a comma', () => {
    expect(grades('Smith, John\t18\nDoe, Jane\t12')).toEqual([['Smith, John', '', 18], ['Doe, Jane', '', 12]]);
  });
});

/** A small grey JPEG, 16 by 8, with or without the note that it has to be turned by 90 degrees. */
const plainJpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/wAALCAAIABABAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AD//Z', 'base64');
const turnNote = Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
const turnedJpeg = Buffer.concat([plainJpeg.subarray(0, 2), turnNote, plainJpeg.subarray(2)]);

async function seenSize(photo: Buffer, orientation: PageOrientation): Promise<string> {
  const image: ImageInputItem = { id: 'a', fileName: 'a.jpg', mimeType: 'image/jpeg', buffer: new Uint8Array(photo).buffer };
  const [file] = await executeStructuralOperation({ tool: 'images-to-pdf', images: [image], paperSize: 'A4', orientation, marginMm: 0, outputFileName: 'o.pdf' }, {}, () => undefined);
  const page = (await PDFDocument.load(file?.buffer ?? new ArrayBuffer(0))).getPage(0);
  const lies = (page.getWidth() > page.getHeight()) !== (page.getRotation().angle % 180 !== 0);
  return lies ? 'landscape' : 'portrait';
}

describe('photos from a phone', () => {
  it('stand or lie as the person chose, also when the photo says it has to be turned', async () => {
    for (const photo of [plainJpeg, turnedJpeg]) for (const way of ['portrait', 'landscape'] as const) expect(await seenSize(photo, way)).toBe(way);
    expect(await seenSize(plainJpeg, 'auto')).toBe('landscape');
    expect(await seenSize(turnedJpeg, 'auto')).toBe('portrait');
  });
});
