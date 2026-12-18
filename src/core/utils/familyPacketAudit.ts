import type { DocumentId } from '../types';
import { normalizeLocalizedDigits } from './csvUtils';

export interface FamilyMemberPacketSpec {
  readonly memberId: string;
  readonly memberName: string;
  readonly nationalOrCivilId: string;
  readonly docIds: readonly DocumentId[];
}

export interface FamilyPacketDuplicateMatch {
  readonly kind: 'duplicate-civil-id' | 'shared-doc-id' | 'identical-file-hash';
  readonly valueLabel: string;
  readonly memberNames: readonly string[];
  readonly detailEn: string;
  readonly detailAr: string;
}

export interface FamilyPacketAuditResult {
  readonly hasDuplicates: boolean;
  readonly duplicates: readonly FamilyPacketDuplicateMatch[];
}

function normalizeIdToken(raw: string): string {
  return normalizeLocalizedDigits(raw).replace(/[\s-]+/g, '').trim().toUpperCase();
}

async function hashBufferHex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined') {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const bytes = new Uint8Array(buffer);
  let h = 2166136261;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    h ^= bytes[i] ?? 0;
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')}-${String(bytes.byteLength)}`;
}

export async function auditFamilyPacketsForDuplicates(
  packets: readonly FamilyMemberPacketSpec[],
  sourceBuffers?: Readonly<Record<DocumentId, ArrayBuffer>>,
): Promise<FamilyPacketAuditResult> {
  const duplicates: FamilyPacketDuplicateMatch[] = [];

  const idToMembers = new Map<string, string[]>();
  for (const pkt of packets) {
    const normId = normalizeIdToken(pkt.nationalOrCivilId);
    if (normId.length < 3) continue;
    const list = idToMembers.get(normId) ?? [];
    list.push(pkt.memberName.trim() || pkt.memberId);
    idToMembers.set(normId, list);
  }
  for (const [normId, members] of idToMembers.entries()) {
    if (members.length > 1) {
      duplicates.push({
        kind: 'duplicate-civil-id',
        valueLabel: normId,
        memberNames: members,
        detailEn: `ID "${normId}" appears in multiple family packets (${members.join(', ')}). Review manually before submitting.`,
        detailAr: `رقم الهوية «${normId}» مكرر في أكثر من حزمة عائلية (${members.join('، ')}). يرجى المراجعة اليدوية قبل الإرسال.`,
      });
    }
  }

  const docToMembers = new Map<DocumentId, string[]>();
  for (const pkt of packets) {
    const uniqueDocs = new Set(pkt.docIds);
    for (const docId of uniqueDocs) {
      const list = docToMembers.get(docId) ?? [];
      list.push(pkt.memberName.trim() || pkt.memberId);
      docToMembers.set(docId, list);
    }
  }
  for (const [docId, members] of docToMembers.entries()) {
    if (members.length > 1) {
      duplicates.push({
        kind: 'shared-doc-id',
        valueLabel: docId,
        memberNames: members,
        detailEn: `The same uploaded file (${docId}) is assigned to ${members.join(' & ')}. Confirm this is intentional.`,
        detailAr: `نفس الملف المرفوع (${docId}) مُسند إلى (${members.join(' و ')}) — تحقق يدوياً من عدم خلط الهويات.`,
      });
    }
  }

  if (sourceBuffers !== undefined) {
    const hashToMembers = new Map<string, Set<string>>();
    const docHashCache = new Map<DocumentId, string>();
    for (const pkt of packets) {
      const memberLabel = pkt.memberName.trim() || pkt.memberId;
      for (const docId of new Set(pkt.docIds)) {
        const buf = sourceBuffers[docId];
        if (buf === undefined) continue;
        let hex = docHashCache.get(docId);
        if (hex === undefined) {
          hex = await hashBufferHex(buf);
          docHashCache.set(docId, hex);
        }
        const set = hashToMembers.get(hex) ?? new Set<string>();
        set.add(memberLabel);
        hashToMembers.set(hex, set);
      }
    }
    for (const [hex, memberSet] of hashToMembers.entries()) {
      if (memberSet.size > 1) {
        const members = Array.from(memberSet);
        const alreadyShared = duplicates.some(
          (d) => d.kind === 'shared-doc-id' && d.memberNames.join('|') === members.join('|'),
        );
        if (!alreadyShared) {
          duplicates.push({
            kind: 'identical-file-hash',
            valueLabel: hex.slice(0, 12),
            memberNames: members,
            detailEn: `Two separately uploaded PDFs with identical content (${hex.slice(0, 12)}…) appear in packets for ${members.join(' & ')}.`,
            detailAr: `ملفان متطابقان تماماً في المحتوى (${hex.slice(0, 12)}…) ظهرا داخل حزمتي (${members.join(' و ')}).`,
          });
        }
      }
    }
  }

  return { hasDuplicates: duplicates.length > 0, duplicates };
}
