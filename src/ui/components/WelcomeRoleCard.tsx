import type { OnboardedRole } from '@core/utils/preferencesStore';
import { useI18n } from '@i18n/I18nProvider';

export interface WelcomeRoleCardProps {
  readonly onChooseRole: (role: Exclude<OnboardedRole, ''>) => void;
  readonly onSkip: () => void;
}

export function WelcomeRoleCard({ onChooseRole, onSkip }: WelcomeRoleCardProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  return (
    <section className="welcome-role-inline" aria-label={isAr ? 'تخصيص الأدوات حسب الاستخدام' : 'Personalize tools by use'}>
      <span style={{ fontWeight: 600 }}>
        {isAr ? 'تخصيص الأدوات حسب الاستخدام:' : 'Tailor tools by role:'}
      </span>
      <div className="actions-row" style={{ marginBlockStart: 0, gap: '0.35rem' }}>
        <button type="button" className="btn btn--sm" onClick={() => { onChooseRole('everyday'); }}>
          {isAr ? 'مهام يومية' : 'Everyday'}
        </button>
        <button type="button" className="btn btn--sm" onClick={() => { onChooseRole('student'); }}>
          {isAr ? 'الدراسة' : 'Student'}
        </button>
        <button type="button" className="btn btn--sm" onClick={() => { onChooseRole('teacher'); }}>
          {isAr ? 'التدريس' : 'Teacher'}
        </button>
        <button type="button" className="icon-btn" aria-label={isAr ? 'إخفاء' : 'Dismiss'} onClick={onSkip}>×</button>
      </div>
    </section>
  );
}
