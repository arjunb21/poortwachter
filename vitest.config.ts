import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // The Waakhond detector exposes its TypeScript sources under the "source" condition,
    // so tests (and the server itself, via `node --conditions=source`) need no build step.
    conditions: ["source"],
  },
  ssr: {
    resolve: { conditions: ["source"], externalConditions: ["source"] },
  },
  test: {
    include: ["test/**/*.test.ts", "eval/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
  },
});
