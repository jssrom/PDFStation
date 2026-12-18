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
      <rect width="64" height="64" rx="16" fill="#121d30" stroke="#243652" strokeWidth="2" />
      <path
        d="M20 12h17l11 11v27a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4Z"
        fill="#f8fafc"
      />
      <path d="M37 12v11h11" fill="#69decf" />
      <rect x="16" y="31" width="5" height="6" rx="1.5" fill="#090f1d" />
      <rect x="24" y="29" width="18" height="3.5" rx="1.75" fill="#121d30" />
      <rect x="24" y="37" width="18" height="3.5" rx="1.75" fill="#121d30" />
      <rect x="24" y="45" width="11" height="3.5" rx="1.75" fill="#00695f" />
    </svg>
  );
}
