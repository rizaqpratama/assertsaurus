import { defineConfig } from "vitest/config";

// *.spec.ts files under test/project belong to Playwright and are run by e2e.test.ts.
export default defineConfig({
  test: { include: ["test/*.test.ts"], testTimeout: 60_000 },
});
