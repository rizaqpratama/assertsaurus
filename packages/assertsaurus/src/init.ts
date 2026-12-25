import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { detectManager } from "./manager.js";
import { adoptedSettings, demoServer, examples, githubWorkflow, playwrightConfig, settings } from "./templates.js";

export const PRESETS = ["web", "api"] as const;
export type Preset = (typeof PRESETS)[number];

export const CI_PROVIDERS = ["github"] as const;
export type CiProvider = (typeof CI_PROVIDERS)[number];

export interface InitOptions {
  ci?: CiProvider | undefined;
}

export interface InitResult {
  created: string[];
  updated: string[];
  kept: string[];
  /** The project's own Playwright config, when it doesn't use Assertsaurus yet. */
  existingPlaywright: string | undefined;
}

export class InitError extends Error {
  override name = "InitError";
}

interface Manifest {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [field: string]: unknown;
}

const require = createRequire(import.meta.url);
export const ownVersion: string = require("../package.json").version;

const IGNORED = ["node_modules/", "test-results/", "playwright-report/", "allure-results/"];

function readIfExists(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

function updateManifest(text: string | undefined, directory: string): string {
  let manifest: Manifest;
  if (text === undefined) {
    const name = basename(directory).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    manifest = { name: name || "tests", private: true, type: "module" };
  } else {
    try {
      manifest = JSON.parse(text);
    } catch (err) {
      throw new InitError(`package.json is not valid JSON: ${(err as Error).message}`);
    }
  }

  const command = "playwright test";
  const scripts = { ...manifest.scripts };
  if (!Object.values(scripts).some((script) => script.includes(command))) {
    if (scripts.test === undefined || scripts.test.includes("no test specified")) scripts.test = command;
    else scripts["test:e2e"] ??= command;
  }

  const devDependencies = { ...manifest.devDependencies };
  const wanted = {
    "@playwright/test": `^${require("@playwright/test/package.json").version}`,
    assertsaurus: `^${ownVersion}`,
  };
  for (const [name, version] of Object.entries(wanted)) {
    if (!manifest.dependencies?.[name]) devDependencies[name] ??= version;
  }

  const indent = /^[ \t]+(?=")/m.exec(text ?? "")?.[0] ?? "  ";
  return JSON.stringify({ ...manifest, scripts, devDependencies }, null, indent) + "\n";
}

function updateGitignore(text = ""): string {
  const normalize = (line: string) => line.trim().replace(/^\/|\/$/g, "");
  const present = new Set(text.split("\n").map(normalize));
  const missing = IGNORED.filter((line) => !present.has(normalize(line)));
  if (missing.length === 0) return text;
  const separator = text === "" || text.endsWith("\n") ? "" : "\n";
  return `${text}${separator}${missing.join("\n")}\n`;
}

/** The nearest folder at or above `directory` that holds a Git repository. */
export function findGitRoot(directory: string): string | undefined {
  for (let current = directory; ; current = dirname(current)) {
    if (existsSync(join(current, ".git"))) return current;
    if (dirname(current) === current) return undefined;
  }
}

/** Sets up a project in `directory`. Existing files are kept; package.json and .gitignore are only added to. */
export function init(directory: string, presets: readonly Preset[], options: InitOptions = {}): InitResult {
  const root = resolve(directory);
  const result: InitResult = { created: [], updated: [], kept: [], existingPlaywright: undefined };

  // Worked out before writing anything, so a broken package.json leaves the folder untouched.
  const merged: [string, string | undefined, string][] = [];
  for (const [file, update] of [["package.json", updateManifest], [".gitignore", updateGitignore]] as const) {
    const before = readIfExists(join(root, file));
    merged.push([file, before, update(before, root)]);
  }

  const playwright = existsSync(root)
    ? readdirSync(root).find((file) => /^playwright\.config\.[cm]?[jt]s$/.test(file))
    : undefined;
  const files: [string, string][] = [];
  if (playwright === undefined) {
    files.push(
      ["assertsaurus.yaml", settings([...presets])],
      ["playwright.config.ts", playwrightConfig],
      ["e2e/demo-server.mjs", demoServer],
      ...presets.map((preset): [string, string] => [`e2e/${preset}.spec.ts`, examples[preset]]),
    );
  } else {
    files.push(["assertsaurus.yaml", adoptedSettings]);
    if (!readFileSync(join(root, playwright), "utf8").includes("assertsaurus/config")) {
      result.existingPlaywright = playwright;
    }
  }

  if (options.ci === "github") {
    // GitHub only reads workflows at the top of the repository.
    const repository = findGitRoot(root) ?? root;
    files.push([
      relative(root, join(repository, ".github/workflows/playwright.yml")).split(sep).join("/"),
      githubWorkflow({
        folder: relative(repository, root).split(sep).join("/"),
        manager: detectManager([root, repository]),
        // A project with its own config may use any browser.
        browsers: playwright !== undefined ? "all" : presets.includes("web") ? "chromium" : "none",
      }),
    ]);
  }

  const write = (file: string, content: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  for (const [file, before, after] of merged) {
    if (before === undefined) result.created.push(file);
    else if (before !== after) result.updated.push(file);
    else continue;
    write(file, after);
  }
  for (const [file, content] of files) {
    if (existsSync(join(root, file))) {
      result.kept.push(file);
    } else {
      write(file, content);
      result.created.push(file);
    }
  }
  return result;
}
