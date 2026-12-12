import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";

const bundledVideo = `${import.meta.env.BASE_URL}${encodeURIComponent("AnyCSV landing video v6.mp4")}`;
const source = (import.meta.env.VITE_DEMO_VIDEO_URL as string | undefined)?.trim() || bundledVideo;

export default function LaunchVideoCover() {
  const video = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState(1920 / 1080);

  // The play button disappears on start; the video can only take focus once its controls are on.
  useEffect(() => { if (started) video.current?.focus(); }, [started]);

  return (
    <div className="launch-video-cover">
      <div className="launch-video-frame">
        <video
          ref={video}
          aria-label="AnyCSV product walkthrough"
          aria-describedby={failed ? "walkthrough-error" : undefined}
          controls={started}
          playsInline
          preload="none"
          poster="/logo_mockups/thumbnail_1280x720.png"
          src={source}
          style={{ aspectRatio: ratio }}
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            if (video.videoWidth && video.videoHeight) setRatio(video.videoWidth / video.videoHeight);
            setFailed(false);
          }}
          onPlay={() => setStarted(true)}
          onError={() => setFailed(true)}
        />
        {!started && !failed && (
          <button type="button" className="launch-video-play" aria-label="Play video" onClick={() => {
            void video.current?.play().catch(() => {}); // load failures surface through onError
          }}>
            <span><Play fill="currentColor" strokeWidth={0} aria-hidden="true" /></span>
          </button>
        )}
      </div>
      {failed && (
        <p id="walkthrough-error" className="launch-video-error" role="alert">
          The walkthrough could not load. Please try again later.
        </p>
      )}
    </div>
  );
}
