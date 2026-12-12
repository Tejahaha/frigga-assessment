import BrandFibers from "../../shared/branding/BrandFibers.js";
import HeroActions from "./components/HeroActions.js";
import LaunchVideoCover from "./components/LaunchVideoCover.js";
import LandingContinuation from "./components/LandingContinuation.js";
import { stories } from "../stories/stories.js";
import "./styles/landing.css";

export default function Landing() {
  return (
    <main id="main-content" className="landing">
      <section className="hero-viewport" aria-labelledby="landing-title">
        <div className="hero-fibers" aria-hidden="true">
          <BrandFibers intro scale={0.75} />
        </div>
        <div className="hero">
          <div className="hero-copy">
            <h1 id="landing-title" tabIndex={-1}>
              <span>Check your</span> CSV
            </h1>
            <p>Find broken rows, invalid values and duplicates</p>
            <HeroActions />
          </div>
        </div>
      </section>
      <div className="page-container">
        <LaunchVideoCover />
      </div>
      <section className="stories page-container" aria-labelledby="stories-title">
        <h2 id="stories-title">Try it with a sample</h2>
        <p>
          Sign in with a free account. Each sample opens in the checker with step-by-step instructions.
        </p>
        <ul>
          {stories.map((story) => (
            <li key={story.id}>
              <a href={`/check?story=${story.id}`}>
                <strong>{story.title}</strong>
                <span>{story.problem}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
      <LandingContinuation />
    </main>
  );
}
