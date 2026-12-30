import type { EditOutcome, EditProblem } from '../types.paragraph';

/** The words of Edit Text about what could not be done, in both languages. */

const PROBLEMS: Readonly<Record<EditProblem, readonly [string, string]>> = {
  'too-long': ['لا مكان لكل هذا النص هنا، حتى بخط أصغر. اختصره قليلاً.', 'There is no room for this much text here, not even in smaller letters. Make it a little shorter.'],
  underlined: ['تحت كلمات هنا خط مرسوم لا ينقسم على سطرين. اجعل النص أقصر قليلاً.', 'A line is drawn under some words here and cannot be split over two lines. Make the text a little shorter.'],
  'not-certain': ['لم تكن النتيجة مضمونة، فبقيت الصفحة كما هي. جرّب المربع الذي ترسمه.', 'The result was not certain, so the page stays as it was. Try the box you draw.'],
  closed: ['نص هذه الفقرة محفوظ بطريقة لا تسمح بتعديله بأمان. جرّب المربع الذي ترسمه.', 'The text of this paragraph is stored in a way that cannot be changed safely. Try the box you draw.'],
  repeated: ['هذا الجزء مكرر في الملف، فلا يمكن تعديله في مكان واحد.', 'The file uses this part several times, so it cannot be changed in one place.'],
  unreadable: ['لا يقول الملف ما هي حروف هذه الفقرة. أصلح النص العربي أولاً أو جرّب المربع.', 'The file does not say which letters these are. Repair the text first, or try the box.'],
};
export const problemText = (problem: EditProblem, isAr: boolean): string => PROBLEMS[problem][isAr ? 0 : 1];

/** What a person should know about a change that was made, or null when there is nothing to say. */
export function outcomeNotes(outcome: EditOutcome, isAr: boolean): readonly string[] {
  if (outcome.problem !== null) return [problemText(outcome.problem, isAr)];
  const words = [...new Set(outcome.otherFont)];
  const shown = `${words.slice(0, 5).join(isAr ? '، ' : ', ')}${words.length > 5 ? '…' : ''}`;
  return [
    ...(words.length > 0 ? [isAr ? `حرف من هذه الكلمات غير موجود في خط الملف، فكُتبت بأقرب خط: ${shown}` : `A letter of these words is not in the font of the file, so they are in the nearest font: ${shown}`] : []),
    ...(outcome.scale < 1 ? [isAr ? `صار الخط أصغر قليلاً (${String(Math.round(outcome.scale * 100))}٪) ليتّسع المكان.` : `The letters are a little smaller (${String(Math.round(outcome.scale * 100))}%) so that they fit.`] : []),
  ];
}
