import { z } from "zod";

const httpUrl = z.url({ protocol: /^https?$/, error: "expected an http:// or https:// URL" });
const browserName = z.enum(["chromium", "firefox", "webkit"]);
const captureMode = z.enum(["off", "on", "on_failure"]);

const apiClient = z.strictObject({
  baseUrl: httpUrl,
  headers: z.record(z.string(), z.string()).default({}),
  timeoutMs: z.int().positive().optional(),
});

const poolItem = z.looseObject({ id: z.union([z.string().min(1), z.int()], { error: "expected a name or whole number" }) });
const pool = z
  .array(poolItem)
  .min(1)
  .refine((items) => new Set(items.map(({ id }) => String(id))).size === items.length, "lists an id twice");

// `prefault({})` runs an omitted section through its own schema, so nested defaults still apply.
export const configSchema = z.strictObject({
  web: z
    .strictObject({
      baseUrl: httpUrl.optional(),
      /** With a list, every test runs once per browser. */
      browser: z
        .union([browserName, z.array(browserName).min(1)], {
          error: "expected chromium, firefox or webkit, or a list of them",
        })
        .refine((value) => typeof value === "string" || new Set(value).size === value.length, "lists a browser twice")
        .default("chromium"),
      headless: z.boolean().default(true),
      timeoutMs: z.int().positive().default(30_000),
    })
    .prefault({}),
  api: z
    .strictObject({
      clients: z.record(z.string(), apiClient).default({}),
    })
    .prefault({}),
  execution: z
    .strictObject({
      workers: z.union([z.literal("auto"), z.int().positive()]).default("auto"),
      fullyParallel: z.boolean().default(false),
      retries: z.int().nonnegative().default(0),
      testTimeoutMs: z.int().positive().default(60_000),
      resources: z
        .strictObject({
          /** How long a test may wait for the resources it needs. */
          waitTimeoutMs: z.int().positive().default(300_000),
          /** Interchangeable things, such as test accounts. A test asks for any one of them. */
          pools: z.record(z.string().min(1), pool).default({}),
        })
        .prefault({}),
    })
    .prefault({}),
  reporting: z
    .strictObject({
      allure: z
        .strictObject({
          enabled: z.boolean().default(true),
          resultsDir: z.string().min(1).default("allure-results"),
        })
        .prefault({}),
      html: z
        .strictObject({
          enabled: z.boolean().default(true),
          outputDir: z.string().min(1).default("playwright-report"),
        })
        .prefault({}),
      junit: z
        .strictObject({
          enabled: z.boolean().default(true),
          outputFile: z.string().min(1).default("test-results/junit.xml"),
        })
        .prefault({}),
      artifacts: z
        .strictObject({
          screenshot: captureMode.default("on_failure"),
          trace: captureMode.default("on_failure"),
        })
        .prefault({}),
    })
    .prefault({}),
});

export type AssertsaurusConfig = z.output<typeof configSchema>;
export type ApiClientConfig = z.output<typeof apiClient>;
export type PoolItem = z.output<typeof poolItem>;
