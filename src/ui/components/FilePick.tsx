import { useRef, useState, type ChangeEvent } from 'react';
import { useI18n } from '@i18n/I18nProvider';

export interface FilePickProps {
  /** File types to offer; every type when left out. */
  readonly accept?: string;
  readonly multiple?: boolean;
  readonly onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  /** The chosen file, when the app keeps its name. Without it the picker remembers the last choice. */
  readonly fileName?: string | null;
  readonly disabled?: boolean;
  readonly 'aria-label'?: string;
}

/**
 * The browser's own file button is in the browser's language ("Choose File / No file chosen" in
 * the middle of an Arabic page). This one follows the app's language.
 */
export function FilePick({ accept, multiple = false, onChange, fileName, disabled = false, 'aria-label': ariaLabel }: FilePickProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const shown = fileName === undefined ? picked : fileName;
  const label = multiple ? (isAr ? 'اختر ملفات' : 'Choose files') : isAr ? 'اختر ملفاً' : 'Choose file';

  return (
    <span className="file-pick">
      <input
        ref={inputRef}
        type="file"
        {...(accept !== undefined ? { accept } : {})}
        multiple={multiple}
        disabled={disabled}
        aria-label={ariaLabel ?? label}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          const first = files[0];
          if (first !== undefined) setPicked(files.length > 1 ? (isAr ? `${String(files.length)} ملفات` : `${String(files.length)} files`) : first.name);
          onChange(e);
        }}
      />
      {/* The surrounding label would open the picker too; one of the two is enough. */}
      <button type="button" className="btn btn--sm" tabIndex={-1} aria-hidden="true" disabled={disabled} onClick={(e) => { e.preventDefault(); inputRef.current?.click(); }}>
        {label}
      </button>
      <span className={shown === null ? 'file-pick-name' : 'file-pick-name file-pick-name--picked'}>
        {shown === null ? (isAr ? 'لم تختر شيئاً' : 'Nothing chosen') : <>✓ <bdi>{shown}</bdi></>}
      </span>
    </span>
  );
}
