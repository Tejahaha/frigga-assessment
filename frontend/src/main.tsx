import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Moon, Sun, FileCheck2 } from "lucide-react";
import { Button } from "./components/arc/button/button.js";
import Checker from "./Checker.js";
import Landing from "./Landing.js";
import "@fontsource/instrument-sans/latin-400.css";
import "@fontsource/instrument-sans/latin-500.css";
import "@fontsource/instrument-serif/latin-400.css";
import "./components/arc/foundation.css";
import "./ui.css";
// Two pages, no router: "/check" shows the checker, every other path the landing page.
// The server returns index.html for any non-API path, so both URLs load this file.
function App() {
  const [dark, setDark] = useState(false);
  const checker = window.location.pathname === "/check";
  function theme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
  }
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="site-header page-container">
        <a className="brand" href="/" aria-label="CSV Preflight">
          <FileCheck2 size={24} strokeWidth={1.5} aria-hidden="true" />
          <span>CSV Preflight</span>
        </a>
        <nav aria-label="Main navigation">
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
          <Button
            variant="ghost"
            onClick={theme}
            aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
          >
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </Button>
        </nav>
      </header>
      {checker ? <Checker /> : <Landing dark={dark} />}
      <footer className="site-footer page-container">
        <span>
          CSV Preflight
          <span className="footer-note">Check first. Import with care.</span>
        </span>
        <div>
          <a href="/check">Checker</a>
          <a href="/#how-it-works">How it works</a>
          <span>Fixed CSV template</span>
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
