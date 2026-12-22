interface KeepTextSettingProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly isAr: boolean;
}

/** Shared by the two redaction tools: delete only the covered parts, or turn the pages into pictures. */
export function KeepTextSetting({ checked, onChange, isAr }: KeepTextSettingProps) {
  return (
    <div className="keep-text-setting">
      <label className="checkbox-label">
        <input type="checkbox" checked={checked} onChange={(e) => { onChange(e.target.checked); }} />
        <span>{isAr ? 'أبقِ بقية النص قابلاً للبحث والنسخ' : 'Keep the rest of the text searchable'}</span>
      </label>
      <small className="field-hint">
        {checked
          ? (isAr ? 'يُحذف ما تحت المربعات فقط. الصفحات الممسوحة ضوئياً تتحول إلى صور.' : 'Only what is under the boxes is deleted. Scanned pages become pictures.')
          : (isAr ? 'تتحول كل صفحة فيها طمس إلى صورة، فلا يمكن البحث في نصها.' : 'Every page with a box becomes a picture, so its text can’t be searched.')}
      </small>
    </div>
  );
}
