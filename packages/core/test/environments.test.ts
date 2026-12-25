import { describe, expect, test } from "vitest";
import { ConfigError, parseConfig } from "../src/index.js";

const yaml = `
web:
  baseUrl: http://localhost:3000
  headless: false
api:
  clients:
    orders:
      baseUrl: "\${env.LOCAL_ORDERS_URL}"
      headers: { X-Team: qa, X-Stage: local }
environments:
  staging:
    web:
      baseUrl: https://staging.test
    api:
      clients:
        orders:
          baseUrl: https://orders.staging.test
          headers: { X-Stage: staging }
  production:
    web:
      baseUrl: "\${env.PRODUCTION_URL}"
`;
const local = { LOCAL_ORDERS_URL: "http://localhost:4000" };

function errorFrom(source: string, env: Record<string, string>): string {
  try {
    parseConfig(source, env);
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return (err as Error).message;
  }
  throw new Error("expected parseConfig to throw");
}

describe("environment profiles", () => {
  test("no profile applies unless one is selected", () => {
    const config = parseConfig(yaml, local);
    expect(config.web.baseUrl).toBe("http://localhost:3000");
    expect(config).not.toHaveProperty("environments");
  });

  test("the selected profile changes only the fields it sets", () => {
    const config = parseConfig(yaml, { ASSERTSAURUS_ENV: "staging" });
    expect(config.web).toMatchObject({ baseUrl: "https://staging.test", headless: false });
    expect(config.api.clients.orders).toEqual({
      baseUrl: "https://orders.staging.test",
      headers: { "X-Team": "qa", "X-Stage": "staging" },
    });
  });

  test("variables used only by other profiles, or by replaced values, need not be set", () => {
    // PRODUCTION_URL belongs to another profile; LOCAL_ORDERS_URL is replaced by staging.
    expect(() => parseConfig(yaml, { ASSERTSAURUS_ENV: "staging" })).not.toThrow();
  });

  test("variables used by the selected profile must be set", () => {
    expect(errorFrom(yaml, { ...local, ASSERTSAURUS_ENV: "production" })).toContain("PRODUCTION_URL is not set");
  });

  test("an unknown profile lists the ones that exist", () => {
    expect(errorFrom(yaml, { ...local, ASSERTSAURUS_ENV: "stagin" })).toContain(
      'ASSERTSAURUS_ENV: no environment named "stagin". Configured environments: staging, production',
    );
    expect(errorFrom("", { ASSERTSAURUS_ENV: "staging" })).toContain("Configured environments: none");
  });

  test("a typo in a profile is caught even when that profile is not selected", () => {
    expect(errorFrom("environments:\n  staging:\n    web:\n      headles: true\n", {})).toMatch(
      /environments\.staging\.web: .*headles/,
    );
  });

  test("a profile must be a mapping", () => {
    expect(errorFrom("environments:\n  staging: https://staging.test\n", {})).toContain("environments.staging:");
    expect(errorFrom("environments: staging\n", {})).toContain("environments:");
  });
});

describe("environment variable overrides", () => {
  test("beat both the file and the profile, and are converted to the right type", () => {
    const config = parseConfig(yaml, {
      ASSERTSAURUS_ENV: "staging",
      ASSERTSAURUS_WEB_BASE_URL: "https://preview.test",
      ASSERTSAURUS_WEB_HEADLESS: "true",
      ASSERTSAURUS_EXECUTION_RETRIES: "2",
      ASSERTSAURUS_EXECUTION_WORKERS: "4",
      ASSERTSAURUS_REPORTING_ARTIFACTS_TRACE: "off",
    });
    expect(config.web).toMatchObject({ baseUrl: "https://preview.test", headless: true });
    expect(config.execution).toMatchObject({ retries: 2, workers: 4 });
    expect(config.reporting.artifacts.trace).toBe("off");
  });

  test("workers can also be set back to auto", () => {
    const config = parseConfig("execution:\n  workers: 2\n", { ASSERTSAURUS_EXECUTION_WORKERS: "auto" });
    expect(config.execution.workers).toBe("auto");
  });

  test("reach a configured API client, whatever the style of its name", () => {
    const source = "api:\n  clients:\n    order-items:\n      baseUrl: https://a.test\n";
    const config = parseConfig(source, {
      ASSERTSAURUS_API_CLIENTS_ORDER_ITEMS_BASE_URL: "https://b.test",
      ASSERTSAURUS_API_CLIENTS_ORDER_ITEMS_TIMEOUT_MS: "500",
    });
    expect(config.api.clients["order-items"]).toMatchObject({ baseUrl: "https://b.test", timeoutMs: 500 });
  });

  test("are refused when two client names share a variable", () => {
    const source =
      "api:\n  clients:\n    order-items:\n      baseUrl: https://a.test\n    orderItems:\n      baseUrl: https://b.test\n";
    expect(errorFrom(source, { ASSERTSAURUS_API_CLIENTS_ORDER_ITEMS_BASE_URL: "https://c.test" })).toMatch(
      /ASSERTSAURUS_API_CLIENTS_ORDER_ITEMS_BASE_URL: matches both .*order-items.*orderItems/,
    );
  });

  test("are taken literally, never expanded", () => {
    const source = "reporting:\n  allure:\n    resultsDir: a\n";
    const config = parseConfig(source, { ASSERTSAURUS_REPORTING_ALLURE_RESULTS_DIR: "x/${env.HOME}", HOME: "h" });
    expect(config.reporting.allure.resultsDir).toBe("x/${env.HOME}");
  });

  test("a misspelled variable is an error", () => {
    expect(errorFrom("", { ASSERTSAURUS_WEB_BASEURL: "https://a.test" })).toContain(
      "ASSERTSAURUS_WEB_BASEURL: does not match any setting",
    );
  });

  test("a bad value names the variable but does not print it", () => {
    const message = errorFrom("", { ASSERTSAURUS_WEB_HEADLESS: "hunter2" });
    expect(message).toMatch(/web\.headless: .*\(from ASSERTSAURUS_WEB_HEADLESS\)/);
    expect(message).not.toContain("hunter2");
  });

  test("empty variables count as unset", () => {
    const config = parseConfig(yaml, { ...local, ASSERTSAURUS_ENV: "", ASSERTSAURUS_WEB_BASE_URL: "" });
    expect(config.web.baseUrl).toBe("http://localhost:3000");
  });
});
