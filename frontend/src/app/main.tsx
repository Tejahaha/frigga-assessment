import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.js";
import { AuthProvider } from "../features/auth/AuthContext.js";
import { initSentry } from "../shared/observability/sentry.js";
import { applyMotionTokens } from "../shared/ui/arc/motion-tokens.js";
import "@fontsource/instrument-sans/latin-400.css";
import "@fontsource/instrument-sans/latin-500.css";
import "@fontsource/instrument-sans/latin-700.css";
import "@fontsource/instrument-serif/latin-400.css";
import "../shared/ui/arc/foundation.css";
import "./styles/app.css";
import "./styles/ui.css";
import "./styles/app-pages.css";

void initSentry();
applyMotionTokens(document.documentElement);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode><AuthProvider><App /></AuthProvider></React.StrictMode>,
);
