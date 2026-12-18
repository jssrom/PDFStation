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
    <section className="card welcome-role-card" aria-label={isAr ? 'تخصيص تجربتك' : 'Personalize your workspace'}>
      <div className="unified-frame-title-row">
        <div>
          <strong style={{ fontSize: '1.05rem' }}>
            {isAr ? 'ما نوع استخدامك الغالب لملفات PDF؟' : 'What do you mostly do with PDFs?'}
          </strong>
          <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
            {isAr
              ? 'سنرتّب لك الأدوات المناسبة مباشرة ويمكنك تغيير الفلتر في أي وقت.'
              : 'We’ll highlight the right tools for you — you can switch anytime.'}
          </p>
        </div>
        <button type="button" className="btn btn--sm" onClick={onSkip}>
          {isAr ? 'تخطي' : 'Skip'}
        </button>
      </div>
      <div className="actions-row" style={{ marginBlockStart: '0.65rem' }}>
        <button type="button" className="btn btn--primary" onClick={() => { onChooseRole('everyday'); }}>
          {isAr ? 'مهام يومية (دمج، ضغط، توقيع)' : 'Everyday tasks (merge, shrink, sign)'}
        </button>
        <button type="button" className="btn" onClick={() => { onChooseRole('student'); }}>
          {isAr ? 'الدراسة والجامعة (رسائل، مراجع، ملاحظات)' : 'Studying (theses, citations, notes)'}
        </button>
        <button type="button" className="btn" onClick={() => { onChooseRole('teacher'); }}>
          {isAr ? 'التدريس (اختبارات، تصحيح، كشوف)' : 'Teaching (exams, grading, rosters)'}
        </button>
      </div>
    </section>
  );
}
