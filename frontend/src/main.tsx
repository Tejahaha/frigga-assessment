import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Landing from "./Landing.js";
import Logo from "./Logo.js";
import { LandingFooter } from "./components/LandingContinuation.js";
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
      <p className="mt-3 text-app-secondary">Check the address or return to the home page.</p>
      <a className="inline-flex min-h-11 items-center text-app-primary-strong" href="/">Return home</a>
    </main>
  );
}

function SignedInChecker() {
  const { user } = useAuth();
  return <Checker emailVerified={!!user?.emailVerified} userId={user?.id} userEmail={user?.email} />;
}

function AccountNav({ path }: { path: string }) {
  const { status, user, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  // Signed out there is nothing to show: opening the checker asks for sign-in.
  if (status === "loading" || !user) return null;
  return (
    <nav className="site-nav" aria-label="Account navigation">
      <a className="nav-link" href="/account" aria-current={path === "/account" ? "page" : undefined}>Account</a>
      <button type="button" className="nav-link" aria-disabled={signingOut} aria-busy={signingOut} onClick={() => {
        if (signingOut || !canLeaveWorkspace()) return;
        setSigningOut(true);
        void signOut().finally(() => setSigningOut(false));
      }}>{signingOut ? "Signing out…" : "Sign out"}</button>
    </nav>
  );
}

function App() {
  const path = usePath();
  const checker = path === "/check";
  const home = path === "/";
  const previousPath = useRef(path);
  useEffect(() => {
    document.title = home ? "AnyCSV · Check your CSV" : `${Object.hasOwn(titles, path) ? titles[path] : "Page not found"} · AnyCSV`;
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
        <a className="brand" href="/" aria-label="AnyCSV" aria-current={home ? "page" : undefined}>
          <Logo size={26} />
          <span>AnyCSV</span>
        </a>
        <AccountNav path={path} />
      </header>
      <Suspense fallback={<main id="main-content" className="page-container py-12"><p role="status">Loading {titles[path]?.toLowerCase() ?? "page"}…</p></main>}>
        {home ? <Landing /> : checker ? <Protected><SignedInChecker /></Protected>
          : path === "/account" ? <Protected><AccountPage /></Protected>
          : Object.hasOwn(titles, path) ? <AuthPages path={path} /> : <MissingPage />}
      </Suspense>
      </div>
      {home && <LandingFooter />}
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
