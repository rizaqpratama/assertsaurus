import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { ConfigError, loadConfig, parseConfig } from "../src/index.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

function errorFrom(yaml: string, env: Record<string, string> = {}): ConfigError {
  try {
    parseConfig(yaml, env);
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return err as ConfigError;
  }
  throw new Error("expected parseConfig to throw");
}

describe("defaults", () => {
  test("an empty file gives the documented defaults", () => {
    expect(parseConfig("", {})).toEqual({
      web: { browser: "chromium", headless: true, timeoutMs: 30_000 },
      api: { clients: {} },
      execution: { workers: "auto", fullyParallel: false, retries: 0, testTimeoutMs: 60_000, resources: { waitTimeoutMs: 300_000, pools: {} } },
      reporting: {
        allure: { enabled: true, resultsDir: "allure-results" },
        html: { enabled: true, outputDir: "playwright-report" },
        junit: { enabled: true, outputFile: "test-results/junit.xml" },
        artifacts: { screenshot: "on_failure", trace: "on_failure" },
      },
    });
  });

  test("a partial section keeps its other defaults", () => {
    const config = parseConfig("web:\n  headless: false\n", {});
    expect(config.web).toEqual({ browser: "chromium", headless: false, timeoutMs: 30_000 });
  });
});

describe("environment references", () => {
  test("are replaced, including inside longer strings", () => {
    const config = parseConfig(
      [
        "api:",
        "  clients:",
        "    orders:",
        '      baseUrl: "${env.ORDERS_URL}/v1"',
        "      headers:",
        '        Authorization: "Bearer ${env.TOKEN}"',
      ].join("\n"),
      { ORDERS_URL: "https://orders.test", TOKEN: "abc" },
    );
    expect(config.api.clients.orders).toEqual({
      baseUrl: "https://orders.test/v1",
      headers: { Authorization: "Bearer abc" },
    });
  });

  test("report every unset variable with its place in the file", () => {
    const { message } = errorFrom(
      [
        "web:",
        '  baseUrl: "${env.WEB_URL}"',
        "api:",
        "  clients:",
        "    orders:",
        '      baseUrl: "${env.ORDERS_URL}"',
      ].join("\n"),
    );
    expect(message).toContain("web.baseUrl: environment variable WEB_URL is not set");
    expect(message).toContain("api.clients.orders.baseUrl: environment variable ORDERS_URL is not set");
  });

  test("anything other than env.NAME is rejected, not evaluated", () => {
    expect(errorFrom('web:\n  baseUrl: "${process.version}"\n').message).toContain(
      'web.baseUrl: unsupported reference "${process.version}"',
    );
  });

  test("a doubled dollar sign keeps the text as written", () => {
    const config = parseConfig(
      [
        "api:",
        "  clients:",
        "    a:",
        '      baseUrl: "https://a.test"',
        "      headers:",
        '        X-Template: "$${env.NOPE}"',
      ].join("\n"),
      {},
    );
    expect(config.api.clients.a?.headers["X-Template"]).toBe("${env.NOPE}");
  });

  test("resolved values never appear in validation errors", () => {
    const { message } = errorFrom('web:\n  baseUrl: "${env.API_TOKEN}"\n', { API_TOKEN: "hunter2" });
    expect(message).toContain("web.baseUrl");
    expect(message).not.toContain("hunter2");
  });
});

describe("invalid configuration", () => {
  test("names an unknown field and where it is", () => {
    expect(errorFrom("web:\n  headles: true\n").message).toMatch(/web: .*headles/);
  });

  test("reports all problems at once", () => {
    const { message } = errorFrom("web:\n  timeoutMs: soon\nexecution:\n  retries: -1\n");
    expect(message).toContain("web.timeoutMs");
    expect(message).toContain("execution.retries");
  });

  test("rejects a base URL that is not http or https", () => {
    expect(errorFrom('web:\n  baseUrl: "ftp://files.test"\n').message).toContain("web.baseUrl");
  });

  test("explains broken YAML", () => {
    expect(errorFrom("web: [\n").message).toContain("not valid YAML");
  });
});

describe("loadConfig", () => {
  test("reads a file", () => {
    expect(loadConfig(fixture("valid.yaml"), {}).execution.workers).toBe(2);
  });

  test("names the file when its contents are wrong", () => {
    expect(() => loadConfig(fixture("invalid.yaml"), {})).toThrow(fixture("invalid.yaml"));
  });

  test("a missing file is a ConfigError that says so", () => {
    expect(() => loadConfig(fixture("missing.yaml"), {})).toThrow(ConfigError);
    expect(() => loadConfig(fixture("missing.yaml"), {})).toThrow(/missing\.yaml.*not found/);
  });
});

test("web.browser takes one browser or a list", () => {
  expect(parseConfig("web: { browser: [firefox, webkit] }", {}).web.browser).toEqual(["firefox", "webkit"]);
  expect(() => parseConfig("web: { browser: chrome }", {})).toThrow(
    "web.browser: expected chromium, firefox or webkit, or a list of them",
  );
  expect(() => parseConfig("web: { browser: [] }", {})).toThrow("web.browser");
  expect(() => parseConfig("web: { browser: [webkit, webkit] }", {})).toThrow("web.browser: lists a browser twice");
});

test("pool items need an id of their own and keep their other fields", () => {
  const pools = (yaml: string) =>
    parseConfig(`execution: { resources: { pools: { merchant: ${yaml} } } }`, { TOKEN: "t" }).execution.resources.pools;
  expect(pools('[{ id: 1, token: "${env.TOKEN}" }, { id: b }]')).toEqual({ merchant: [{ id: 1, token: "t" }, { id: "b" }] });
  expect(() => pools("[{ token: x }]")).toThrow("execution.resources.pools.merchant.0.id: expected a name or whole number");
  expect(() => pools('[{ id: 1 }, { id: "1" }]')).toThrow("execution.resources.pools.merchant: lists an id twice");
  expect(() => pools("[]")).toThrow("execution.resources.pools.merchant");
});
