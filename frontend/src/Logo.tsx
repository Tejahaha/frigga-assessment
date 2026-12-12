/** AnyCSV symbol, cropped to its artwork. Colour comes from the surrounding text. */
export default function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size * 160 / 216} viewBox="20 48 216 160" fill="currentColor" aria-hidden="true">
      <path d="M112.4 48 20 208h44l18.5-32h91l18.5 32h44l-33.5-58h-105l21.9-38h17.2l8.1 14h44l-45.1-78z" />
    </svg>
  );
}
