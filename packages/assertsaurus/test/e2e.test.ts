import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, test } from "vitest";

const project = fileURLToPath(new URL("./project", import.meta.url));
const playwrightCli = createRequire(import.meta.url).resolve("@playwright/test/cli");

let server: Server;
let targetUrl: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/orders/123") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: 123, authorization: req.headers.authorization }));
    } else {
      res.setHeader("content-type", "text/html");
      res.end("<h1>Order</h1>");
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  targetUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

/** Runs the real Playwright CLI, the way a user would. Each run gets its own output folder. */
async function run(tag: string, env: Record<string, string | undefined> = {}, workers = 1) {
  const out = mkdtempSync(join(tmpdir(), "assertsaurus-"));
  const child = spawn(
    process.execPath,
    [playwrightCli, "test", "--grep", tag, "--workers", String(workers), "--output", join(out, "artifacts")],
    {
      cwd: project,
      env: {
        ...process.env,
        TARGET_URL: targetUrl,
        ORDERS_TOKEN: "test-token",
        OUT_DIR: out,
        // Parallel Playwright processes collide on the shared compile cache on Windows.
        PWTEST_CACHE_DIR: join(out, "cache"),
        ...env,
      },
    },
  );
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const exitCode = await new Promise<number | null>((done) => child.on("close", done));
  return {
    exitCode,
    output,
    files: readdirSync(out, { recursive: true }).map(String),
    read: (name: string) => readFileSync(join(out, name), "utf8"),
  };
}

const noBrowsers = { PLAYWRIGHT_BROWSERS_PATH: join(tmpdir(), "assertsaurus-no-browsers") };

describe.concurrent("a project using Assertsaurus", () => {
  test("runs web tests and writes HTML, JUnit and Allure results", async ({ expect }) => {
    const result = await run("@web");
    expect(result.output).toContain("1 passed");
    expect(result.exitCode).toBe(0);
    expect(result.read("html/index.html")).toContain("<html");
    expect(result.read("junit.xml")).toContain('name="native page"');
    expect(result.files.some((f) => f.endsWith("-result.json"))).toBe(true);
  });

  test("runs API tests without a browser", async ({ expect }) => {
    const result = await run("@api", noBrowsers);
    expect(result.output).toContain("2 passed");
    expect(result.exitCode).toBe(0);
  });

  test("(control) a web test cannot pass in that no-browser setup", async ({ expect }) => {
    const result = await run("@web", noBrowsers);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("Executable doesn't exist");
  });

  test("keeps a screenshot and a trace when a web test fails", async ({ expect }) => {
    const result = await run("@fails");
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("locator.click: Timeout 3000ms exceeded");
    expect(result.files.some((f) => f.endsWith(".png"))).toBe(true);
    expect(result.files.some((f) => f.endsWith("trace.zip"))).toBe(true);
  });

  test("stops on bad configuration before any test runs", async ({ expect }) => {
    const result = await run("@api", { ORDERS_TOKEN: undefined });
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      "api.clients.orders.headers.Authorization: environment variable ORDERS_TOKEN is not set",
    );
    expect(result.output).not.toContain("passed");
  });

  test("uses the selected environment and variable overrides", async ({ expect }) => {
    // The base URL in the profile is unreachable, so this passes only if the override wins.
    const result = await run("@staging", {
      ASSERTSAURUS_ENV: "staging",
      ASSERTSAURUS_WEB_BASE_URL: targetUrl,
    });
    expect(result.output).toContain("1 passed");
    expect(result.exitCode).toBe(0);
  });

  test("runs each test once per listed browser", async ({ expect }) => {
    const result = await run("@api", { ...noBrowsers, ASSERTSAURUS_WEB_BROWSER: "chromium,firefox" });
    expect(result.output).toContain("[chromium]");
    expect(result.output).toContain("[firefox]");
    expect(result.output).toContain("4 passed");
  });

  test("tests in different workers take turns with an exclusive resource", async ({ expect }) => {
    const result = await run("@locks", { ...noBrowsers, ASSERTSAURUS_ENV: "staging" }, 4);
    expect(result.output).toContain("using 4 workers");
    expect(result.output).toContain("4 passed");
    expect(result.read("locks.log")).toBe("start\nend\n".repeat(4));
  });

  test("tests share a pool without ever sharing an item", async ({ expect }) => {
    const result = await run("@pool", noBrowsers, 4);
    expect(result.output).toContain("4 passed");
    const lines = result.read("locks.log").trim().split("\n");
    // Both items were in use at once, and each was always given back before its next use.
    expect(lines.slice(0, 2).sort()).toEqual(["start 123", "start 456"]);
    for (const id of ["123", "456"]) {
      const own = lines.filter((line) => line.endsWith(id)).map((line) => line.split(" ")[0]);
      expect(own).toEqual(own.map((_, i) => (i % 2 === 0 ? "start" : "end")));
    }
    expect(result.read("junit.xml")).toContain("merchant:123");
  });

  test("using a pool without asking for it is explained", async ({ expect }) => {
    const result = await run("@no-pool", noBrowsers);
    expect(result.output).toContain('Ask for one with test.use({ resources: { "merchant": "any" } })');
  });

  test("a test that waits too long fails and names the one in its way", async ({ expect }) => {
    const result = await run("@impatient", noBrowsers, 2);
    expect(result.output).toContain("1 passed");
    expect(result.output).toContain("1 failed");
    expect(result.output).toMatch(/ResourceTimeoutError: Waited 0\.2s for merchant:123\. Still ahead:\n.*impatient › (one|two)/);
  });

  test("names the known clients when a test asks for an unknown one", async ({ expect }) => {
    const result = await run("@unknown-client");
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('No API client named "payments". Configured clients: orders');
  });
});
