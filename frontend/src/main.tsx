import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { FileCheck2 } from "lucide-react";
import Landing from "./Landing.js";
import { AuthProvider, Protected, useAuth } from "./auth/AuthContext.js";
import { canLeaveWorkspace, usePath } from "./router.js";
import { initSentry } from "./lib/sentry.js";
import { applyMotionTokens } from "./components/arc/motion-tokens.js";
import "@fontsource/instrument-sans/latin-400.css";
import "@fontsource/instrument-sans/latin-500.css";
import "@fontsource/instrument-sans/latin-700.css";
import "@fontsource/instrument-serif/latin-400.css";
import "./components/arc/foundation.css";
import "./styles/app.css";
import "./ui.css";
import "./styles/app-pages.css";
const Checker = lazy(() => import("./Checker.js"));
const AccountPage = lazy(() => import("./pages/AccountPage.js"));
const AuthPages = lazy(() => import("./pages/AuthPages.js").then((pages) => ({ default: pages.AuthPages })));
const titles: Record<string, string> = {
  "/check": "Check your CSV", "/account": "Account", "/login": "Sign in",
  "/signup": "Create an account", "/verify-email": "Verify your email",
  "/forgot-password": "Reset your password", "/reset-password": "Choose a new password",
};

function MissingPage() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <main id="main-content" className="app-page page-container py-16">
      <h1 ref={heading} tabIndex={-1} className="text-3xl">Page not found</h1>
      <p className="mt-3 text-app-secondary">Check the address or return to CSV Preflight.</p>
      <a className="inline-flex min-h-11 items-center text-app-primary-strong" href="/">Return home</a>
    </main>
  );
}

function SignedInChecker() {
  const { user } = useAuth();
  return <Checker emailVerified={!!user?.emailVerified} />;
}

function AccountNav({ path }: { path: string }) {
  const { status, user, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  if (status === "loading") return null;
  if (!user) return <a className="nav-link" aria-current={path === "/login" ? "page" : undefined} href="/login">Sign in</a>;
  return (
    <>
      <a className="nav-link" href="/account" aria-current={path === "/account" ? "page" : undefined}>Account</a>
      <button type="button" className="nav-link" aria-disabled={signingOut} aria-busy={signingOut} onClick={() => {
        if (signingOut || !canLeaveWorkspace()) return;
        setSigningOut(true);
        void signOut().finally(() => setSigningOut(false));
      }}>{signingOut ? "Signing out…" : "Sign out"}</button>
    </>
  );
}

function App() {
  const path = usePath();
  const checker = path === "/check";
  const home = path === "/";
  const previousPath = useRef(path);
  useEffect(() => {
    document.title = home ? "CSV Preflight" : `${Object.hasOwn(titles, path) ? titles[path] : "Page not found"} · CSV Preflight`;
    if (home && previousPath.current !== path) document.getElementById("landing-title")?.focus({ preventScroll: true });
    previousPath.current = path;
  }, [home, path]);
  return (
    <>
      <div className="page-content min-h-screen bg-app-bg text-app-text">
      <a className="skip-link" href="#main-content" onClick={(event) => {
        const main = document.getElementById("main-content");
        if (!main) return;
        event.preventDefault();
        main.tabIndex = -1;
        main.focus();
        main.scrollIntoView();
      }}>
        Skip to content
      </a>
      <header className="site-header page-container">
        <a className="brand" href="/" aria-label="CSV Preflight" aria-current={home ? "page" : undefined}>
          <FileCheck2 size={24} strokeWidth={1.5} aria-hidden="true" />
          <span>CSV Preflight</span>
        </a>
        <nav className="site-nav" aria-label="Main navigation">
          <a className="nav-link nav-workflow" href="/#how-it-works">How it works</a>
          <a
            className={checker ? "nav-link current" : "nav-link"}
            href="/check"
            aria-current={checker ? "page" : undefined}
          >
            Open checker
          </a>
          <AccountNav path={path} />
        </nav>
      </header>
      <Suspense fallback={<main id="main-content" className="page-container py-12"><p role="status">Loading {titles[path]?.toLowerCase() ?? "page"}…</p></main>}>
        {home ? <Landing /> : checker ? <Protected><SignedInChecker /></Protected>
          : path === "/account" ? <Protected><AccountPage /></Protected>
          : Object.hasOwn(titles, path) ? <AuthPages path={path} /> : <MissingPage />}
      </Suspense>
      </div>
      {home && <footer className="site-footer page-container flex items-center justify-between gap-6 border-t border-app-border py-8 text-[length:var(--text-xs)] text-app-secondary max-[520px]:flex-col max-[520px]:items-start max-[520px]:gap-4">
        <span>
          CSV Preflight
          <span className="footer-note">Check first. Import with care.</span>
        </span>
        <div className="flex items-center gap-6 max-[800px]:gap-4 max-[520px]:w-full max-[520px]:flex-wrap max-[520px]:justify-between max-[520px]:gap-3">
          <a className="flex min-h-11 items-center" href="/check">Checker</a>
          <a className="flex min-h-11 items-center" href="/#how-it-works">How it works</a>
          <span className="max-[520px]:w-full max-[520px]:text-app-muted">Any headered CSV</span>
        </div>
      </footer>}
    </>
  );
}
void initSentry();
applyMotionTokens(document.documentElement);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>,
);
