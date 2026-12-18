import { isUniversityLabModeActive } from './preferencesStore';
import type { DocumentId } from '../types';
import type { PacketChecklistSlot } from '../types.everyday';

const PACKET_TEMPLATES_KEY = 'pdfstation.packet.templates.v1';

export interface SavedPacketTemplateSlot {
  readonly id: string;
  readonly label: string;
  readonly required: boolean;
}

export interface SavedPacketTemplate {
  readonly id: string;
  readonly name: string;
  readonly savedAtIso: string;
  readonly slots: readonly SavedPacketTemplateSlot[];
}

export interface PacketRenewalDiffItem {
  readonly slotId: string;
  readonly slotLabel: string;
  readonly status: 'replaced' | 'added' | 'removed' | 'unchanged' | 'still-empty';
  readonly previousFileName?: string;
  readonly newFileName?: string;
  readonly pageDelta?: number;
  readonly byteDelta?: number;
}

export interface PacketRenewalDiffSummary {
  readonly changedCount: number;
  readonly items: readonly PacketRenewalDiffItem[];
}

/**
 * Suggestion 03: Strips assigned document IDs so transaction templates save only clean empty order.
 */
export function buildEmptyPacketTemplate(
  name: string,
  slots: readonly PacketChecklistSlot[],
): SavedPacketTemplate {
  return {
    id: `ptpl-${String(Date.now())}`,
    name: name.trim() || 'Packet Template',
    savedAtIso: new Date().toISOString().slice(0, 10),
    slots: slots.map((s) => ({
      id: s.id,
      label: s.label,
      required: s.required,
    })),
  };
}

export function loadSavedPacketTemplates(): readonly SavedPacketTemplate[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PACKET_TEMPLATES_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedPacketTemplate => {
        if (typeof item !== 'object' || item === null) return false;
        const obj = item as Record<string, unknown>;
        return typeof obj['id'] === 'string' && typeof obj['name'] === 'string' && Array.isArray(obj['slots']);
      })
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function savePacketTemplate(
  existing: readonly SavedPacketTemplate[],
  template: SavedPacketTemplate,
): readonly SavedPacketTemplate[] {
  const next = [template, ...existing.filter((t) => t.name !== template.name)].slice(0, 20);
  if (typeof window !== 'undefined' && !isUniversityLabModeActive()) {
    try {
      window.localStorage.setItem(PACKET_TEMPLATES_KEY, JSON.stringify(next));
    } catch {
      // Ignore restricted storage
    }
  }
  return next;
}

export function deletePacketTemplate(
  existing: readonly SavedPacketTemplate[],
  templateId: string,
): readonly SavedPacketTemplate[] {
  const next = existing.filter((t) => t.id !== templateId);
  if (typeof window !== 'undefined' && !isUniversityLabModeActive()) {
    try {
      window.localStorage.setItem(PACKET_TEMPLATES_KEY, JSON.stringify(next));
    } catch {
      // Ignore restricted storage
    }
  }
  return next;
}

export function instantiateTemplateAsEmptySlots(
  template: SavedPacketTemplate,
): readonly PacketChecklistSlot[] {
  return template.slots.map((s) => ({
    id: s.id,
    label: s.label,
    required: s.required,
    assignedDocId: null,
  }));
}

export interface PacketDocMeta {
  readonly fileName: string;
  readonly pageCount: number;
  readonly fileSizeBytes: number;
}

/**
 * Suggestion 03: Compares a renewed packet against a previous baseline slot snapshot
 * to show exactly which document was swapped, added, or removed and by how many pages/bytes.
 */
export function computePacketRenewalDiff(
  previousSlots: readonly PacketChecklistSlot[],
  currentSlots: readonly PacketChecklistSlot[],
  docMetaById: Readonly<Record<DocumentId, PacketDocMeta>>,
): PacketRenewalDiffSummary {
  const prevById = new Map(previousSlots.map((s) => [s.id, s]));
  const items: PacketRenewalDiffItem[] = [];

  for (const cur of currentSlots) {
    const prev = prevById.get(cur.id);
    const prevDocId = prev?.assignedDocId ?? null;
    const curDocId = cur.assignedDocId;
    const prevDoc = prevDocId !== null ? docMetaById[prevDocId] : undefined;
    const curDoc = curDocId !== null ? docMetaById[curDocId] : undefined;

    if (prevDocId === null && curDocId === null) {
      items.push({ slotId: cur.id, slotLabel: cur.label, status: 'still-empty' });
    } else if (prevDocId === null && curDocId !== null) {
      items.push({
        slotId: cur.id,
        slotLabel: cur.label,
        status: 'added',
        ...(curDoc !== undefined ? { newFileName: curDoc.fileName, pageDelta: curDoc.pageCount, byteDelta: curDoc.fileSizeBytes } : {}),
      });
    } else if (prevDocId !== null && curDocId === null) {
      items.push({
        slotId: cur.id,
        slotLabel: cur.label,
        status: 'removed',
        ...(prevDoc !== undefined ? { previousFileName: prevDoc.fileName, pageDelta: -prevDoc.pageCount, byteDelta: -prevDoc.fileSizeBytes } : {}),
      });
    } else if (prevDocId === curDocId) {
      items.push({
        slotId: cur.id,
        slotLabel: cur.label,
        status: 'unchanged',
        ...(curDoc !== undefined ? { previousFileName: curDoc.fileName, newFileName: curDoc.fileName, pageDelta: 0, byteDelta: 0 } : {}),
      });
    } else {
      items.push({
        slotId: cur.id,
        slotLabel: cur.label,
        status: 'replaced',
        ...(prevDoc !== undefined ? { previousFileName: prevDoc.fileName } : {}),
        ...(curDoc !== undefined ? { newFileName: curDoc.fileName } : {}),
        ...(prevDoc !== undefined && curDoc !== undefined
          ? {
              pageDelta: curDoc.pageCount - prevDoc.pageCount,
              byteDelta: curDoc.fileSizeBytes - prevDoc.fileSizeBytes,
            }
          : {}),
      });
    }
  }

  const changedCount = items.filter((i) => i.status === 'replaced' || i.status === 'added' || i.status === 'removed').length;
  return { changedCount, items };
}
