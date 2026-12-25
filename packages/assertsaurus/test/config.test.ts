import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { defineConfig } from "../src/config.js";

const configFile = fileURLToPath(new URL("./config.yaml", import.meta.url));

test("settings from the file become native Playwright settings", () => {
  expect(defineConfig({}, { configFile })).toMatchObject({
    timeout: 20_000,
    workers: 3,
    fullyParallel: true,
    retries: 2,
    reporter: [["list"], ["junit", { outputFile: "out/junit.xml" }]],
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
