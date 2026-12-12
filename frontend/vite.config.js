import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Match the local browser origin configured by the backend, before a form can submit.
function localBrowserOrigin() {
  const install = (server) => {
    server.middlewares.use((req, res, next) => {
      if (req.method !== "GET" || !req.headers.accept?.includes("text/html")) return next();
      const host = req.headers.host;
      if (!host || !/^localhost(?::\d+)?$/i.test(host)) return next();
      res.writeHead(302, { Location: `http://${host.replace(/^localhost/i, "127.0.0.1")}${req.url}`, "Cache-Control": "no-store" });
      res.end();
    });
  };
  return { name: "local-browser-origin", configureServer: install, configurePreviewServer: install };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const proxy = {
    "/api": {
      target: env.VITE_API_PROXY_TARGET || "http://127.0.0.1:3000",
      changeOrigin: false,
    },
  };
  return {
    plugins: [localBrowserOrigin(), react(), tailwindcss()],
    server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy },
    preview: { host: "127.0.0.1", port: 5173, strictPort: true, proxy },
    build: { outDir: "dist", emptyOutDir: true },
  };
});
