import { useEffect } from 'react';
import { resolveWorkspacePowerShortcut, type PowerShortcutAction } from '@core/utils/uxPolishBatch3Utils';

export interface UsePowerShortcutsOptions {
  readonly hasSelectedPages: boolean;
  readonly onAction: (action: Exclude<PowerShortcutAction, null>) => void;
}

/**
 * Suggestion #37 & #66: Extracted keyboard shortcut hook for workspace power actions.
 */
export function usePowerShortcuts({ hasSelectedPages, onAction }: UsePowerShortcutsOptions): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const t = e.target;
      const isTyping =
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement ||
        (t instanceof HTMLElement && t.isContentEditable);
      const action = resolveWorkspacePowerShortcut({
        key: e.key,
        ctrlOrMeta: e.ctrlKey || e.metaKey,
        isTypingInField: isTyping,
        hasSelectedPages,
      });
      if (action === null) return;
      e.preventDefault();
      onAction(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); };
  }, [hasSelectedPages, onAction]);
}
