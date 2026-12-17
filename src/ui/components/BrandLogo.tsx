export interface BrandLogoProps {
  readonly size?: number;
}

export function BrandLogo({ size = 34 }: BrandLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect width="64" height="64" rx="16" fill="#0369a1" />
      <path
        d="M19 14h18l10 10v26a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4Z"
        fill="#f8fafc"
      />
      <path d="M37 14v10h10" fill="#bae6fd" />
      <rect x="22" y="30" width="20" height="3.5" rx="1.75" fill="#0369a1" />
      <rect x="22" y="38" width="20" height="3.5" rx="1.75" fill="#0369a1" />
      <rect x="22" y="46" width="12" height="3.5" rx="1.75" fill="#10b981" />
    </svg>
  );
}
