# landing

The home page, walkthrough video, guided sample links and product explanation.

Files: Landing.tsx, components/, styles/, rateLimit.policy.ts.

The hero fills the first screen and renders `BrandFibers` with the opening reveal, dimmed behind the heading and faded out at the bottom.
The walkthrough video overlaps the hero's lower edge; everything below uses the plain page background.
`components/HeroActions.tsx` holds the checker link and demo download. It is not rendered until its new position is chosen.
The video and its poster are in `public/landing/`. Playback starts only when the visitor presses play.

The workflow section includes the real website recording at `public/landing/videos/demo.mp4`.
Its native player loads on demand and supports playback, seeking, volume and fullscreen.
