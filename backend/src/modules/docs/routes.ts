/**
 * API reference HTTP routes.
 *
 * Takes: Feature services/settings and incoming HTTP requests.
 * Returns: An Express router with its validation, guards and responses.
 * Expected: Serve public API documentation only when mounted by the development app.
 */
// Development only: /openapi.json and a Scalar reference at /docs (loaded from its CDN, so it gets its own CSP).
import express from "express";
import { loadOpenApi } from "./openapi.js";

export function docsRoutes() {
  const router = express.Router();
  router.get("/openapi.json", async (_req, res) => res.json(await loadOpenApi()));
  router.get("/docs", (_req, res) => {
    res.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src https://cdn.jsdelivr.net 'unsafe-inline'; style-src 'self' https://cdn.jsdelivr.net https://fonts.googleapis.com 'unsafe-inline'; font-src https://fonts.gstatic.com https://cdn.jsdelivr.net data:; img-src 'self' data: https:; connect-src 'self'",
    );
    res.type("html")
      .send(`<!doctype html><html><head><title>AnyCSV API</title><meta charset="utf-8"></head><body>
<script id="api-reference" data-url="/openapi.json"></script>
<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script></body></html>`);
  });
  return router;
}
