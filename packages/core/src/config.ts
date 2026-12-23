import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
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
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, resolveReferences(item, env, [...path, key], problems)]),
    );
  }
  return value;
}

export function parseConfig(yaml: string, env: Env = process.env, source?: string): AssertsaurusConfig {
  let raw: unknown;
  try {
    raw = parse(yaml) ?? {};
  } catch (err) {
    throw new ConfigError([`not valid YAML: ${(err as Error).message}`], source);
  }

  const problems: string[] = [];
  const resolved = resolveReferences(raw, env, [], problems);
  if (problems.length > 0) throw new ConfigError(problems, source);

  const result = configSchema.safeParse(resolved);
  if (!result.success) {
    throw new ConfigError(
      // Only paths and messages: the input itself may contain secrets.
      result.error.issues.map((issue) => `${issue.path.join(".") || "(top level)"}: ${issue.message}`),
      source,
    );
  }
  return result.data;
}

export function loadConfig(path: string, env: Env = process.env): AssertsaurusConfig {
  if (!existsSync(path)) throw new ConfigError([`${path} was not found`]);
  return parseConfig(readFileSync(path, "utf8"), env, path);
}
