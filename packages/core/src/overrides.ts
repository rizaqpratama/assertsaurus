import { z } from "zod";
import { isPlainObject, merge } from "./merge.js";
import { configSchema } from "./schema.js";

const ENV_PREFIX = "ASSERTSAURUS_";
export const ENVIRONMENT_VARIABLE = `${ENV_PREFIX}ENV`;

type Schema = z.core.JSONSchema.BaseSchema;

interface Setting {
  path: string[];
  schema: Schema;
}

/** `baseUrl` and `base-url` both become `BASE_URL`. */
function variableSegment(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .toUpperCase();
}

/** Every single-value setting. Named entries (API clients) come from `config`, as the schema can't know them. */
function listSettings(schema: Schema, config: unknown, path: string[] = []): Setting[] {
  if (schema.type !== "object") return [{ path, schema }];
  const children = Object.entries(schema.properties ?? {});
  const entry = schema.additionalProperties;
  if (typeof entry === "object" && entry.type === "object" && isPlainObject(config)) {
    for (const key of Object.keys(config)) children.push([key, entry]);
  }
  return children.flatMap(([key, child]) =>
    typeof child === "object"
      ? listSettings(child, isPlainObject(config) ? config[key] : undefined, [...path, key])
      : [],
  );
}

/** Text that doesn't fit the type is passed on, for schema validation to report. */
function convert(text: string, schema: Schema): unknown {
  const types = [schema, ...(schema.anyOf ?? [])].map((s) => (typeof s === "object" ? s.type : undefined));
  if (types.includes("boolean") && (text === "true" || text === "false")) return text === "true";
  if (types.includes("integer") && /^-?\d+$/.test(text)) return Number(text);
  // Overrides are literal, so escape them from the reference expansion that follows.
  const literal = text.replaceAll("${", () => "$${");
  return types.includes("array") && literal.includes(",") ? literal.split(",").map((item) => item.trim()) : literal;
}

export interface OverrideResult {
  config: unknown;
  /** Setting path to the variable that set it, for error messages. */
  sources: Map<string, string>;
  problems: string[];
}

export function applyOverrides(config: unknown, env: Record<string, string | undefined>): OverrideResult {
  const result: OverrideResult = { config, sources: new Map(), problems: [] };
  const variables = Object.entries(env).flatMap(([name, text]) =>
    name.startsWith(ENV_PREFIX) && name !== ENVIRONMENT_VARIABLE && text ? [{ name, text }] : [],
  );
  if (variables.length === 0) return result;

  const settings = new Map<string, Setting[]>();
  for (const setting of listSettings(z.toJSONSchema(configSchema, { io: "input" }), config)) {
    const name = ENV_PREFIX + setting.path.map(variableSegment).join("_");
    settings.set(name, [...(settings.get(name) ?? []), setting]);
  }

  for (const { name, text } of variables) {
    const [setting, ...others] = settings.get(name) ?? [];
    if (setting === undefined) {
      result.problems.push(`${name}: does not match any setting`);
    } else if (others.length > 0) {
      const paths = [setting, ...others].map(({ path }) => path.join("."));
      result.problems.push(`${name}: matches both ${paths.join(" and ")}`);
    } else {
      const value = setting.path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), convert(text, setting.schema));
      result.config = merge(result.config, value);
      result.sources.set(setting.path.join("."), name);
    }
  }
  return result;
}
