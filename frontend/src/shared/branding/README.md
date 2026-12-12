# Shared branding

Logo.tsx renders the AnyCSV mark from public/branding/logos/anycsv.svg. BrandIcon.tsx selects a product symbol in public/branding/logos/product-marks.svg. Their outer SVG dimensions and classes stay in React; the artwork lives in public.

BrandFibers and GhostFibers supply the reused landing/auth background. The still fallback lives in public/branding/backgrounds/.
