import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test, vi } from "vitest";
import { defineConfig } from "../src/config.js";

const configFile = fileURLToPath(new URL("./config.yaml", import.meta.url));

afterEach(() => vi.unstubAllEnvs());

test("settings from the file become native Playwright settings", () => {
  expect(defineConfig({}, { configFile })).toMatchObject({
    timeout: 20_000,
    workers: 3,
    fullyParallel: true,
    retries: 2,
    reporter: [["list"], ["html", { outputFolder: "out/html", open: "never" }], ["junit", { outputFile: "out/junit.xml" }]],
    use: {
      baseURL: "https://shop.test",
      browserName: "firefox",
      headless: false,
      actionTimeout: 5000,
      navigationTimeout: 5000,
      screenshot: "off",
      trace: "on",
      apiClients: { orders: { baseUrl: "https://orders.test", headers: {} } },
    },
  });
});

test("without a config file the defaults apply", () => {
  const config = defineConfig();
  expect(config.workers).toBeUndefined();
  expect(config.use).toMatchObject({
    browserName: "chromium",
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  });
});

test("a list of browsers becomes one Playwright project each", () => {
  vi.stubEnv("ASSERTSAURUS_WEB_BROWSER", "chromium, webkit");
  expect(defineConfig({}, { configFile }).projects).toEqual([
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ]);
  // Native choices replace the list instead of being combined with it.
  expect(defineConfig({ projects: [{ name: "mine" }] }, { configFile }).projects).toEqual([{ name: "mine" }]);
  expect(defineConfig({ use: { browserName: "firefox" } }, { configFile }).projects).toBeUndefined();
});

test("a forgotten test.only fails the run on CI only", () => {
  vi.stubEnv("CI", "");
  expect(defineConfig().forbidOnly).toBe(false);
  vi.stubEnv("CI", "true");
  expect(defineConfig().forbidOnly).toBe(true);
});

test("the Allure reporter is found even when the project does not install it directly", () => {
  const allure = (defineConfig().reporter as [string, object][]).find(([id]) => id.includes("allure-playwright"));
  expect(isAbsolute(allure![0])).toBe(true);
  expect(allure![1]).toEqual({ resultsDir: "allure-results" });
});

test("native Playwright settings win, and leave the others alone", () => {
  const config = defineConfig({ retries: 0, reporter: "dot", use: { headless: true } }, { configFile });
  expect(config).toMatchObject({ retries: 0, reporter: "dot", workers: 3 });
  expect(config.use).toMatchObject({ headless: true, baseURL: "https://shop.test" });
});

test("a config file that was asked for by name must exist", () => {
  expect(() => defineConfig({}, { configFile: "nope.yaml" })).toThrow(/nope\.yaml.*not found/);
});
