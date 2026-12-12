# UI sources and craft references

Arc free Button, SegmentedControl, SortableDataTable, shared motion tokens and foundation CSS were installed through the official shadcn registry:
- https://uiarc.dev/r/button.json
- https://uiarc.dev/r/segmented-control.json
- https://uiarc.dev/r/sortable-data-table.json
- https://uiarc.dev/r/arc-foundation.json

Original source comments retained. Relative import extensions adapted to this repo's NodeNext configuration; no Pro source reconstructed. UIArc MCP documented props/states, design, composition, motion, accessibility, responsive and checklist skills informed integration.

The initial design used self-hosted Geist/Inter. The user-directed Unslop revision now loads Instrument Sans Latin400/500 and Instrument Serif Latin400 from their @fontsource packages5.3.1. No runtime remote-font requests. Preserve package license files when redistributing font assets. Lucide icons come from lucide-react.

Craft workflow informed by **Unslop by Damir Sokolovsky**, licensed CC BY4.0 (https://heydamir.design/unslop). Its guidance is adapted to the user's discovery-led brief, not copied as a product claim.

React Bits BlurText, AnimatedContent, BounceCards and Grainient were inspected through public demos and shadcn MCP source examples. None was installed into product code. Public-library captures in discovery evidence are research evidence, not original product artwork.

React Bits **ScrambledText** was then integrated at the user's request from their full supplied TypeScript source. Credit: Tom Miller / creativeocean, https://codepen.io/creativeocean/pen/NPWLwJM. Local adaptations preserve heading semantics and typography, add explicit glyph positioning and complete live reduced-motion handling. GSAP3.15.1 is installed in the web workspace; preserve its included license.

The repository includes the mount, stroke draw, and wipe variant of React Bits **StrokeText** from the TypeScript source supplied by the user. The adaptation inherits the landing typography and moves the supplied electric-blue palette through the SVG wipe.

The landing hero, sign-in and signup use [React Bits **GhostFibers**](https://github.com/DavidHDev/react-bits/tree/main/src/ts-tailwind/Backgrounds/GhostFibers). Preserve upstream attribution and license when distributing. Local changes include scoped CSS, theme integration, live reduced-motion preferences, partial-initialization cleanup and WebGL context recovery.
