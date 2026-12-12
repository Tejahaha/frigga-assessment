import { useState } from "react";
const bundledVideo = `${import.meta.env.BASE_URL}landing/videos/walkthrough.mp4`;
const source = (import.meta.env.VITE_DEMO_VIDEO_URL as string | undefined)?.trim() || bundledVideo;
export default function LaunchVideoCover() {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="launch-video-cover">
      <video aria-label="AnyCSV product walkthrough" aria-describedby={failed ? "walkthrough-error" : undefined}
        controls playsInline preload="none" poster="/landing/posters/thumbnail_1280x720.png" src={source}
        onLoadedMetadata={() => setFailed(false)} onError={() => setFailed(true)} />
      {failed && <p id="walkthrough-error" className="launch-video-error" role="alert">The walkthrough could not load. Please try again later.</p>}
    </figure>
  );
}
