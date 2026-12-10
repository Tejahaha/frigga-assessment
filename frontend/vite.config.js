import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  root: path.resolve("frontend"),
  plugins: [react(),tailwindcss(),],
  server: { host: "127.0.0.1", proxy: { "/api": "http://127.0.0.1:3000" } },
  build: { outDir: "dist", emptyOutDir: true },
});
