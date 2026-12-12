// The landing hero's GhostFibers with its exact settings. Sign-in and signup use the same component,
// so the background carries over from the landing page unchanged.
import { lazy, Suspense, useEffect, useState } from "react";

const GhostFibers = lazy(() => import("./GhostFibers.js"));

export default function BrandFibers({ intro = false }: { intro?: boolean }) {
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 640px), (pointer: coarse)").matches);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 640px), (pointer: coarse)");
    const update = () => setCompact(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return (
    <div className="brand-fibers">
      <Suspense fallback={null}>
        <GhostFibers
          glowColor="#7897ff"
          secondaryColor="#58bfb5"
          lineColor="#c9dcff"
          gradient="across"
          layers={3}
          threads={48}
          density={0.7}
          twist={1.6}
          waves={1.2}
          volume={0.7}
          spread={1.25}
          fiberStyle="dots"
          depthOfField={0.85}
          thickness={1}
          foldGlow={1.3}
          hoverEffect="none"
          pulseOnClick={false}
          particles={0.18}
          sparkle={0.15}
          glow={0.35}
          grain={0.025}
          speed={0.35}
          dpr={1}
          intro={intro}
          mouseInteraction={!compact}
        />
      </Suspense>
    </div>
  );
}
