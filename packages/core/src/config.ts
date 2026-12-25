import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { isPlainObject, merge } from "./merge.js";
import { applyOverrides, ENVIRONMENT_VARIABLE } from "./overrides.js";
import { configSchema, type AssertsaurusConfig } from "./schema.js";

export type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  override name = "ConfigError";

  constructor(
    readonly problems: string[],
    source = "configuration",
  ) {
    super(`Invalid ${source}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
}

const REFERENCE = /\$\$\{|\$\{([^}]*)\}/g;
const ENV_REFERENCE = /^env\.([A-Za-z_][A-Za-z0-9_]*)$/;

/** Replaces `${env.NAME}` in every string. Nothing is evaluated; `$${` is a literal `${`. */
function resolveReferences(value: unknown, env: Env, path: string[], problems: string[]): unknown {
  if (typeof value === "string") {
    return value.replace(REFERENCE, (match, reference: string | undefined) => {
      if (reference === undefined) return "${";
      const name = ENV_REFERENCE.exec(reference)?.[1];
      if (name === undefined) {
        problems.push(`${path.join(".")}: unsupported reference "${match}" (use \${env.NAME})`);
        return match;
      }
      const resolved = env[name];
      if (resolved === undefined) {
        problems.push(`${path.join(".")}: environment variable ${name} is not set`);
        return match;
      }
      return resolved;
    });
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => resolveReferences(item, env, [...path, String(i)], problems));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, resolveReferences(item, env, [...path, key], problems)]),
    );
  }
  return value;
}

/** Takes the profiles out of the file and merges the selected one over the rest. */
function applyEnvironment(raw: unknown, selected: string | undefined, problems: string[]): unknown {
  if (!isPlainObject(raw)) return raw;
  const { environments = {}, ...base } = raw;
  if (!isPlainObject(environments)) {
    problems.push("environments: expected a mapping of environment names to settings");
    return base;
  }

  for (const [name, profile] of Object.entries(environments)) {
    if (!isPlainObject(profile)) {
      problems.push(`environments.${name}: expected a mapping of settings`);
      continue;
    }
    // Other profiles may use variables that aren't set here, so only field names can be checked.
    for (const issue of configSchema.safeParse(profile).error?.issues ?? []) {
      if (issue.code === "unrecognized_keys") {
        problems.push(`${["environments", name, ...issue.path].join(".")}: ${issue.message}`);
      }
    }
  }

  if (!selected) return base;
  if (!Object.hasOwn(environments, selected)) {
    const known = Object.keys(environments).join(", ") || "none";
    problems.push(`${ENVIRONMENT_VARIABLE}: no environment named "${selected}". Configured environments: ${known}`);
    return base;
  }
  return merge(base, environments[selected]);
}

/**
 * Lowest to highest: built-in defaults, the file, the profile named by ASSERTSAURUS_ENV,
 * then ASSERTSAURUS_* variables.
 */
export function parseConfig(yaml: string, env: Env = process.env, source?: string): AssertsaurusConfig {
  let raw: unknown;
  try {
    raw = parse(yaml) ?? {};
  } catch (err) {
    throw new ConfigError([`not valid YAML: ${(err as Error).message}`], source);
  }

  const problems: string[] = [];
  const merged = applyEnvironment(raw, env[ENVIRONMENT_VARIABLE], problems);
  const overrides = applyOverrides(merged, env);
  problems.push(...overrides.problems);
  // After merging, so variables behind replaced values and unselected profiles need not be set.
  const resolved = resolveReferences(overrides.config, env, [], problems);
  if (problems.length > 0) throw new ConfigError(problems, source);

  const result = configSchema.safeParse(resolved);
  if (!result.success) {
    throw new ConfigError(
      // Only paths and messages: the input itself may contain secrets.
      result.error.issues.map((issue) => {
        const path = issue.path.join(".");
        const variable = overrides.sources.get(path);
        return `${path || "(top level)"}: ${issue.message}${variable ? ` (from ${variable})` : ""}`;
      }),
      source,
    );
  }
  return result.data;
}

export function loadConfig(path: string, env: Env = process.env): AssertsaurusConfig {
  if (!existsSync(path)) throw new ConfigError([`${path} was not found`]);
  return parseConfig(readFileSync(path, "utf8"), env, path);
}
