/** Decorative product artwork is served from public/branding/logos/product-marks.svg. */
export type Brand = "sheets" | "excel" | "gmail" | "airtable" | "notion" | "google";
export default function BrandIcon({ brand, size = 18 }: { brand: Brand; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="shrink-0"><use href={`/branding/logos/product-marks.svg#${brand}`} /></svg>;
}
