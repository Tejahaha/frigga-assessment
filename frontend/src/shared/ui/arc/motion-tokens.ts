export const motionTokens = {
  /** Interface motion stays under 300ms; exits are quicker than entries. `considered` is for the rare larger reveal. */
  duration: { instant: 0.08, fast: 0.12, exit: 0.12, feedback: 0.16, standard: 0.2, overlay: 0.22, considered: 0.36 },
  ease: {
    enter: [0.16, 1, 0.3, 1],
    exit: [0.4, 0, 1, 1],
    standard: [0.22, 1, 0.36, 1],
    /** For elements that move while already on screen. */
    inOut: [0.65, 0, 0.35, 1],
  },
  spring: {
    responsive: { type: "spring", stiffness: 520, damping: 44 },
    gentle: { type: "spring", stiffness: 340, damping: 37, mass: 1 },
    /** Presses, toggles, thumbs, and small indicators. Settles fast and never overshoots, so nothing jitters. */
    snappy: { type: "spring", visualDuration: 0.2, bounce: 0 },
    /** Panels, height changes, and layout shifts. Critically damped, never overshoots. */
    smooth: { type: "spring", visualDuration: 0.3, bounce: 0 },
    /** Shape morphs, shared layout highlights, and width changes that follow new content. No bounce: sizes and positions settle without overshoot. */
    morph: { type: "spring", visualDuration: 0.3, bounce: 0 },
  },
  /** Stagger steps in seconds. Keep total stagger under roughly 0.4s. */
  stagger: { char: 0.016, word: 0.04, line: 0.08, item: 0.035 },
  /** Blur radii in px for text and content crossfades. Keep blur small and brief. */
  blur: { subtle: 2, soft: 4, text: 8 },
} as const;

export function applyMotionTokens(root: HTMLElement) {
  for (const [name, seconds] of Object.entries(motionTokens.duration))
    root.style.setProperty(`--duration-${name}`, `${seconds * 1000}ms`);
  for (const [name, curve] of Object.entries(motionTokens.ease))
    root.style.setProperty(`--ease-${name}`, `cubic-bezier(${curve.join(", ")})`);
}
