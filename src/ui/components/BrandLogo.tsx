export interface BrandLogoProps {
  readonly size?: number;
}
export function BrandLogo({ size = 34 }: BrandLogoProps) {
  return <img alt="" aria-hidden="true" width={size} height={size} src={import.meta.env.BASE_URL + 'favicon.svg'} />;
}
