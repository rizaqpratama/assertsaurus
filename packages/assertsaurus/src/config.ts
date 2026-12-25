import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { loadConfig, parseConfig, type AssertsaurusConfig } from "@assertsaurus/core";
import { defineConfig as playwrightConfig, type PlaywrightTestConfig, type ReporterDescription } from "@playwright/test";
import type { AssertsaurusOptions } from "./index.js";

const DEFAULT_CONFIG_FILE = "assertsaurus.yaml";
const SCREENSHOT = { off: "off", on: "on", on_failure: "only-on-failure" } as const;
const TRACE = { off: "off", on: "on", on_failure: "retain-on-failure" } as const;

export type Config = PlaywrightTestConfig<AssertsaurusOptions>;

export interface DefineConfigOptions {
  /** Defaults to `assertsaurus.yaml` in the working directory, which may be absent. */
  configFile?: string;
}

function readConfig(configFile: string | undefined): AssertsaurusConfig {
  const path = resolve(configFile ?? DEFAULT_CONFIG_FILE);
  return configFile === undefined && !existsSync(path) ? parseConfig("") : loadConfig(path);
}

function reporters({ allure, html, junit }: AssertsaurusConfig["reporting"]): ReporterDescription[] {
  const list: ReporterDescription[] = [["list"]];
  if (allure.enabled) {
    // Playwright looks reporters up from the user's project, where ours may not be visible.
    const reporter = createRequire(import.meta.url).resolve("allure-playwright");
    list.push([reporter, { resultsDir: allure.resultsDir }]);
  }
  // Playwright's default would open a browser after a failed run and keep the terminal busy.
  if (html.enabled) list.push(["html", { outputFolder: html.outputDir, open: "never" }]);
  if (junit.enabled) list.push(["junit", { outputFile: junit.outputFile }]);
  return list;
}

/** Playwright configuration built from assertsaurus.yaml. Any native setting in `overrides` wins. */
export function defineConfig(overrides: Config = {}, options: DefineConfigOptions = {}): Config {
  const { web, api, execution, reporting } = readConfig(options.configFile);
  const browsers = [web.browser].flat();
  // Playwright would combine our projects with the user's, and a project's browser beats `use.browserName`.
  const native = overrides.projects !== undefined || overrides.use?.browserName !== undefined;
  const base: Config = {
    forbidOnly: Boolean(process.env.CI),
    timeout: execution.testTimeoutMs,
    fullyParallel: execution.fullyParallel,
    retries: execution.retries,
    ...(execution.workers === "auto" ? {} : { workers: execution.workers }),
    reporter: reporters(reporting),
    ...(browsers.length > 1 && !native
      ? { projects: browsers.map((browserName) => ({ name: browserName, use: { browserName } })) }
      : {}),
    use: {
      ...(web.baseUrl === undefined ? {} : { baseURL: web.baseUrl }),
      browserName: browsers[0]!,
      headless: web.headless,
      actionTimeout: web.timeoutMs,
      navigationTimeout: web.timeoutMs,
      screenshot: SCREENSHOT[reporting.artifacts.screenshot],
      trace: TRACE[reporting.artifacts.trace],
      apiClients: api.clients,
      resourcePools: execution.resources.pools,
      resourceWaitTimeoutMs: execution.resources.waitTimeoutMs,
    },
  };
  return playwrightConfig<AssertsaurusOptions>(base, overrides);
}
