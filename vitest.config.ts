import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["backend/tests/unit/**/*.test.ts"], environment: "node" } },
      {
        test: {
          name: "integration",
          include: ["backend/tests/integration/**/*.test.ts"],
          environment: "node",
          globalSetup: ["backend/tests/setup/mongo.ts"],
          testTimeout: 60_000,
          hookTimeout: 180_000,
          fileParallelism: false,
        },
      },
      {
        plugins: [react()],
        test: { name: "frontend", include: ["frontend/src/**/*.test.tsx"], environment: "jsdom", setupFiles: ["frontend/src/test/setup.ts"] },
      },
    ],
  },
});
