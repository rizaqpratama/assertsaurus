import { defineConfig } from "assertsaurus/config";

// Anything Playwright accepts can go here, and it wins over assertsaurus.yaml.
export default defineConfig({
  testDir: "tests",
  webServer: { command: "node server.js", url: "http://127.0.0.1:4173" },
});
