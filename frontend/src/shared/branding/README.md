# Shared branding

Logo.tsx renders the AnyCSV mark from public/branding/logos/anycsv.svg. BrandIcon.tsx selects a product symbol in public/branding/logos/product-marks.svg. Their outer SVG dimensions and classes stay in React; the artwork lives in public.

BrandFibers configures the GhostFibers WebGL2 animation for the home page, sign-in and signup. The home page draws it at 75% scale and plays the opening reveal. With reduced motion enabled, the renderer draws a single frame. Without WebGL2, the page keeps its plain background.
