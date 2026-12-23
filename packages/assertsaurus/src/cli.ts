#!/usr/bin/env node
import { parseArgs } from "node:util";
import { init, InitError, ownVersion, PRESETS, type InitResult, type Preset } from "./init.js";

const HELP = `Usage: assertsaurus init [folder] [--preset web,api]

Sets up a test project in the folder (default: the current one).
Existing files are kept.

Options:
  --preset <list>  What to include: ${PRESETS.join(", ")} (default: all)
  -h, --help       Show this help
  -v, --version    Show the version
`;

class UsageError extends Error {}

function parsePresets(list: string | undefined): Preset[] {
  if (list === undefined) return [...PRESETS];
  const names = [...new Set(list.split(",").map((name) => name.trim()))];
  return names.map((name) => {
    const preset = PRESETS.find((known) => known === name);
    if (!preset) throw new UsageError(`Unknown preset "${name}". Available presets: ${PRESETS.join(", ")}`);
    return preset;
  });
}

function commands(): { install: string; exec: string } {
  const manager = /^(pnpm|yarn)\//.exec(process.env.npm_config_user_agent ?? "")?.[1];
  if (manager === "pnpm") return { install: "pnpm install", exec: "pnpm exec" };
  if (manager === "yarn") return { install: "yarn install", exec: "yarn" };
  return { install: "npm install", exec: "npx" };
}

function report(result: InitResult, folder: string, presets: Preset[]): string {
  const lines = [
    ...result.created.map((file) => `  created  ${file}`),
    ...result.updated.map((file) => `  updated  ${file}`),
    ...result.kept.map((file) => `  kept     ${file} (already there)`),
  ];
  if (result.existingPlaywright) {
    lines.push(
      "",
      `You already have ${result.existingPlaywright}, so no examples were added. To use assertsaurus.yaml,`,
      "change its import. Your own settings stay and win:",
      "",
      '  import { defineConfig } from "assertsaurus/config";   // was "@playwright/test"',
    );
  }
  const { install, exec } = commands();
  lines.push("", "Next:");
  if (folder !== ".") lines.push(`  cd ${/\s/.test(folder) ? `"${folder}"` : folder}`);
  lines.push(`  ${install}`);
  if (presets.includes("web")) lines.push(`  ${exec} playwright install chromium`);
  lines.push(`  ${exec} playwright test`);
  return lines.join("\n");
}

function main(args: string[]): string {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        preset: { type: "string" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.version) return ownVersion;
  const [command, folder = ".", ...extra] = positionals;
  if (values.help || command === undefined) return HELP;
  if (command !== "init") throw new UsageError(`Unknown command "${command}"`);
  if (extra.length > 0) throw new UsageError(`Unexpected argument "${extra[0]}"`);

  const presets = parsePresets(values.preset);
  return report(init(folder, presets), folder, presets);
}

try {
  console.log(main(process.argv.slice(2)));
} catch (err) {
  if (err instanceof UsageError) {
    console.error(`${err.message}\n\nRun "assertsaurus --help" for usage.`);
    process.exitCode = 2;
  } else if (err instanceof InitError) {
    console.error(err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
