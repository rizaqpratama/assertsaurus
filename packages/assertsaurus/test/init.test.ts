import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { init } from "../src/init.js";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const playwrightCli = createRequire(import.meta.url).resolve("@playwright/test/cli");

const newFolder = () => mkdtempSync(join(tmpdir(), "assertsaurus-init-"));
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const readJson = (dir: string, file: string) => JSON.parse(read(dir, file));

function node(args: string[], cwd: string, env: Record<string, string> = {}) {
  return new Promise<{ exitCode: number | null; output: string }>((done) => {
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env } });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (exitCode) => done({ exitCode, output }));
  });
}
const cli = (args: string[], cwd: string, env = {}) => node([join(packageRoot, "dist/cli.js"), ...args], cwd, env);

describe("in an empty folder", () => {
  test("creates a complete project", () => {
    const dir = newFolder();
    const result = init(dir, ["web", "api"]);
    expect(result.created.sort()).toEqual([
      ".gitignore",
      "assertsaurus.yaml",
      "e2e/api.spec.ts",
      "e2e/demo-server.mjs",
      "e2e/web.spec.ts",
      "package.json",
      "playwright.config.ts",
    ]);
    const manifest = readJson(dir, "package.json");
    expect(manifest).toMatchObject({ private: true, type: "module", scripts: { test: "playwright test" } });
    expect(Object.keys(manifest.devDependencies).sort()).toEqual(["@playwright/test", "assertsaurus"]);
  });

  test("a single preset leaves the other example out", () => {
    const dir = newFolder();
    init(dir, ["api"]);
    expect(readdirSync(join(dir, "e2e")).sort()).toEqual(["api.spec.ts", "demo-server.mjs"]);
    expect(read(dir, "assertsaurus.yaml")).not.toContain("web:");
  });

  test("creates the target folder when it is missing", () => {
    const dir = join(newFolder(), "My Shop Tests");
    init(dir, ["web"]);
    expect(readJson(dir, "package.json").name).toBe("my-shop-tests");
  });
});

describe("in an existing project", () => {
  test("adds to package.json without changing what is there", () => {
    const dir = newFolder();
    const original = {
      name: "shop",
      scripts: { test: "vitest run" },
      devDependencies: { "@playwright/test": "1.62.0" },
    };
    writeFileSync(join(dir, "package.json"), JSON.stringify(original, null, 4) + "\n");
    expect(init(dir, ["web"]).updated).toContain("package.json");
    const manifest = readJson(dir, "package.json");
    expect(manifest).toMatchObject({
      name: "shop",
      scripts: { test: "vitest run", "test:e2e": "playwright test" },
      devDependencies: { "@playwright/test": "1.62.0", assertsaurus: expect.any(String) },
    });
    expect(manifest).not.toHaveProperty("type");
    expect(read(dir, "package.json")).toContain('\n    "name"');
  });

  test("replaces npm's placeholder test script", () => {
    const dir = newFolder();
    const placeholder = 'echo "Error: no test specified" && exit 1';
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: placeholder } }));
    init(dir, ["web"]);
    expect(readJson(dir, "package.json").scripts).toEqual({ test: "playwright test" });
  });

  test("keeps files that already exist", () => {
    const dir = newFolder();
    writeFileSync(join(dir, "assertsaurus.yaml"), "web:\n  headless: false\n");
    expect(init(dir, ["web"]).kept).toEqual(["assertsaurus.yaml"]);
    expect(read(dir, "assertsaurus.yaml")).toBe("web:\n  headless: false\n");
  });

  test("adds only the missing lines to .gitignore", () => {
    const dir = newFolder();
    writeFileSync(join(dir, ".gitignore"), "dist/\nnode_modules");
    init(dir, ["web"]);
    const lines = read(dir, ".gitignore").trimEnd().split("\n");
    expect(lines.slice(0, 2)).toEqual(["dist/", "node_modules"]);
    expect(lines).toContain("allure-results/");
    expect(lines.filter((line) => line.startsWith("node_modules"))).toHaveLength(1);
  });

  test("running it twice changes nothing the second time", () => {
    const dir = newFolder();
    init(dir, ["web", "api"]);
    const second = init(dir, ["web", "api"]);
    expect(second.created).toEqual([]);
    expect(second.updated).toEqual([]);
  });

  test("with its own Playwright config gets settings but no examples", () => {
    const dir = newFolder();
    writeFileSync(join(dir, "playwright.config.js"), "module.exports = {};\n");
    const result = init(dir, ["web", "api"]);
    expect(result.existingPlaywright).toBe("playwright.config.js");
    expect(existsSync(join(dir, "assertsaurus.yaml"))).toBe(true);
    expect(existsSync(join(dir, "e2e"))).toBe(false);
    expect(existsSync(join(dir, "playwright.config.ts"))).toBe(false);
    // The demo address would silently replace the project's own base URL.
    expect(read(dir, "assertsaurus.yaml")).not.toMatch(/^\s*baseUrl:/m);
  });

  test("a broken package.json stops it before anything is written", () => {
    const dir = newFolder();
    writeFileSync(join(dir, "package.json"), "{ nope");
    expect(() => init(dir, ["web"])).toThrow(/package\.json is not valid JSON/);
    expect(readdirSync(dir)).toEqual(["package.json"]);
  });
});

describe("with a GitHub workflow", () => {
  const workflowIn = (dir: string) => {
    const text = read(dir, ".github/workflows/playwright.yml");
    const { test: job } = parse(text).jobs;
    return { text, job, commands: job.steps.flatMap((step: { run?: string }) => step.run ?? []) };
  };

  test("installs, runs the tests and keeps the report", () => {
    const dir = newFolder();
    writeFileSync(join(dir, "package-lock.json"), "{}");
    expect(init(dir, ["web"], { ci: "github" }).created).toContain(".github/workflows/playwright.yml");
    const { job, commands } = workflowIn(dir);
    expect(commands).toEqual(["npm ci", "npx playwright install --with-deps chromium", "npx playwright test"]);
    expect(job.steps.at(-1).with.path).toBe("playwright-report/");
    expect(job.defaults).toBeUndefined();
  });

  test("goes to the top of the repository and works in the project's folder", () => {
    const dir = newFolder();
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
    init(join(dir, "apps/shop tests"), ["api"], { ci: "github" });
    const { job, commands } = workflowIn(dir);
    expect(job.defaults.run["working-directory"]).toBe("apps/shop tests");
    expect(job.steps.at(-1).with.path).toBe("apps/shop tests/playwright-report/");
    expect(commands.at(-1)).toBe("pnpm exec playwright test");
    expect(commands.join()).not.toContain("playwright install");
  });

  test("installs every browser for a project with its own Playwright config", () => {
    const dir = newFolder();
    writeFileSync(join(dir, "playwright.config.js"), "module.exports = {};\n");
    init(dir, ["web"], { ci: "github" });
    expect(workflowIn(dir).commands[1]).toMatch(/playwright install --with-deps$/);
  });

  test("is not added unless asked for, and never replaces one", () => {
    const dir = newFolder();
    init(dir, ["web"]);
    expect(existsSync(join(dir, ".github"))).toBe(false);
    mkdirSync(join(dir, ".github/workflows"), { recursive: true });
    writeFileSync(join(dir, ".github/workflows/playwright.yml"), "name: mine\n");
    expect(init(dir, ["web"], { ci: "github" }).kept).toContain(".github/workflows/playwright.yml");
    expect(read(dir, ".github/workflows/playwright.yml")).toBe("name: mine\n");
  });
});

describe.concurrent("the command", () => {
  test("prints the next steps for the package manager in use", async ({ expect }) => {
    const dir = newFolder();
    const result = await cli(["init", "shop"], dir, { npm_config_user_agent: "pnpm/12.0.0 node/v24" });
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("cd shop");
    expect(result.output).toContain("pnpm install");
    expect(result.output).toContain("pnpm exec playwright install chromium");
    expect(existsSync(join(dir, "shop", "assertsaurus.yaml"))).toBe(true);
  });

  test("explains a wrong preset, option or command, and writes nothing", async ({ expect }) => {
    const dir = newFolder();
    const results = await Promise.all([
      cli(["init", "--preset", "web,mobile"], dir),
      cli(["init", "--force"], dir),
      cli(["launch"], dir),
      cli(["init", "--ci", "jenkins"], dir),
    ]);
    expect(results.map((r) => r.exitCode)).toEqual([2, 2, 2, 2]);
    expect(results[0]!.output).toContain('Unknown preset "mobile". Available presets: web, api');
    expect(results[1]!.output).toContain("--force");
    expect(results[2]!.output).toContain('Unknown command "launch"');
    expect(results[3]!.output).toContain('Unknown CI provider "jenkins". Available providers: github');
    expect(readdirSync(dir)).toEqual([]);
  });

  test("prints help and version", async ({ expect }) => {
    const [help, version] = await Promise.all([cli(["--help"], packageRoot), cli(["--version"], packageRoot)]);
    expect(help).toMatchObject({ exitCode: 0, output: expect.stringContaining("assertsaurus init") });
    expect(version.output.trim()).toBe(readJson(packageRoot, "package.json").version);
  });
});

/**
 * Stands in for `npm install`. Our own packages are copied, not linked: Playwright recompiles
 * code it finds outside node_modules, which a real install never triggers.
 */
function installPackages(dir: string) {
  const modules = join(dir, "node_modules");
  const core = join(packageRoot, "../core");
  for (const [name, source] of [["assertsaurus", packageRoot], ["@assertsaurus/core", core]] as const) {
    for (const part of ["dist", "package.json"]) {
      cpSync(join(source, part), join(modules, name, part), { recursive: true });
    }
  }
  for (const [name, source] of [
    ["@playwright/test", packageRoot],
    ["allure-playwright", packageRoot],
    ["yaml", core],
    ["zod", core],
  ] as const) {
    mkdirSync(dirname(join(modules, name)), { recursive: true });
    symlinkSync(join(source, "node_modules", name), join(modules, name), "junction");
  }
}

// One after the other: both start the demo shop on the same port.
describe("the generated tests pass", () => {
  test.each([
    ["a new project", undefined],
    ["an existing CommonJS project", { name: "legacy" }],
  ])("in %s", async (_name, manifest) => {
    const dir = newFolder();
    if (manifest) writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
    init(dir, ["web", "api"]);
    installPackages(dir);
    const result = await node([playwrightCli, "test"], dir, { PWTEST_CACHE_DIR: join(dir, "cache") });
    expect(result.output).toContain("2 passed");
    expect(result.exitCode).toBe(0);
  });
});
