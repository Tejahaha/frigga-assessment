import React from "react";
import { createRoot } from "react-dom/client";
import { FileCheck2 } from "lucide-react";
import Checker from "./Checker.js";
import Landing from "./Landing.js";
import "@fontsource/instrument-sans/latin-400.css";
import "@fontsource/instrument-sans/latin-500.css";
import "@fontsource/instrument-serif/latin-400.css";
import "./components/arc/foundation.css";
import "./styles/app.css";
import "./ui.css";
// Dark theme only: index.html pins data-theme="dark".
// Two pages, no router: "/check" shows the checker, every other path the landing page.
// The server returns index.html for any non-API path, so both URLs load this file.
function App() {
  const checker = window.location.pathname === "/check";
  return (
    <>
      <div className="page-content relative z-[1] mb-[var(--footer-reveal-height)] min-h-screen bg-app-bg text-app-text">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="site-header page-container flex min-h-[100px] items-center justify-between gap-6 max-[800px]:min-h-20 max-[520px]:gap-2">
        <a className="brand" href="/" aria-label="CSV Preflight">
          <FileCheck2 size={24} strokeWidth={1.5} aria-hidden="true" />
          <span>CSV Preflight</span>
        </a>
        <nav className="flex items-center gap-8 max-[800px]:gap-4 max-[520px]:gap-2 max-[360px]:gap-0" aria-label="Main navigation">
          <a
            className={checker ? "nav-link" : "nav-link current"}
            href="/#how-it-works"
          >
            How it works
          </a>
          <a
            className={checker ? "nav-link current" : "nav-link"}
            href="/check"
            aria-current={checker ? "page" : undefined}
          >
            Open checker
          </a>
        </nav>
      </header>
      {checker ? <Checker /> : <Landing />}
      </div>
      <footer className="site-footer fixed inset-x-0 bottom-0 z-0 mx-auto flex min-h-[var(--footer-reveal-height)] w-full max-w-none items-center justify-between gap-6 border-t border-app-border px-10 py-8 text-[length:var(--text-xs)] text-app-secondary max-[800px]:gap-4 max-[800px]:px-6 max-[520px]:flex-col max-[520px]:items-start max-[520px]:gap-4 max-[520px]:px-5 max-[520px]:py-7 max-[360px]:px-4">
        <span>
          CSV Preflight
          <span className="footer-note">Check first. Import with care.</span>
        </span>
        <div className="flex items-center gap-6 max-[800px]:gap-4 max-[520px]:w-full max-[520px]:flex-wrap max-[520px]:justify-between max-[520px]:gap-3">
          <a className="flex min-h-11 items-center" href="/check">Checker</a>
          <a className="flex min-h-11 items-center" href="/#how-it-works">How it works</a>
          <span className="max-[520px]:w-full max-[520px]:text-app-muted">Fixed CSV template</span>
        </div>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
