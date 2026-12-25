#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  CI_PROVIDERS,
  findGitRoot,
  init,
  InitError,
  ownVersion,
  PRESETS,
  type CiProvider,
  type InitResult,
  type Preset,
} from "./init.js";
import { COMMANDS, detectManager } from "./manager.js";

const HELP = `Usage: assertsaurus init [folder] [--preset web,api] [--ci github]

Sets up a test project in the folder (default: the current one).
Existing files are kept.

Options:
  --preset <list>  What to include: ${PRESETS.join(", ")} (default: all)
  --ci <provider>  Add a CI workflow: ${CI_PROVIDERS.join(", ")}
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

function parseCi(name: string | undefined): CiProvider | undefined {
  if (name === undefined) return undefined;
  const provider = CI_PROVIDERS.find((known) => known === name);
  if (!provider) throw new UsageError(`Unknown CI provider "${name}". Available providers: ${CI_PROVIDERS.join(", ")}`);
  return provider;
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
  const root = resolve(folder);
  const { install, exec } = COMMANDS[detectManager([root, findGitRoot(root) ?? root])];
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
        ci: { type: "string" },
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
  return report(init(folder, presets, { ci: parseCi(values.ci) }), folder, presets);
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
