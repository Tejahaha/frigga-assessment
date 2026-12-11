// Small simplified product marks, so each button shows where the data goes.
// Drawn inline (no image requests, no icon package). Decorative: the button text names the product.
export type Brand = "sheets" | "excel" | "gmail" | "airtable" | "notion" | "google";

export default function BrandIcon({ brand, size = 18 }: { brand: Brand; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="shrink-0">
      {marks[brand]}
    </svg>
  );
}

const marks: Record<Brand, React.ReactNode> = {
  // Green sheet with a folded corner and a white grid.
  sheets: (
    <>
      <path d="M5 1h10l5 5v15a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2z" fill="#0F9D58" />
      <path d="M15 1v5h5z" fill="#87CEAC" />
      <path d="M7 10h10v8H7zm1.5 1.5v1.5h3v-1.5zm4.5 0v1.5h3v-1.5zm-4.5 3v1.5h3v-1.5zm4.5 0v1.5h3v-1.5z" fill="#fff" fillRule="evenodd" />
    </>
  ),
  // Dark green tile with a white X.
  excel: (
    <>
      <rect x="2" y="2" width="20" height="20" rx="3" fill="#107C41" />
      <path d="M7.5 7h2.6l1.9 3.3L13.9 7h2.6l-3.2 5 3.2 5h-2.6L12 13.7 10.1 17H7.5l3.2-5z" fill="#fff" />
    </>
  ),
  // Envelope "M" in Google's four colours.
  gmail: (
    <>
      <path d="M2 7.5V19a1.5 1.5 0 0 0 1.5 1.5H6V10z" fill="#4285F4" />
      <path d="M18 10v10.5h2.5A1.5 1.5 0 0 0 22 19V7.5z" fill="#34A853" />
      <path d="M18 5.5V10l4-2.5V6.2c0-1.5-1.7-2.3-2.9-1.4z" fill="#FBBC04" />
      <path d="M6 10V5.5l6 4.5 6-4.5V10l-6 4.5z" fill="#EA4335" />
      <path d="M2 6.2v1.3L6 10V5.5l-1.1-.7C3.7 3.9 2 4.7 2 6.2z" fill="#C5221F" />
    </>
  ),
  // Three coloured panels, like Airtable's mark.
  airtable: (
    <>
      <path d="M11 3.2 3 6.5l8 3.3 8-3.3z" fill="#FCB400" />
      <path d="M12.5 11.6v8.3l8-3.2V8.4z" fill="#18BFFF" />
      <path d="M11 11.7 3 8.4v8.3l8 3.2z" fill="#F82B60" />
    </>
  ),
  // Four-colour G.
  google: (
    <>
      <path d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" fill="#4285F4" />
      <path d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z" fill="#34A853" />
      <path d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1A10 10 0 0 0 2 12c0 1.6.4 3.2 1.1 4.6z" fill="#FBBC04" />
      <path d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6z" fill="#EA4335" />
    </>
  ),
  // White page with a black N.
  notion: (
    <>
      <rect x="3" y="2" width="18" height="20" rx="3" fill="#fff" stroke="#111" strokeWidth="1.6" />
      <path d="M8 17V7h1.8l4.4 6.6V7H16v10h-1.8l-4.4-6.6V17z" fill="#111" />
    </>
  ),
};
