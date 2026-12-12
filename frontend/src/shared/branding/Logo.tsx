/** AnyCSV symbol, cropped to its artwork. Colour comes from the surrounding text. */
export default function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size * 160 / 216} viewBox="20 48 216 160" fill="currentColor" aria-hidden="true">
      <use href="/branding/logos/anycsv.svg#mark" />
    </svg>
  );
}
