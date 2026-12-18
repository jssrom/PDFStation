import { useId } from 'react';

export interface BrandLogoProps {
  readonly size?: number;
}

export function BrandLogo({ size = 34 }: BrandLogoProps) {
  const uid = useId();
  const bgId = `ps-bg-${uid}`;
  const dockId = `ps-dock-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#13223a" />
          <stop offset="100%" stopColor="#0a1221" />
        </linearGradient>
        <linearGradient id={dockId} x1="12" y1="53" x2="52" y2="53" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#69decf" />
          <stop offset="100%" stopColor="#2dd4bf" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="62" height="62" rx="15" fill={`url(#${bgId})`} stroke="#2b4166" strokeWidth="2" />
      <path
        d="M19 11h19l11 11v22a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4V15a4 4 0 0 1 4-4Z"
        fill="#f8fafc"
      />
      <path d="M38 11v11h11L38 11Z" fill="#69decf" />
      <rect x="21" y="26.5" width="21" height="3.5" rx="1.75" fill="#121d30" />
      <rect x="21" y="33.2" width="21" height="3.5" rx="1.75" fill="#243652" />
      <rect x="21" y="39.9" width="13" height="3.5" rx="1.75" fill="#00695f" />
      <rect x="12" y="51" width="40" height="4.4" rx="2.2" fill={`url(#${dockId})`} />
      <rect x="28" y="52.2" width="8" height="2" rx="1" fill="#09201e" />
    </svg>
  );
}
